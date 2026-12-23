import { createHash } from 'node:crypto';
import { log, type Sql } from '../db.ts';
import { errorText } from '../text.ts';
import type { StepName } from './gateway.ts';

export type IssueType =
  /** The request itself failed: network, limits, a wrong key or a rejected request. */
  | 'api_error'
  | 'refused'
  | 'truncated'
  | 'invalid_output'
  /** Another model answered because the configured one declined. */
  | 'fallback_model'
  /** The answer was well formed but left out something it had to contain. */
  | 'incomplete_output'
  /** A draft broke a rule that code checks; `context.fixed` says whether the second attempt passed. */
  | 'failed_checks'
  /** Code after the answer failed. */
  | 'step_failed'
  /** A job that Chris waits for did not move for a while. */
  | 'step_stuck'
  /** An action Claude chose from Chris's message failed. */
  | 'action_failed'
  /** Chris asked for something no action can do. */
  | 'missing_action'
  /** Chris says a result was wrong. */
  | 'reported'
  /** Chris said how something should be from now on. */
  | 'standing_request'
  /** Upwork did not submit a proposal or a boost that Chris had confirmed. */
  | 'submission_failed';

/** One request to Claude, kept so that a problem can be understood and replayed. */
export interface CallTrace {
  step: StepName;
  job_id: string | null;
  model: string;
  effort: string;
  prompt_hash: string;
  settings_version: number;
  input: unknown;
  output: string | null;
  request_id: string | null;
  stop_reason: string | null;
}

export interface IssueRow {
  id: number;
  type: IssueType;
  step: string;
  job_id: string | null;
  message: string;
  context: Record<string, unknown>;
  occurrences: number;
  status: 'open' | 'resolved';
  resolution: string | null;
  first_seen_at: Date;
  last_seen_at: Date;
}

/** Already in the issue log, so the caller only has to handle the failure. */
export class LoggedError extends Error {}

/** The log of problems with AI steps and submissions, and of what Chris asked for in Slack. Repeats of an open issue are counted, and keep the latest context. */
export class IssueLog {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  async record(
    type: IssueType,
    message: string,
    about: Partial<Omit<CallTrace, 'step'>> & { step: StepName | 'detail' | 'submit'; job_id: string | null },
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const { step, job_id, ...trace } = about;
    // Numbers vary between repeats of one problem (times, IDs, counts).
    const fingerprint = createHash('sha256').update([type, step, job_id, message.replace(/\d+/g, '#').slice(0, 300)].join('|')).digest('hex').slice(0, 24);
    try {
      const [row] = await this.sql`
        insert into ai_issue (type, step, job_id, message, context, fingerprint)
        values (${type}, ${step}, ${job_id}, ${message.slice(0, 2000)}, ${this.sql.json({ ...trace, ...extra } as never)}, ${fingerprint})
        on conflict (fingerprint) where status = 'open' do update set
          occurrences = ai_issue.occurrences + 1, context = excluded.context, message = excluded.message, last_seen_at = now()
        returning id, occurrences`;
      log('ai_issue', { id: row.id, type, step, job_id, occurrences: row.occurrences, message: message.slice(0, 300) });
    } catch (error) {
      // Losing a log entry must never break the step it describes.
      log('ai_issue_not_saved', { type, step, job_id, message: message.slice(0, 300), error: errorText(error) });
    }
  }

  async savePrompt(hash: string, text: string): Promise<void> {
    await this.sql`insert into ai_prompt (hash, text) values (${hash}, ${text}) on conflict do nothing`;
  }

  async open(limit = 20): Promise<IssueRow[]> {
    return this.sql<IssueRow[]>`select * from ai_issue where status = 'open' order by last_seen_at desc limit ${limit}`;
  }

  /** What was recorded about one job, whether it is settled or not. */
  async messages(type: IssueType, jobId: string): Promise<string[]> {
    const rows = await this.sql<{ message: string }[]>`select message from ai_issue where type = ${type} and job_id = ${jobId} order by id`;
    return rows.map((r) => r.message);
  }

  async get(id: number): Promise<(IssueRow & { prompt: string | null }) | undefined> {
    const [row] = await this.sql<(IssueRow & { prompt: string | null })[]>`
      select i.*, p.text as prompt from ai_issue i left join ai_prompt p on p.hash = i.context->>'prompt_hash' where i.id = ${id}`;
    return row;
  }

  async resolve(id: number, resolution: string): Promise<boolean> {
    const rows = await this.sql`
      update ai_issue set status = 'resolved', resolution = ${resolution}, resolved_at = now() where id = ${id} and status = 'open' returning id`;
    return rows.length > 0;
  }

  async openCount(): Promise<number> {
    const [row] = await this.sql`select count(*)::int as n from ai_issue where status = 'open'`;
    return row.n;
  }
}
