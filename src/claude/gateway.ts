import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { log, type Sql } from '../db.ts';
import type { SettingsStore } from '../settings.ts';

export type StepName = 'triage' | 'assess' | 'draft' | 'review' | 'revise';

/** Raised when today's spend has reached the cap; work waits instead of failing. */
export class BudgetError extends Error {}

interface Price {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

// USD per million tokens.
const PRICES: Record<string, Price> = {
  'claude-opus-5-5': { input: 4, output: 20, cache_read: 0.2, cache_write: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cache_read: 0.1, cache_write: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cache_read: 0.01, cache_write: 0.125 },
};
/** Used for models a refusal fallback may pick; deliberately on the high side. */
const OTHER_MODEL: Price = { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 };

/** The only code that calls Claude: one structured answer per request, no tools, cost recorded, daily cap enforced. */
export class ClaudeGateway {
  private readonly sql: Sql;
  private readonly settings: SettingsStore;
  private readonly client = new Anthropic({ maxRetries: 3 });

  constructor(sql: Sql, settings: SettingsStore) {
    this.sql = sql;
    this.settings = settings;
  }

  async spentToday(): Promise<number> {
    const [row] = await this.sql`
      select coalesce(sum(cost_usd), 0)::float8 as total from llm_call
      where (created_at at time zone ${this.settings.current.timezone})::date = (now() at time zone ${this.settings.current.timezone})::date`;
    return row.total;
  }

  async ask<T>(step: StepName, jobId: string | null, schema: z.ZodType<T>, policy: string, content: string): Promise<T> {
    const { claude } = this.settings.current;
    if ((await this.spentToday()) >= claude.daily_cap_usd) throw new BudgetError('Daily Claude spend cap reached');
    const { model, effort } = claude.steps[step];
    const started = Date.now();
    // Haiku has no server-side fallback for refusals.
    const fallback = model.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const };
    const stream = this.client.beta.messages.stream({
      model,
      max_tokens: 32_000,
      ...fallback,
      system: [{ type: 'text', text: policy, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content }],
      output_config: { effort, format: { type: 'json_schema', schema: zodOutputFormat(schema).schema } },
    });
    const message = await stream.finalMessage();
    const price = PRICES[message.model] ?? OTHER_MODEL;
    const u = message.usage;
    const read = u.cache_read_input_tokens ?? 0;
    const write = u.cache_creation_input_tokens ?? 0;
    const cost = (u.input_tokens * price.input + u.output_tokens * price.output + read * price.cache_read + write * price.cache_write) / 1e6;
    await this.sql`
      insert into llm_call (step, job_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, latency_ms, stop_reason)
      values (${step}, ${jobId}, ${message.model}, ${u.input_tokens}, ${u.output_tokens}, ${read}, ${write}, ${cost}, ${Date.now() - started}, ${message.stop_reason})`;
    log('claude_call', { step, job_id: jobId, model: message.model, cost_usd: cost, ms: Date.now() - started, stop: message.stop_reason });
    if (message.stop_reason !== 'end_turn') throw new Error(`Claude stopped early on ${step}: ${message.stop_reason}`);
    const text = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    return schema.parse(JSON.parse(text));
  }
}
