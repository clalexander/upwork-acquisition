import { resolve } from 'node:path';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { log, type Sql } from '../db.ts';
import type { Settings } from '../settings.ts';
import { errorText } from '../text.ts';
import { HOUR_MS } from '../time.ts';
import { isAllowed } from './access.ts';
import type { Lane, LaneGate } from './lanes.ts';
import { FileOAuthProvider, UPWORK_MCP_URL } from './oauth.ts';
import { callGroup, callsToday, hourWeights, jobPages, paceWait, pagesLeft, untilReset } from './quota.ts';

export type Json = Record<string, any>;
/** `restricted`: Upwork limits the account itself, which only Chris can resolve there. */
export type UpworkErrorType = 'auth' | 'throttled' | 'restricted' | 'rejected' | 'network';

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
  private readonly settings: () => Settings;
  private readonly provider: FileOAuthProvider;
  private client: Promise<Client> | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(sql: Sql, gate: LaneGate, orgUid: string, dataDir: string, settings: () => Settings) {
    this.sql = sql;
    this.gate = gate;
    this.orgUid = orgUid;
    this.settings = settings;
    this.provider = new FileOAuthProvider(resolve(dataDir, 'upwork-auth.json'), () => {
      throw new UpworkError('auth', 'Upwork sign-in has expired. Run "pnpm auth:upwork" on the host.');
    });
  }

  async call(lane: Lane, tool: string, action: string, params: Json = {}): Promise<Json> {
    if (!isAllowed(lane, tool, action, params)) throw new Error(`${tool} ${action} is not allowed on the ${lane} lane`);
    if (lane !== 'interactive') await this.leaveRoom(lane, tool, action);
    await this.gate.acquire(lane);
    const result = this.queue.then(() => this.send(lane, tool, action, params));
    this.queue = result.catch(() => {});
    return result;
  }

  /**
   * Background work stops below Upwork's daily limits, so that Chris's own actions always go through. Looks at proposals
   * also keep to the pace of the day, so that the reads last until the reset (DEC-081).
   */
  private async leaveRoom(lane: Lane, tool: string, action: string): Promise<void> {
    const group = callGroup(tool, action);
    if (!group) return;
    const share = this.settings().upwork.background_calls_per_day[group];
    if (group === 'job_page') {
      const full = pagesLeft(await jobPages(this.sql), share);
      if (full) throw new UpworkError('throttled', full.reason, full.wait_ms);
      return;
    }
    if ((await callsToday(this.sql))[group] >= share) {
      throw new UpworkError('throttled', `The share of background work in today's Upwork calls is used up (${share} of type "${group}"). It goes on after midnight UTC.`, untilReset());
    }
    const wait = lane === 'monitor' ? await this.monitorWait() : 0;
    if (wait > 0) throw new UpworkError('throttled', `Looks at proposals are ahead of the pace that makes today's reads last until midnight UTC.`, wait);
  }

  /** Milliseconds until a look at a proposal fits the pace of the day; 0 means now (DEC-081). */
  async monitorWait(now = Date.now()): Promise<number> {
    const s = this.settings();
    return paceWait(s.upwork.background_calls_per_day.read, hourWeights(s, now), (await callsToday(this.sql)).read, now);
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
      const backsOff = error.type === 'throttled' || (error.type === 'restricted' && lane !== 'interactive');
      const wait = backsOff ? this.gate.throttled(limited, error.retryAfterMs) : 0;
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
/** Such as "your access to search is restricted". Upwork says that this comes from the account and not from its MCP server. */
const RESTRICTED = /\b(?:access|account|search)\b[^.]{0,60}\brestricted\b|\brestricted\b[^.]{0,40}\b(?:access|account|search)\b/i;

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
  if (RESTRICTED.test(text)) throw new UpworkError('restricted', text, Math.max(HOUR_MS, statedWait(text)), body);
  throw new UpworkError('rejected', String(body?.error?.message ?? body?.message ?? body?.reason ?? text) || 'Upwork returned no details', 0, body);
}

function asUpworkError(error: unknown): UpworkError {
  if (error instanceof UpworkError) return error;
  const message = errorText(error);
  if (error instanceof UnauthorizedError || /\b401\b|unauthorized/i.test(message)) return new UpworkError('auth', message);
  if (THROTTLE.test(message)) return new UpworkError('throttled', message, statedWait(message));
  return new UpworkError('network', message);
}

/** How long Upwork asks to wait, in milliseconds; 0 when it does not say. */
export function statedWait(text: string): number {
  const field = /retry.?after(?:_seconds)?"?\s*[:=]\s*"?(\d+)/i.exec(text);
  if (field) return Number(field[1]) * 1000;
  const match = /(\d+)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b/i.exec(text);
  if (!match) return 0;
  return Number(match[1]) * { s: 1000, m: 60_000, h: HOUR_MS }[match[2][0].toLowerCase() as 's' | 'm' | 'h'];
}
