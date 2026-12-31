import { log } from '../db.ts';
import type { Draft } from '../claude/schemas.ts';
import { REQUESTED_PRIORITY } from '../policy/attention.ts';
import type { JobRow, Move, Stage, Store } from '../store.ts';
import { errorText } from '../text.ts';
import { parseRow } from '../upwork/parse.ts';
import type { JobWork } from './job-work.ts';
import type { Notifier } from './notifier.ts';

/** Stages in which nothing is done for a job until Chris decides. */
const DECIDING: Stage[] = ['awaiting_user', 'preview_ready'];
/** Stages before the assessment, which then reads everything that Chris has told by itself. */
const NOT_ASSESSED: Stage[] = ['new', 'triage_queued', 'detail_queued'];
/** Stages in which the next draft is still to come, and can take in what Chris says now. */
const BEFORE_DRAFT: Stage[] = [...NOT_ASSESSED, 'assess_queued'];
/** Stages in which something is stopped when Chris asks for something else. */
const IN_WORK: Stage[] = ['assess_queued', 'draft_queued', 'revise_queued', 'preview_pending'];
const OVER: Stage[] = ['submitted', 'monitoring', 'closed'];
const MOST_TRIES = 5;

/** Where a job goes when Chris says something. Without a new `turn`, what runs for it goes on. */
interface Redirect extends Omit<Move, 'turn'> {
  to: Stage;
  patch?: Partial<JobRow>;
  restart?: boolean;
}

/** The job ID in an Upwork link, or the ID itself. */
export function jobIdIn(text: string): string | null {
  return /~02(\d{15,})/.exec(text)?.[1] ?? /\b(\d{15,})\b/.exec(text)?.[1] ?? null;
}

/** The answer to Chris, who should know when something else was stopped for it. */
const instead = ({ stage }: JobRow, done: string): string => (IN_WORK.includes(stage) ? `I stopped what I was doing for this job. ${done}` : done);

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
  boost_max?: number | null;
}

export function applyEdit(draft: Draft, edit: DraftEdit): Draft {
  const { amount = draft.terms.amount, hours = draft.terms.hours.base, duration = draft.terms.duration, milestones = draft.terms.milestones, ...rest } = edit;
  const { low, high } = draft.terms.hours;
  return { ...draft, ...rest, terms: { ...draft.terms, amount, duration, milestones, hours: { low: Math.min(low, hours), base: hours, high: Math.max(high, hours) } } };
}

const keepEdit = (edit: DraftEdit): string => `Chris set this in the last draft, so keep it: ${JSON.stringify(edit)}`;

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
  private readonly running: JobWork;

  constructor(store: Store, notifier: Notifier, userId: string, drafts: DraftEditor, running: JobWork) {
    this.store = store;
    this.notifier = notifier;
    this.userId = userId;
    this.drafts = drafts;
    this.running = running;
  }

  /**
   * Chris's newest word wins: the job goes where it says, whatever is done for the job right now. A step that runs is
   * stopped and its result does not count, and a preview from before cannot be confirmed any more. `decide` gets the job
   * as it is, and is asked again when a step has moved it meanwhile. Returns the job as it was.
   */
  private async redirect(jobId: string, decide: (job: JobRow) => Redirect): Promise<JobRow> {
    for (let tries = 0; tries < MOST_TRIES; tries++) {
      const job = await this.existing(jobId);
      const { to, patch = {}, restart = true, ...move } = decide(job);
      await this.store.cancelPreviews(jobId);
      // Cancelling comes first, so a tap on Submit either is seen here or finds no preview.
      if (await this.store.isSubmitting(jobId)) throw new Error('This proposal is being submitted right now, and that cannot be stopped. Nothing else was changed.');
      if (await this.store.advance(jobId, job.stage, to, { ...patch, ...(restart ? { turn: job.turn + 1 } : {}) }, { ...move, turn: job.turn })) {
        if (restart) this.running.stop(jobId);
        if (job.slack_ts) await this.refresh(jobId);
        return job;
      }
    }
    throw new Error('This job changes too quickly right now. Try again in a moment.');
  }

  /** Stops with the reason when nothing can be done for a job any more. */
  private open(job: JobRow): JobRow {
    if (job.stage === 'closed') throw new Error('This job is closed. Reopen it first.');
    if (OVER.includes(job.stage)) throw new Error('This proposal is already submitted.');
    return job;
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
    this.open(job);
    await this.store.recordAction(this.userId, 'respond', jobId, { ...changes });
    if (preferred) await this.store.patch(jobId, preferences);
    if (edited) await this.drafts.saveEdit(job, (draft) => applyEdit(draft, edit));

    if (answered || strategy_id) {
      const told = [
        ...answers.map((a) => `${a.question} Chris: ${a.answer}`),
        ...(facts ? [facts] : []),
        // The next draft is written from scratch, so what Chris set or asked for goes along.
        ...(edited ? [keepEdit(edit)] : []),
        ...(instruction ? [askForDraft(instruction)] : []),
      ];
      // Whoever answers wants to apply, so the letter follows when the job still fits.
      const patch = { wants_letter: true, ...(answers.length > 0 ? { answered: true } : {}), ...(strategy_id ? { fixed_strategy_id: strategy_id } : {}) };
      if (!answered) return this.newDraft(jobId, patch, told, 'I write a new draft with that strategy and tell you here when it is ready.');
      return this.assessAgain(jobId, patch, told, 'Thanks. I assess the job again with that, and write the proposal if it still fits. I tell you here when it is ready. The decision stays with you.');
    }
    if (instruction) return this.discuss(jobId, edited ? `${instruction}\n${keepEdit(edit)}` : instruction);
    if (!edited) {
      await this.refresh(jobId);
      return 'Saved.';
    }
    // A draft that is being written replaces the one that was just changed, so it has to know.
    const before = await this.redirect(jobId, (now) => {
      const { stage } = this.open(now);
      if (stage === 'revise_queued') return { to: stage, said: { author: 'chris', text: keepEdit(edit) } };
      if (BEFORE_DRAFT.includes(stage)) return { to: stage, told: [keepEdit(edit)], restart: false };
      return stage === 'draft_queued' ? { to: stage, told: [keepEdit(edit)] } : { to: 'notify_queued' };
    });
    return instead(before, 'Saved.');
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

  /** Chris wants to apply, also when the suggestion is to skip the job. */
  async write(jobId: string): Promise<string> {
    // The name is from when this only existed against a suggestion to skip. The suggestion is kept along with it.
    await this.store.recordAction(this.userId, 'write_anyway', jobId);
    return this.newDraft(jobId, {}, [], 'I write the proposal and tell you here when it is ready, in a few minutes.');
  }

  /** Puts the client's formal questions, which only showed up at Upwork's preview, into a new draft. */
  async answerScreening(jobId: string, questions: string[]): Promise<void> {
    await this.newDraft(jobId, {}, [`The client's formal screening questions, which the draft must answer: ${JSON.stringify(questions)}`], '');
  }

  /** Has a draft written from scratch. While the assessment is still to come, the draft that follows it takes everything in. */
  private async newDraft(jobId: string, patch: Partial<JobRow>, told: string[], done: string): Promise<string> {
    const before = await this.redirect(jobId, (job) => {
      const early = BEFORE_DRAFT.includes(this.open(job).stage);
      return { to: early ? job.stage : 'draft_queued', patch: { ...patch, wants_letter: true, priority: REQUESTED_PRIORITY }, told, restart: !early };
    });
    return BEFORE_DRAFT.includes(before.stage) ? 'Noted. I still assess this job, and the draft after that takes it in.' : instead(before, done);
  }

  /** Stops what is done for a job and gives it back to Chris, with the draft it had. */
  async stop(jobId: string): Promise<string> {
    const job = await this.existing(jobId);
    await this.store.recordAction(this.userId, 'stop_work', jobId);
    if (DECIDING.includes(job.stage)) return 'Nothing is running for this job.';
    if (!job.notified_at) return `I have not suggested "${job.title}" yet, so there is nothing to go back to. Skip it if you do not want it.`;
    await this.giveBack(jobId);
    const draft = await this.store.draft(jobId);
    return draft ? `Stopped. Draft ${draft.version} is the current one again.` : 'Stopped. There is no draft.';
  }

  private async giveBack(jobId: string): Promise<void> {
    await this.redirect(jobId, (job) => {
      const answering = this.open(job).stage === 'revise_queued';
      return { to: 'awaiting_user', patch: { wants_letter: false }, ...(answering ? { said: { author: 'claude', text: 'Chris stopped this, so what they asked for last no longer counts.' } } : {}) };
    });
  }

  /** Goes on with the draft that is there, although a new assessment suggests to skip the job. */
  async keepDraft(jobId: string): Promise<string> {
    const job = this.open(await this.existing(jobId));
    await this.store.recordAction(this.userId, 'keep_draft', jobId);
    await this.giveBack(jobId);
    await this.drafts.saveEdit(job, (draft) => draft);
    return 'The draft stays as it is.';
  }

  /** Shows where the job is now. The change itself is already saved, so a failure here only costs the label. */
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
    const patch = { priority: REQUESTED_PRIORITY, closed_reason: null };
    const told = note ? [note] : [];
    if (!known) {
      await this.store.upsertJob(parseRow({ id, title: `Job ${id}` }), 'requested', { id, note });
      await this.store.advance(id, 'new', 'detail_queued', patch, { told });
      return 'Analysis started. The card appears here when it is ready.';
    }
    if (DECIDING.includes(known.stage) && !note) {
      await this.notifier.card(id);
      return `"${known.title}" is already analyzed; its card is up to date.`;
    }
    await this.store.allowAgain(id);
    if (await this.store.advance(id, ['closed', ...NOT_ASSESSED], 'detail_queued', patch, { told })) {
      return `Analysis of "${known.title}" started. The card appears here when it is ready.`;
    }
    if (note) return this.addFact(id, note);
    await this.store.patch(id, { priority: REQUESTED_PRIORITY });
    return `"${known.title}" is already being worked on (${known.stage.replaceAll('_', ' ')}); it now goes first.`;
  }

  async addFact(jobId: string, fact: string): Promise<string> {
    await this.existing(jobId);
    await this.store.recordAction(this.userId, 'provide_fact', jobId, { fact });
    return this.assessAgain(jobId, {}, [fact], 'I assess the job again with that fact and tell you in its thread what I would do now.');
  }

  private async assessAgain(jobId: string, patch: Partial<JobRow>, told: string[], done: string): Promise<string> {
    const before = await this.redirect(jobId, (job) => ({ to: NOT_ASSESSED.includes(this.open(job).stage) ? job.stage : 'assess_queued', patch: { ...patch, priority: REQUESTED_PRIORITY }, told }));
    return NOT_ASSESSED.includes(before.stage) ? 'Noted. The assessment of this job is still to come and takes that in.' : instead(before, done);
  }

  async redraft(jobId: string, strategyId: string | null): Promise<string> {
    await this.existing(jobId);
    await this.store.recordAction(this.userId, 'switch_strategy', jobId, { strategy_id: strategyId });
    return this.newDraft(jobId, strategyId ? { fixed_strategy_id: strategyId } : {}, [], 'I write a new draft and tell you in the thread when it is ready.');
  }

  /** Passes Chris's words to the step that answers questions about a draft, or changes it. */
  async discuss(jobId: string, text: string): Promise<string> {
    await this.existing(jobId);
    await this.store.recordAction(this.userId, 'thread_reply', jobId);
    if (!(await this.store.draft(jobId))) return this.newDraft(jobId, {}, [askForDraft(text)], 'I write the proposal with that and tell you here when it is ready.');
    const before = await this.redirect(jobId, (job) => {
      const { stage } = this.open(job);
      const patch = { priority: REQUESTED_PRIORITY };
      const told = [askForDraft(text)];
      if (BEFORE_DRAFT.includes(stage)) return { to: stage, patch, told, restart: false };
      // A draft that is being written, or that Chris has not seen, is written again with the wish.
      if (stage === 'draft_queued' || (stage === 'notify_queued' && !job.notified_at)) return { to: 'draft_queued', patch, told };
      return { to: 'revise_queued', patch, said: { author: 'chris', text } };
    });
    if (BEFORE_DRAFT.includes(before.stage)) return 'Noted. The next draft of this job takes that in.';
    return instead(before, 'I work on the draft and answer here.');
  }

  /**
   * The most Connects for a boost. Before the proposal is submitted it is a plan, which Submit approves as its button says
   * it; null goes back to the suggestion. After that it changes what Chris approved, and only they can raise it (`mayRaise`).
   */
  async setBoostMax(jobId: string, max: number | null, { mayRaise }: { mayRaise: boolean }): Promise<string> {
    const job = await this.existing(jobId);
    if (!OVER.includes(job.stage)) {
      await this.store.recordAction(this.userId, 'set_boost_max', jobId, { max });
      await this.store.patch(jobId, { boost_max: max });
      await this.refresh(jobId);
      return max === 0 ? 'No boost for this one.' : max === null ? 'The most for a boost goes by the match again.' : `A boost may cost at most ${max} Connects. Submitting the proposal approves that.`;
    }
    const auto = job.auto_boost;
    if (!auto) throw new Error('No automatic boost was approved with this proposal. "Check boost price" on its card boosts it by hand once the client is active.');
    const most = max ?? 0;
    if (most > auto.max && !mayRaise) throw new Error('Only Chris can raise the most for an approved boost, with "Change boost maximum" on the card.');
    await this.store.recordAction(this.userId, 'set_boost_max', jobId, { max: most });
    if (await this.store.isSubmitting(jobId)) throw new Error('The boost is being added right now, and that cannot be stopped.');
    const changed = await this.store.changeAutoBoost(jobId, { max: most });
    await this.refresh(jobId);
    if (!changed) return 'I have already tried the boost of this proposal, so nothing changed.';
    return most === 0 ? 'The automatic boost is off.' : `I boost this one by myself for at most ${most} Connects, once the client is active.`;
  }

  async skip(jobId: string, reason: string, exclude: { client?: boolean; keyword?: string } = {}): Promise<string> {
    const job = this.open(await this.existing(jobId));
    await this.store.recordAction(this.userId, 'skip', jobId, { reason });
    await this.redirect(jobId, (now) => {
      this.open(now);
      return { to: 'closed', patch: { disposition: 'skip', closed_reason: `you skipped it${reason ? `: ${reason}` : ''}` } };
    });
    await this.store.exclude('job', jobId, reason);
    if (exclude.client && job.client_id) await this.store.exclude('client', job.client_id, reason);
    if (exclude.keyword) await this.store.exclude('keyword', exclude.keyword, reason);
    return `Skipped "${job.title}".`;
  }

  /** Takes a job that only invited freelancers can apply to off Chris's list. An invitation brings it back by itself. */
  async setAside(jobId: string): Promise<string> {
    await this.existing(jobId);
    await this.store.recordAction(this.userId, 'set_aside', jobId);
    await this.redirect(jobId, (job) => {
      if (job.stage !== 'closed') this.open(job);
      return { to: 'closed', patch: { disposition: 'invitation_only', closed_reason: 'you wait for an invitation from the client' } };
    });
    await this.store.allowAgain(jobId);
    return 'Set aside. It is off your list, and comes back here with its draft if the client invites you.';
  }

  private async existing(jobId: string): Promise<JobRow> {
    const job = await this.store.job(jobId);
    if (!job) throw new Error('No job with that ID is stored.');
    return job;
  }
}
