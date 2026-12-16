import { errorText, log } from '../db.ts';
import type { BoostTiming } from '../policy/strategy.ts';
import type { Draft } from '../claude/schemas.ts';
import { REQUESTED_PRIORITY, type JobRow, type Stage, type Store } from '../store.ts';
import { parseRow } from '../upwork/parse.ts';
import type { Notifier } from './notifier.ts';

/** Stages in which Chris may change a job. */
export const EDITABLE: Stage[] = ['awaiting_user', 'preview_ready'];
const WAITING: Stage[] = ['new', 'triage_queued', 'detail_queued', 'assess_queued', 'draft_queued', 'revise_queued', 'notify_queued'];
/** Stages before the assessment, which then reads everything that Chris has told by itself. */
const NOT_ASSESSED: Stage[] = ['new', 'triage_queued', 'detail_queued'];
/** Stages in which the assessment or the draft may miss what Chris says now, so the work starts over. */
const IN_WORK: Stage[] = ['assess_queued', 'draft_queued', 'notify_queued'];
const STARTS_OVER = 'I was still working on this job, so I start over with that. The result comes in its thread.';

/** The job ID in an Upwork link, or the ID itself. */
export function jobIdIn(text: string): string | null {
  return /~02(\d{15,})/.exec(text)?.[1] ?? /\b(\d{15,})\b/.exec(text)?.[1] ?? null;
}

const askForDraft = (wish: string): string => `Chris asks for the next draft: ${wish}`;

type Terms = Draft['terms'];

/** Parts of a draft that Chris sets directly. What is absent stays as it is. */
export interface DraftEdit {
  amount?: number;
  hours?: number;
  duration?: Terms['duration'];
  milestones?: Terms['milestones'];
  highlight_evidence_ids?: string[];
  cover_letter?: string;
  screening_answers?: Draft['screening_answers'];
}

/** Everything Chris filled in on a job card. */
export interface JobChanges {
  answers: { question: string; answer: string }[];
  facts: string;
  /** A question or a change request for the draft, in Chris's words. */
  instruction: string;
  edit: DraftEdit;
  strategy_id?: string;
  interest_level?: number;
  boost_timing?: BoostTiming | null;
}

export function applyEdit(draft: Draft, edit: DraftEdit): Draft {
  const { amount = draft.terms.amount, hours = draft.terms.hours.base, duration = draft.terms.duration, milestones = draft.terms.milestones, ...rest } = edit;
  const { low, high } = draft.terms.hours;
  return { ...draft, ...rest, terms: { ...draft.terms, amount, duration, milestones, hours: { low: Math.min(low, hours), base: hours, high: Math.max(high, hours) } } };
}

/** Saves a change by Chris as a new version of the current draft. */
export interface DraftEditor {
  saveEdit(job: JobRow, change: (draft: Draft) => Draft): Promise<void>;
}

/**
 * What Chris can do with a job. Buttons, slash commands and messages all end up here.
 * Each method returns one sentence for Chris. Nothing here writes to Upwork.
 */
export class JobActions {
  private readonly store: Store;
  private readonly notifier: Notifier;
  private readonly userId: string;
  private readonly drafts: DraftEditor;

  constructor(store: Store, notifier: Notifier, userId: string, drafts: DraftEditor) {
    this.store = store;
    this.notifier = notifier;
    this.userId = userId;
    this.drafts = drafts;
  }

  /**
   * Takes everything from a job card in one go and sends the job to the earliest step that needs it:
   * answers start a new assessment, another strategy a new draft, an instruction a revision, and
   * plain edits are only saved.
   */
  async respond(jobId: string, changes: JobChanges): Promise<string> {
    const job = await this.existing(jobId);
    const { answers, facts, instruction, edit, strategy_id, ...preferences } = changes;
    const edited = Object.keys(edit).length > 0;
    const preferred = Object.keys(preferences).length > 0;
    const answered = answers.length > 0 || facts !== '';
    if (!answered && !instruction && !edited && !strategy_id && !preferred) throw new Error('Nothing was answered or changed.');
    if (!EDITABLE.includes(job.stage)) throw this.notEditable(job);
    await this.store.recordAction(this.userId, 'respond', jobId, { ...changes });
    if (preferred) await this.store.patch(jobId, preferences);
    if (edited) await this.drafts.saveEdit(job, (draft) => applyEdit(draft, edit));

    if (answered || strategy_id) {
      const told = [
        ...answers.map((a) => `${a.question} Chris: ${a.answer}`),
        ...(facts ? [facts] : []),
        // The next draft is written from scratch, so what Chris set or asked for goes along.
        ...(edited ? [`Chris set this in the last draft, so keep it: ${JSON.stringify(edit)}`] : []),
        ...(instruction ? [askForDraft(instruction)] : []),
      ];
      const patch = {
        facts: [...job.facts, ...told],
        priority: REQUESTED_PRIORITY,
        ...(answers.length > 0 ? { answered: true } : {}),
        ...(strategy_id ? { fixed_strategy_id: strategy_id } : {}),
      };
      return this.requeue(
        jobId,
        answered ? 'assess_queued' : 'draft_queued',
        patch,
        answered ? 'Thanks. I assess the job again with that and tell you here what I would do now. The decision stays with you.' : 'I write a new draft with that strategy and tell you here when it is ready.',
      );
    }
    if (instruction) return this.discuss(jobId, instruction);
    return this.requeue(jobId, 'notify_queued', {}, 'Saved.');
  }

  /**
   * Brings a closed job back as it was: to the decision when it was assessed in full, with its draft if there is one.
   * Nothing is judged again, because that closed some jobs for a second time.
   */
  async reopen(jobId: string): Promise<string> {
    const job = await this.existing(jobId);
    if (job.stage !== 'closed') return `"${job.title}" is open already.`;
    const applied = await this.store.applicationForJob(jobId);
    if (applied) return `You already applied to "${applied.job_title}" (${applied.status}).`;
    await this.store.recordAction(this.userId, 'reopen', jobId);
    await this.store.allowAgain(jobId);
    const [assessment, draft] = await Promise.all([this.store.assessment(jobId), this.store.draft(jobId)]);
    const patch = { priority: REQUESTED_PRIORITY, closed_reason: null, is_private: false };
    if (assessment?.step !== 'assess') {
      await this.store.advance(jobId, 'closed', 'detail_queued', patch);
      return 'Reopened. It never had a full assessment, so I do that now and tell you here what I would do.';
    }
    await this.store.advance(jobId, 'closed', 'awaiting_user', { ...patch, disposition: assessment.disposition, score: assessment.score });
    return draft ? `Reopened, with draft ${draft.version}.` : 'Reopened. There is no draft yet.';
  }

  /** Writes a proposal although the suggestion is to skip the job. */
  async writeAnyway(jobId: string): Promise<string> {
    await this.store.recordAction(this.userId, 'write_anyway', jobId);
    return this.requeue(jobId, 'draft_queued', { priority: REQUESTED_PRIORITY }, 'I write the proposal and tell you here when it is ready.');
  }

  /** Goes on with the draft that is there, although a new assessment suggests to skip the job. */
  async keepDraft(jobId: string): Promise<string> {
    const job = await this.existing(jobId);
    if (!EDITABLE.includes(job.stage)) throw this.notEditable(job);
    await this.store.recordAction(this.userId, 'keep_draft', jobId);
    await this.drafts.saveEdit(job, (draft) => draft);
    return 'The draft stays as it is.';
  }

  /** Shows that the job is being worked on. The change itself is already saved, so a failure here only costs the label. */
  private async refresh(jobId: string): Promise<void> {
    await this.notifier.card(jobId).catch((error) => log('card_failed', { job_id: jobId, error: errorText(error) }));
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
    await this.store.allowAgain(id);
    if (await this.store.advance(id, ['closed', 'new', 'triage_queued', 'detail_queued'], 'detail_queued', patch)) {
      return `Analysis of "${known.title}" started. The card appears here when it is ready.`;
    }
    await this.store.patch(id, { priority: REQUESTED_PRIORITY, facts });
    return `"${known.title}" is already being worked on (${known.stage.replaceAll('_', ' ')}); it now goes first.`;
  }

  async addFact(jobId: string, fact: string): Promise<string> {
    const job = await this.existing(jobId);
    await this.store.recordAction(this.userId, 'provide_fact', jobId, { fact });
    const patch = { facts: [...job.facts, fact], priority: REQUESTED_PRIORITY };
    if (NOT_ASSESSED.includes(job.stage)) {
      await this.store.patch(jobId, patch);
      return 'Noted. The assessment of this job is still to come and takes that in.';
    }
    if (await this.store.advance(jobId, IN_WORK, 'assess_queued', patch)) return STARTS_OVER;
    return this.requeue(jobId, 'assess_queued', patch, 'I assess the job again with that fact and tell you in its thread what I would do now.');
  }

  async redraft(jobId: string, strategyId: string | null): Promise<string> {
    await this.existing(jobId);
    await this.store.recordAction(this.userId, 'switch_strategy', jobId, { strategy_id: strategyId });
    return this.requeue(jobId, 'draft_queued', { priority: REQUESTED_PRIORITY, ...(strategyId ? { fixed_strategy_id: strategyId } : {}) }, 'I write a new draft and tell you in the thread when it is ready.');
  }

  /** Passes Chris's words to the step that answers questions about a draft, or changes it. */
  async discuss(jobId: string, text: string): Promise<string> {
    const job = await this.existing(jobId);
    await this.store.recordAction(this.userId, 'thread_reply', jobId);
    if ([...NOT_ASSESSED, ...IN_WORK].includes(job.stage)) {
      // The draft is not written yet, or is being replaced, so the wish goes into the next one.
      const patch = { facts: [...job.facts, askForDraft(text)], priority: REQUESTED_PRIORITY };
      if (await this.store.advance(jobId, ['draft_queued', 'notify_queued'], 'draft_queued', patch)) return STARTS_OVER;
      await this.store.patch(jobId, patch);
      return 'Noted. The next draft of this job takes that in.';
    }
    if (!(await this.store.draft(jobId))) throw new Error('This job has no draft yet.');
    const queued = await this.requeue(jobId, 'revise_queued', {}, 'I work on the draft and answer here.');
    await this.store.sql`insert into thread_message (job_id, author, text) values (${jobId}, 'chris', ${text})`;
    return queued;
  }

  async setBoostTiming(jobId: string, timing: BoostTiming | null): Promise<void> {
    await this.store.recordAction(this.userId, 'set_boost_timing', jobId, { timing });
    await this.store.patch(jobId, { boost_timing: timing });
    await this.store.cancelPreviews(jobId);
    await this.store.advance(jobId, 'preview_ready', 'awaiting_user');
    await this.notifier.card(jobId);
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

  /** Takes a job that only invited freelancers can apply to off Chris's list. An invitation brings it back by itself. */
  async setAside(jobId: string): Promise<string> {
    const job = await this.existing(jobId);
    await this.store.cancelPreviews(jobId);
    await this.store.recordAction(this.userId, 'set_aside', jobId);
    const done = await this.store.advance(jobId, [...EDITABLE, ...WAITING, 'closed'], 'closed', {
      disposition: 'invitation_only',
      closed_reason: 'you wait for an invitation from the client',
    });
    if (!done) return `"${job.title}" cannot be set aside now (${job.stage.replaceAll('_', ' ')}).`;
    await this.store.allowAgain(jobId);
    return 'Set aside. It is off your list, and comes back here with its draft if the client invites you.';
  }

  /** Sends a job back to an earlier step, cancelling any open preview first (LOOP-010). */
  async requeue(jobId: string, to: 'draft_queued' | 'assess_queued' | 'revise_queued' | 'notify_queued', patch: Partial<JobRow>, done: string): Promise<string> {
    await this.store.cancelPreviews(jobId);
    if (!(await this.store.advance(jobId, EDITABLE, to, patch))) throw this.notEditable(await this.existing(jobId));
    await this.refresh(jobId);
    return done;
  }

  private notEditable({ stage }: JobRow): Error {
    return new Error(
      stage === 'closed' ? 'This job is closed. Reopen it first.'
      : stage === 'submitted' || stage === 'monitoring' ? 'This proposal is already submitted.'
      : `This job is being worked on (${stage.replaceAll('_', ' ')}). Try again in a minute.`,
    );
  }

  private async existing(jobId: string): Promise<JobRow> {
    const job = await this.store.job(jobId);
    if (!job) throw new Error('No job with that ID is stored.');
    return job;
  }
}
