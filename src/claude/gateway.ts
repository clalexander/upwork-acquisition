import { createHash } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import type { BetaRunnableTool } from '@anthropic-ai/sdk/lib/tools/BetaRunnableTool';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { log, type Sql } from '../db.ts';
import { localTime, type SettingsStore } from '../settings.ts';
import { errorText } from '../text.ts';
import { daysLeftInMonth, todaysLimit, type Spending } from './budget.ts';
import { LoggedError, type CallTrace, type IssueLog } from './issues.ts';

export type StepName = 'triage' | 'quick_assess' | 'assess' | 'draft' | 'review' | 'revise' | 'advise' | 'reply' | 'command';
/**
 * Steps whose instructions stay in Claude's cache for an hour instead of five minutes, because their requests come every
 * few minutes to half an hour. Writing to it costs more, so a step that runs rarely is better off without.
 */
const HOUR_CACHE: readonly StepName[] = ['assess'];
/** Every use starts the hour anew, so a tiny request before its end keeps the instructions there for a fraction of writing them again. */
const KEEP_WARM_MS = 50 * 60_000;
const CACHE_MS = 60 * 60_000;

export type UnavailableType = 'not_configured' | 'budget' | 'api_down';

export interface AskOptions {
  /** Chris waits for it, or it finishes work that is already paid for. It may use what is left of the month, not only today's share. */
  urgent?: boolean;
  /** Stops the request when its answer is no longer wanted. */
  signal?: AbortSignal | undefined;
}

/** Chris has asked for something else meanwhile, so this work no longer counts. Nothing failed. */
export class SupersededError extends Error {}

/** Output tokens per second, for the cost of a request that was stopped before it said what it used. */
const TYPICAL_SPEED = 110;

/** Claude cannot be used for now. Work waits instead of failing. */
export class ClaudeUnavailableError extends Error {
  readonly type: UnavailableType;
  readonly retryMinutes: number;

  constructor(type: UnavailableType, message: string, retryMinutes: number) {
    super(message);
    this.type = type;
    this.retryMinutes = retryMinutes;
  }
}

/** A result together with the request that produced it, for the issue log. */
export interface Answer<T> {
  value: T;
  trace: CallTrace;
}

interface Price {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  cache_write_hour: number;
}

// USD per million tokens.
const PRICES: Record<string, Price> = {
  'claude-opus-5-5': { input: 4, output: 20, cache_read: 0.2, cache_write: 5, cache_write_hour: 8 },
  'claude-sonnet-5-5': { input: 2, output: 10, cache_read: 0.1, cache_write: 2.5, cache_write_hour: 4 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cache_read: 0.01, cache_write: 0.125, cache_write_hour: 0.2 },
};
/** Used for models a refusal fallback may pick; deliberately on the high side. */
const OTHER_MODEL: Price = { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25, cache_write_hour: 10 };
const MAX_ACTION_ROUNDS = 8;

type Message = Anthropic.Beta.Messages.BetaMessage;

/** USD for one answer. */
export function costOf(model: string, u: Message['usage']): number {
  const price = PRICES[model] ?? OTHER_MODEL;
  const hour = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const short = (u.cache_creation_input_tokens ?? 0) - hour;
  const read = u.cache_read_input_tokens ?? 0;
  return (u.input_tokens * price.input + u.output_tokens * price.output + read * price.cache_read + short * price.cache_write + hour * price.cache_write_hour) / 1e6;
}

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** The only code that calls Claude: cost recorded, budget kept, every problem logged with its context. */
export class ClaudeGateway {
  readonly issues: IssueLog;
  private readonly sql: Sql;
  private readonly settings: SettingsStore;
  private readonly client: Anthropic | null;
  /** When the cached instructions of a step were last used, and which ones. */
  private readonly cached = new Map<StepName, { at: number; prompt_hash: string }>();

  constructor(sql: Sql, settings: SettingsStore, issues: IssueLog, apiKey: string | undefined) {
    this.sql = sql;
    this.settings = settings;
    this.issues = issues;
    this.client = apiKey ? new Anthropic({ apiKey, maxRetries: 3 }) : null;
  }

  get configured(): boolean {
    return this.client !== null;
  }

  async spending(): Promise<Spending> {
    const { timezone, claude } = this.settings.current;
    const { date } = localTime(timezone);
    const [{ today, month }] = await this.sql`
      select coalesce(sum(cost_usd) filter (where day = ${date}::date), 0)::float8 as today, coalesce(sum(cost_usd), 0)::float8 as month
      from (select cost_usd, (created_at at time zone ${timezone})::date as day from llm_call) c
      where day >= date_trunc('month', ${date}::date)`;
    const budget = claude.monthly_budget_usd;
    const daysLeft = claude.no_daily_limit_on === date ? 1 : daysLeftInMonth(date);
    return { today, today_limit: todaysLimit(budget, month - today, daysLeft), month, month_budget: budget };
  }

  /** One structured answer to one request, without tools. */
  async ask<T>(step: StepName, jobId: string | null, schema: z.ZodType<T>, policy: string, content: string, { urgent = false, signal }: AskOptions = {}): Promise<Answer<T>> {
    const { client, trace, request } = await this.begin(step, jobId, policy, content, urgent);
    const started = Date.now();
    const stream = client.beta.messages.stream(
      {
        ...request,
        max_tokens: 32_000,
        messages: [{ role: 'user', content }],
        output_config: { effort: request.output_config.effort, format: { type: 'json_schema', schema: zodOutputFormat(schema).schema } },
      },
      { signal },
    );
    let message: Message;
    try {
      message = await stream.finalMessage();
    } catch (error) {
      if (!signal?.aborted) throw await this.requestFailed(error, trace);
      const begun = stream.currentMessage;
      // What was written until then is paid for as well.
      if (begun) await this.recordCall({ ...begun, stop_reason: null, usage: { ...begun.usage, output_tokens: Math.round(((Date.now() - started) / 1000) * TYPICAL_SPEED) } }, trace, started, 'stopped');
      throw new SupersededError(`${step} was stopped`);
    }
    await this.received(message, trace, started);
    let problem: string;
    try {
      const parsed = schema.safeParse(JSON.parse(trace.output!));
      if (parsed.success) return { value: parsed.data, trace };
      problem = parsed.error.message;
    } catch (error) {
      problem = errorText(error);
    }
    await this.issues.record('invalid_output', `The answer does not fit the ${step} schema: ${problem}`, trace);
    throw new LoggedError(`Claude's answer on ${step} could not be read`);
  }

  /**
   * Keeps the instructions of a step in Claude's cache while no request comes. They are read and nothing is answered, so
   * this costs a fraction of a cent. Instructions that have changed or already left the cache wait for the next real request.
   */
  async keepWarm<T>(step: StepName, schema: z.ZodType<T>, policy: string): Promise<void> {
    const last = this.cached.get(step);
    const idle = Date.now() - (last?.at ?? 0);
    if (!last || idle < KEEP_WARM_MS || idle >= CACHE_MS || last.prompt_hash !== hashOf(policy)) return;
    // Whatever becomes of it, it is not tried again before the next real request.
    this.cached.delete(step);
    const content = 'Keep these instructions ready. No answer is needed.';
    const { client, trace, request } = await this.begin(step, null, policy, content, false);
    const started = Date.now();
    const message = await client.beta.messages.create({
      ...request,
      max_tokens: 1,
      messages: [{ role: 'user', content }],
      output_config: { effort: request.output_config.effort, format: { type: 'json_schema', schema: zodOutputFormat(schema).schema } },
    });
    await this.recordCall(message, trace, started, 'kept_warm');
  }

  /** Lets Claude choose from a fixed set of actions until it has a reply for Chris. */
  async act(jobId: string | null, policy: string, messages: Anthropic.Beta.Messages.BetaMessageParam[], tools: BetaRunnableTool<any>[], signal?: AbortSignal): Promise<Answer<string>> {
    const { client, trace, request } = await this.begin('command', jobId, policy, messages, true);
    let started = Date.now();
    try {
      const runner = client.beta.messages.toolRunner({ ...request, max_tokens: 16_000, max_iterations: MAX_ACTION_ROUNDS, messages, tools }, { signal });
      for await (const message of runner) {
        await this.received(message, trace, started, ['end_turn', 'tool_use']);
        started = Date.now();
      }
    } catch (error) {
      if (signal?.aborted) throw new SupersededError('command was stopped');
      if (error instanceof LoggedError) throw error;
      throw await this.requestFailed(error, trace);
    }
    if (trace.stop_reason === 'tool_use') {
      await this.issues.record('incomplete_output', `No reply after ${MAX_ACTION_ROUNDS} rounds of actions`, trace);
      throw new LoggedError('That took too many steps, so I stopped. Some of it may be done; check /upwork status.');
    }
    return { value: trace.output!, trace };
  }

  private async begin(step: StepName, jobId: string | null, policy: string, input: unknown, urgent: boolean) {
    if (!this.client) {
      throw new ClaudeUnavailableError('not_configured', 'ANTHROPIC_API_KEY is empty, so nothing can be judged or drafted yet. Add it to .env and run "docker compose up -d".', 5);
    }
    const spent = await this.spending();
    if (spent.month >= spent.month_budget) {
      throw new ClaudeUnavailableError('budget', `The Claude budget of $${spent.month_budget} for this month is used up. New jobs are still collected, but nothing is judged or drafted until next month or a higher budget.`, 30);
    }
    if (spent.today >= spent.today_limit && !urgent) {
      throw new ClaudeUnavailableError('budget', `Claude has cost $${spent.today.toFixed(2)} today, which is today's share of the monthly budget. New jobs are still collected, and judging them goes on tomorrow. What you ask for or answer still runs.`, 30);
    }
    const { model, effort } = this.settings.current.claude.steps[step];
    const trace: CallTrace = {
      step, job_id: jobId, model, effort, input,
      prompt_hash: hashOf(policy),
      settings_version: this.settings.version,
      output: null, request_id: null, stop_reason: null,
    };
    await this.issues.savePrompt(trace.prompt_hash, policy);
    // Haiku has no server-side fallback for refusals.
    const fallback = model.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const };
    const request = {
      model,
      ...fallback,
      system: [{ type: 'text' as const, text: policy, cache_control: { type: 'ephemeral' as const, ttl: HOUR_CACHE.includes(step) ? ('1h' as const) : ('5m' as const) } }],
      output_config: { effort },
    };
    return { client: this.client, trace, request };
  }

  private async recordCall(message: Message, trace: CallTrace, started: number, stop: string | null = message.stop_reason): Promise<void> {
    const u = message.usage;
    const read = u.cache_read_input_tokens ?? 0;
    const write = u.cache_creation_input_tokens ?? 0;
    const cost = costOf(message.model, u);
    if (HOUR_CACHE.includes(trace.step) && read + write > 0) this.cached.set(trace.step, { at: started, prompt_hash: trace.prompt_hash });
    const ms = Date.now() - started;
    await this.sql`
      insert into llm_call (step, job_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, latency_ms, stop_reason)
      values (${trace.step}, ${trace.job_id}, ${message.model}, ${u.input_tokens}, ${u.output_tokens}, ${read}, ${write}, ${cost}, ${ms}, ${stop})`;
    log('claude_call', { step: trace.step, job_id: trace.job_id, model: message.model, cost_usd: cost, ms, stop });
  }

  /** Records cost and the raw answer, and stops on anything but a normal ending. */
  private async received(message: Message, trace: CallTrace, started: number, normal: string[] = ['end_turn']): Promise<void> {
    await this.recordCall(message, trace, started);

    trace.output = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    trace.request_id = message.id;
    trace.stop_reason = message.stop_reason;
    if (!message.model.startsWith(trace.model)) {
      await this.issues.record('fallback_model', `${message.model} answered instead of ${trace.model}`, trace);
    }
    if (normal.includes(message.stop_reason ?? '')) return;
    const type = message.stop_reason === 'refusal' ? 'refused' : 'truncated';
    await this.issues.record(type, `Claude stopped on ${trace.step}: ${message.stop_reason}`, trace, { stop_details: message.stop_details ?? null });
    throw new LoggedError(`Claude stopped early on ${trace.step}: ${message.stop_reason}`);
  }

  /** Logs a failed request and says whether waiting can help. */
  private async requestFailed(error: unknown, trace: CallTrace): Promise<Error> {
    const status = error instanceof Anthropic.APIError ? error.status : undefined;
    const text = errorText(error);
    await this.issues.record('api_error', text, trace, {
      status: status ?? null,
      request_id: error instanceof Anthropic.APIError ? (error.requestID ?? null) : null,
      error_name: error instanceof Error ? error.constructor.name : typeof error,
    });
    if (status === 401 || status === 403) return new ClaudeUnavailableError('not_configured', `Anthropic rejected the API key: ${text.slice(0, 200)}`, 15);
    if (status === 402 || /credit balance/i.test(text)) return new ClaudeUnavailableError('not_configured', `The Anthropic account cannot be billed: ${text.slice(0, 200)}`, 15);
    if (error instanceof Anthropic.APIConnectionError || status === 408 || status === 429 || (status !== undefined && status >= 500)) {
      return new ClaudeUnavailableError('api_down', `Claude is not answering right now: ${text.slice(0, 200)}`, 5);
    }
    return new LoggedError(`The request to Claude failed on ${trace.step}: ${text.slice(0, 300)}`);
  }
}
