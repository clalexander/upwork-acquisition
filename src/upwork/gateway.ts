import { resolve } from 'node:path';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { errorText, log, type Sql } from '../db.ts';
import { isAllowed } from './access.ts';
import type { Lane, LaneGate } from './lanes.ts';
import { FileOAuthProvider, UPWORK_MCP_URL } from './oauth.ts';
import { callGroup, callsToday, untilReset, type DailyCalls } from './quota.ts';

export type Json = Record<string, any>;
export type UpworkErrorType = 'auth' | 'throttled' | 'rejected' | 'network';

export class UpworkError extends Error {
  readonly type: UpworkErrorType;
  readonly retryAfterMs: number;
  readonly body: Json | undefined;

  constructor(type: UpworkErrorType, message: string, retryAfterMs = 0, body?: Json) {
    super(message);
    this.name = 'UpworkError';
    this.type = type;
    this.retryAfterMs = retryAfterMs;
    this.body = body;
  }
}

/** The only code that talks to Upwork: one session, one call at a time, every call budgeted and audited. */
export class UpworkGateway {
  readonly gate: LaneGate;
  private readonly sql: Sql;
  private readonly orgUid: string;
  private readonly backgroundCallsPerDay: () => DailyCalls;
  private readonly provider: FileOAuthProvider;
  private client: Promise<Client> | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(sql: Sql, gate: LaneGate, orgUid: string, dataDir: string, backgroundCallsPerDay: () => DailyCalls) {
    this.sql = sql;
    this.gate = gate;
    this.orgUid = orgUid;
    this.backgroundCallsPerDay = backgroundCallsPerDay;
    this.provider = new FileOAuthProvider(resolve(dataDir, 'upwork-auth.json'), () => {
      throw new UpworkError('auth', 'Upwork sign-in has expired. Run "pnpm auth:upwork" on the host.');
    });
  }

  async call(lane: Lane, tool: string, action: string, params: Json = {}): Promise<Json> {
    if (!isAllowed(lane, tool, action, params)) throw new Error(`${tool} ${action} is not allowed on the ${lane} lane`);
    if (lane !== 'interactive') await this.leaveRoom(tool, action);
    await this.gate.acquire(lane);
    const result = this.queue.then(() => this.send(lane, tool, action, params));
    this.queue = result.catch(() => {});
    return result;
  }

  /** Background work stops below Upwork's daily limits, so that Chris's own actions always go through. */
  private async leaveRoom(tool: string, action: string): Promise<void> {
    const group = callGroup(tool, action);
    if (!group) return;
    const share = this.backgroundCallsPerDay()[group];
    if ((await callsToday(this.sql))[group] < share) return;
    throw new UpworkError('throttled', `The share of background work in today's Upwork calls is used up (${share} of type "${group}"). It goes on after midnight UTC.`, untilReset());
  }

  /** Takes over how often Upwork refused job pages before a restart. */
  async restore(): Promise<void> {
    const [row] = await this.sql<{ strikes: number; last: Date | null }[]>`
      select count(*)::int as strikes, max(started_at) as last from upwork_call where tool = 'find_jobs' and action = 'get' and status = 'throttled'
        and id > coalesce((select max(id) from upwork_call where tool = 'find_jobs' and action = 'get' and status = 'ok'), 0)`;
    if (row.last) this.gate.restore('detail', row.strikes, row.last.getTime());
  }

  private async send(lane: Lane, tool: string, action: string, params: Json): Promise<Json> {
    const started = Date.now();
    const opensJob = tool === 'find_jobs' && action === 'get';
    // Upwork limits how many job pages an account opens, whoever asks, so a refusal never slows down Chris's other actions.
    const limited = opensJob ? 'detail' : lane;
    try {
      const client = await this.connection();
      const result = await client.callTool(
        { name: `upwork__${tool}`, arguments: { action, org_uid: this.orgUid, params } },
        undefined,
        { timeout: 60_000 },
      );
      const body = parseResult(result as Json, opensJob);
      this.gate.succeeded(limited);
      await this.audit(lane, tool, action, started, 'ok', null, body.trace_id ?? null);
      return body;
    } catch (thrown) {
      const error = asUpworkError(thrown);
      if (error.type === 'auth' || error.type === 'network') this.disconnect();
      const wait = error.type === 'throttled' ? this.gate.throttled(limited, error.retryAfterMs) : 0;
      log('upwork_error', { lane, tool, action, type: error.type, message: error.message.slice(0, 500), wait_ms: wait });
      await this.audit(lane, tool, action, started, error.type, error.message.slice(0, 500), error.body?.trace_id ?? null);
      throw new UpworkError(error.type, error.message, wait, error.body);
    }
  }

  private connection(): Promise<Client> {
    this.client ??= this.open().catch((error) => {
      this.client = undefined;
      throw error;
    });
    return this.client;
  }

  private async open(): Promise<Client> {
    const client = new Client({ name: 'upwork-acquisition', version: '0.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(UPWORK_MCP_URL), { authProvider: this.provider }));
    return client;
  }

  private disconnect(): void {
    const old = this.client;
    this.client = undefined;
    old?.then((c) => c.close()).catch(() => {});
  }

  async close(): Promise<void> {
    await this.queue;
    this.disconnect();
  }

  private async audit(lane: Lane, tool: string, action: string, started: number, status: string, error: string | null, trace: string | null) {
    await this.sql`
      insert into upwork_call (lane, tool, action, duration_ms, status, error, trace_id)
      values (${lane}, ${tool}, ${action}, ${Date.now() - started}, ${status}, ${error}, ${trace})`;
  }
}

const THROTTLE = /JOB_BROWSE_COOLDOWN|rate.?limit|throttl|too many requests|\b429\b/i;

/**
 * Returns the body of a tool result or throws. For job pages, Upwork answers PERMISSION both to a private job and to an
 * account that opened too many; its tool description says it is usually the second, so it counts as a limit.
 */
export function parseResult(result: Json, opensJob = false): Json {
  const text: string = (result.content ?? []).map((c: Json) => c.text ?? '').join('\n');
  let body: Json | undefined = result.structuredContent;
  if (!body) {
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
  }
  const failed = result.isError || !body || body.error || (body.status && /^(error|failed|denied|forbidden)$/i.test(body.status));
  if (!failed) return body!;
  if (THROTTLE.test(text) || (opensJob && body?.error_code === 'PERMISSION')) throw new UpworkError('throttled', text, statedWait(text), body);
  throw new UpworkError('rejected', String(body?.error?.message ?? body?.message ?? body?.reason ?? text) || 'Upwork returned no details', 0, body);
}

function asUpworkError(error: unknown): UpworkError {
  if (error instanceof UpworkError) return error;
  const message = errorText(error);
  if (error instanceof UnauthorizedError || /\b401\b|unauthorized/i.test(message)) return new UpworkError('auth', message);
  if (THROTTLE.test(message)) return new UpworkError('throttled', message, statedWait(message));
  return new UpworkError('network', message);
}

function statedWait(text: string): number {
  const match = /(\d+)\s*(second|sec|s|minute|min|m)\b/i.exec(text) ?? /retry_after(?:_seconds)?"?\s*[:=]\s*(\d+)/i.exec(text);
  if (!match) return 0;
  return Number(match[1]) * (match[2]?.toLowerCase().startsWith('m') ? 60_000 : 1000);
}
