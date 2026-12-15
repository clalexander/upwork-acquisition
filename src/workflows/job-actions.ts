import type { BoostTiming } from '../policy/strategy.ts';
import { REQUESTED_PRIORITY, type JobRow, type Stage, type Store } from '../store.ts';
import { parseRow } from '../upwork/parse.ts';
import type { Notifier } from './notifier.ts';

/** Stages in which Chris may change a job. */
export const EDITABLE: Stage[] = ['awaiting_user', 'preview_ready'];
const WAITING: Stage[] = ['new', 'triage_queued', 'detail_queued', 'assess_queued', 'draft_queued', 'revise_queued', 'notify_queued'];

/** The job ID in an Upwork link, or the ID itself. */
export function jobIdIn(text: string): string | null {
  return /~02(\d{15,})/.exec(text)?.[1] ?? /\b(\d{15,})\b/.exec(text)?.[1] ?? null;
}

/**
 * What Chris can do with a job. Buttons, slash commands and messages all end up here.
 * Each method returns one sentence for Chris. Nothing here writes to Upwork.
 */
export class JobActions {
  private readonly store: Store;
  private readonly notifier: Notifier;
  private readonly userId: string;

  constructor(store: Store, notifier: Notifier, userId: string) {
    this.store = store;
    this.notifier = notifier;
    this.userId = userId;
  }

  /** Starts the analysis of any job, whether or not a search has found it. */
  async analyze(reference: string, note = ''): Promise<string> {
    const id = jobIdIn(reference);
    if (!id) throw new Error('I need the job link from Upwork, or its long number.');
    await this.store.recordAction(this.userId, 'request_analysis', null, { job_id: id, note });
    const applied = await this.store.applicationForJob(id);
    if (applied) return `You already applied to "${applied.job_title}" (${applied.status}).`;
    const known = await this.store.job(id);
    const facts = [...(known?.facts ?? []), ...(note ? [note] : [])];
    const patch = { facts, priority: REQUESTED_PRIORITY, closed_reason: null };
    if (!known) {
      await this.store.upsertJob(parseRow({ id, title: `Job ${id}` }), 'requested', { id, note });
      await this.store.advance(id, 'new', 'detail_queued', patch);
      return 'Analysis started. The card appears here when it is ready.';
    }
    if (EDITABLE.includes(known.stage)) {
      if (note) return this.addFact(id, note);
      await this.notifier.card(id);
      return `"${known.title}" is already analyzed; its card is up to date.`;
    }
    await this.store.sql`delete from exclusion where type = 'job' and value = ${id}`;
    if (await this.store.advance(id, ['closed', 'new', 'triage_queued', 'detail_queued'], 'detail_queued', patch)) {
      return `Analysis of "${known.title}" started. The card appears here when it is ready.`;
    }
    await this.store.patch(id, { priority: REQUESTED_PRIORITY, facts });
    return `"${known.title}" is already being worked on (${known.stage.replaceAll('_', ' ')}); it now goes first.`;
  }

  async addFact(jobId: string, fact: string): Promise<string> {
    const job = await this.existing(jobId);
    await this.store.recordAction(this.userId, 'provide_fact', jobId, { fact });
    return this.requeue(jobId, 'assess_queued', { facts: [...job.facts, fact], priority: REQUESTED_PRIORITY }, 'Reassessing with that fact.');
  }

  async redraft(jobId: string, strategyId: string | null): Promise<string> {
    await this.existing(jobId);
    await this.store.recordAction(this.userId, 'switch_strategy', jobId, { strategy_id: strategyId });
    return this.requeue(jobId, 'draft_queued', strategyId ? { fixed_strategy_id: strategyId } : {}, strategyId ? 'Redrafting with that strategy.' : 'Writing a new draft.');
  }

  /** Passes Chris's words to the step that answers questions about a draft, or changes it. */
  async discuss(jobId: string, text: string): Promise<string> {
    if (!(await this.store.draft(jobId))) throw new Error('This job has no draft yet.');
    await this.store.recordAction(this.userId, 'thread_reply', jobId);
    const queued = await this.requeue(jobId, 'revise_queued', {}, 'Working on the draft.');
    await this.store.sql`insert into thread_message (job_id, author, text) values (${jobId}, 'chris', ${text})`;
    return queued;
  }

  async setInterest(jobId: string, level: number): Promise<void> {
    await this.store.recordAction(this.userId, 'set_interest', jobId, { level });
    await this.change(jobId, { interest_level: level });
  }

  async setBoostTiming(jobId: string, timing: BoostTiming | null): Promise<void> {
    await this.store.recordAction(this.userId, 'set_boost_timing', jobId, { timing });
    await this.change(jobId, { boost_timing: timing });
  }

  async skip(jobId: string, reason: string, exclude: { client?: boolean; keyword?: string } = {}): Promise<string> {
    const job = await this.existing(jobId);
    await this.store.cancelPreviews(jobId);
    await this.store.recordAction(this.userId, 'skip', jobId, { reason });
    const closed = await this.store.advance(jobId, [...EDITABLE, ...WAITING], 'closed', {
      disposition: 'skip',
      closed_reason: `you skipped it${reason ? `: ${reason}` : ''}`,
    });
    if (!closed) return `"${job.title}" cannot be skipped now (${job.stage.replaceAll('_', ' ')}).`;
    await this.store.exclude('job', jobId, reason);
    if (exclude.client && job.client_id) await this.store.exclude('client', job.client_id, reason);
    if (exclude.keyword) await this.store.exclude('keyword', exclude.keyword, reason);
    return `Skipped "${job.title}".`;
  }

  /** Sends a job back to an earlier step, cancelling any open preview first (LOOP-010). */
  async requeue(jobId: string, to: 'draft_queued' | 'assess_queued' | 'revise_queued', patch: Partial<JobRow>, done: string): Promise<string> {
    await this.store.cancelPreviews(jobId);
    if (await this.store.advance(jobId, EDITABLE, to, patch)) return done;
    const { stage } = await this.existing(jobId);
    throw new Error(
      stage === 'closed' ? 'This job is closed. Reopen it first.'
      : stage === 'submitted' || stage === 'monitoring' ? 'This proposal is already submitted.'
      : `This job is being worked on (${stage.replaceAll('_', ' ')}). Try again in a minute.`,
    );
  }

  private async change(jobId: string, patch: Partial<JobRow>): Promise<void> {
    await this.store.patch(jobId, patch);
    await this.store.cancelPreviews(jobId);
    await this.store.advance(jobId, 'preview_ready', 'awaiting_user');
    await this.notifier.card(jobId);
  }

  private async existing(jobId: string): Promise<JobRow> {
    const job = await this.store.job(jobId);
    if (!job) throw new Error('No job with that ID is stored.');
    return job;
  }
}
