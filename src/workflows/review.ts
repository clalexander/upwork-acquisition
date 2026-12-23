import { getValue, log, setValue } from '../db.ts';
import { isQuiet, type SettingsStore } from '../settings.ts';
import type { AssessmentRow, JobRow, Store } from '../store.ts';
import { errorText } from '../text.ts';
import type { Notifier } from './notifier.ts';
import { pausedNow, type Pausable } from './runner.ts';

/**
 * A review of the stack of suggested jobs: Chris goes through it one card at a time, best match first (FR-051). It begins
 * with a message about the whole stack, from which Chris starts it, and ends when Chris has not reacted for a while, when
 * the stack is empty, or when suggestions are paused. Jobs that come onto the stack after that start a new one.
 */
export interface ReviewSession {
  /** `offered`: the message about the stack waits for Chris to start. `reviewing`: one card at a time. */
  status: 'offered' | 'reviewing' | 'ended';
  ended: 'timeout' | 'empty' | 'paused' | null;
  /** The job whose card shows the next one. */
  current: string | null;
  /** Show the next job as soon as Chris has decided on the current one. */
  advance: boolean;
  /** The jobs that were on the stack while this review was open. Only others start a new one. */
  known: string[];
  /** Cards shown in this review. */
  shown: number;
  started_at: string;
  /** Chris's last reaction anywhere in Slack, or when the review began. */
  active_at: string;
}

/** What the card that is being reviewed says about the rest of the stack. */
export interface ReviewPeek {
  /** The best job left, or null when this one is the last. */
  next: JobRow | null;
  /** How many wait after `next`. */
  after: number;
  advance: boolean;
}

/** Everything that the message about the stack shows. */
export interface StackView {
  session: ReviewSession;
  /** The stack, best match first. */
  jobs: JobRow[];
  /** The assessment of the first job, for a line about it. */
  first: AssessmentRow | undefined;
  paused: Pausable[];
}

const SESSION = 'review_session';

const isOpen = (s: ReviewSession | null): s is ReviewSession => s !== null && s.status !== 'ended';

export class Review {
  private readonly store: Store;
  private readonly settings: SettingsStore;
  private readonly notifier: Notifier;
  private session: ReviewSession | null = null;
  /** When Chris last did something in Slack. The session takes it over once a minute. */
  private touchedAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  /** What the card being reviewed showed of the stack when it was drawn last. */
  private peekShown = '';

  constructor(store: Store, settings: SettingsStore, notifier: Notifier) {
    this.store = store;
    this.settings = settings;
    this.notifier = notifier;
  }

  /** Takes up the review where it was before a restart. */
  async load(): Promise<void> {
    this.session = (await getValue<ReviewSession>(this.store.sql, SESSION)) ?? null;
  }

  /** Chris did something in Slack, so they are there. */
  touch(): void {
    this.touchedAt = Date.now();
  }

  /** Runs one change of the review at a time, so that two taps never show two cards. */
  private serial<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(run);
    this.queue = result.catch(() => {});
    return result;
  }

  private async save(): Promise<void> {
    await setValue(this.store.sql, SESSION, this.session);
  }

  private isCurrent(jobId: string): boolean {
    return this.session?.status === 'reviewing' && this.session.current === jobId;
  }

  /** What the card of a job shows of the stack; only the card being reviewed shows anything. Cards are drawn during changes, so this waits for none. */
  async peek(jobId: string): Promise<ReviewPeek | null> {
    if (!this.isCurrent(jobId)) return null;
    const rest = (await this.store.stack()).filter((job) => job.id !== jobId);
    return { next: rest[0] ?? null, after: Math.max(0, rest.length - 1), advance: this.session!.advance };
  }

  /**
   * Keeps the review true to the stack, once a minute: ends it after a while without Chris, offers a new one when new jobs
   * came after that, and draws the message about the stack and the next job on the current card when they changed.
   */
  tick = (): Promise<void> =>
    this.serial(async () => {
      const [jobs, paused] = await Promise.all([this.store.stack(), pausedNow(this.store.sql)]);
      const held = paused.includes('suggestions');
      const s = this.session;
      if (isOpen(s)) {
        const active = Math.max(Date.parse(s.active_at), this.touchedAt);
        if (held) await this.end('paused');
        else if (Date.now() - active > this.settings.current.slack.review_timeout_minutes * 60_000) await this.end('timeout');
        else if (s.status === 'offered' && jobs.length === 0) await this.end('empty');
        else {
          const added = jobs.filter((job) => !s.known.includes(job.id)).map((job) => job.id);
          if (added.length > 0 || active > Date.parse(s.active_at)) {
            Object.assign(s, { known: [...s.known, ...added], active_at: new Date(active).toISOString() });
            await this.save();
          }
        }
      }
      const known = new Set(this.session?.known);
      if (!held && !isOpen(this.session) && !isQuiet(this.settings.current) && jobs.some((job) => !known.has(job.id))) return this.offer(jobs, paused);
      await this.draw(jobs, paused);
    });

  /** Chris starts the review, or starts it again: the best job on the stack comes as a card. Returns why not, when it cannot. */
  start = (): Promise<string | null> =>
    this.serial(async () => {
      if ((await pausedNow(this.store.sql)).includes('suggestions')) return 'New job suggestions are paused. Resume them first.';
      if (this.session?.status === 'reviewing') return null;
      const jobs = await this.store.stack();
      if (jobs.length === 0) return 'Nothing waits for your review right now.';
      const now = new Date().toISOString();
      const known = [...new Set([...(this.session?.known ?? []), ...jobs.map((job) => job.id)])];
      this.session = { status: 'reviewing', ended: null, current: null, advance: this.session?.advance ?? true, known, shown: 0, started_at: now, active_at: now };
      log('review_started', { jobs: jobs.length });
      await this.present(null);
      return null;
    });

  /** Chris wants the next job now, and leaves the one they are on as it is. */
  next = (jobId: string): Promise<void> =>
    this.serial(async () => {
      if (this.isCurrent(jobId)) await this.present(jobId);
    });

  /** Chris has decided on a job. When it is the one being reviewed, the next one follows, if Chris wants that. */
  decided = (jobId: string): Promise<void> =>
    this.serial(async () => {
      if (this.isCurrent(jobId) && this.session!.advance) await this.present(jobId);
    });

  /** Whether the next job follows a decision by itself, as Chris ticked it on the card. */
  setAdvance = (advance: boolean): Promise<void> =>
    this.serial(async () => {
      if (!this.session) return;
      this.session.advance = advance;
      await this.save();
    });

  /** Posts a new message about the stack, and with it a new review that waits for Chris to start it. */
  private async offer(jobs: JobRow[], paused: Pausable[]): Promise<void> {
    const before = this.session;
    const now = new Date().toISOString();
    this.session = { status: 'offered', ended: null, current: null, advance: before?.advance ?? true, known: jobs.map((job) => job.id), shown: 0, started_at: now, active_at: now };
    try {
      await this.draw(jobs, paused, true);
    } catch (error) {
      // Without its message there is no review, so the next minute offers it again.
      this.session = before;
      throw error;
    }
    await this.save();
    log('review_offered', { jobs: jobs.length });
  }

  /** Shows the best job on the stack as a new card and makes it the current one. The card before it no longer shows the stack. */
  private async present(previous: string | null): Promise<void> {
    const s = this.session!;
    const [job] = await this.store.stack();
    if (!job) {
      await this.end('empty');
      return this.refresh();
    }
    Object.assign(s, { current: job.id, shown: s.shown + 1, active_at: new Date().toISOString() });
    await this.save();
    try {
      await this.notifier.ready(job.id);
    } catch (error) {
      Object.assign(s, { current: previous, shown: s.shown - 1 });
      await this.save();
      throw error;
    }
    await this.store.advance(job.id, 'notify_queued', 'awaiting_user', { notified_at: new Date() }, { turn: job.turn });
    // The new card already shows the next job.
    this.peekShown = await this.peekKey(job.id);
    if (previous) await this.redraw(previous);
    await this.refresh();
  }

  private async end(reason: NonNullable<ReviewSession['ended']>): Promise<void> {
    const s = this.session!;
    const current = s.current;
    Object.assign(s, { status: 'ended', ended: reason, current: null });
    await this.save();
    log('review_ended', { reason, shown: s.shown });
    if (current) await this.redraw(current);
  }

  private async refresh(): Promise<void> {
    const [jobs, paused] = await Promise.all([this.store.stack(), pausedNow(this.store.sql)]);
    await this.draw(jobs, paused);
  }

  /** Draws the message about the stack, posted anew when `fresh`, and the card being reviewed when the next job on it changed. */
  private async draw(jobs: JobRow[], paused: Pausable[], fresh = false): Promise<void> {
    const session = this.session;
    if (!session) return;
    const first = jobs.length > 0 ? await this.store.assessment(jobs[0].id) : undefined;
    await this.notifier.stack({ session, jobs, first, paused }, fresh);
    const shown = session.current ? await this.peekKey(session.current) : '';
    if (shown === this.peekShown) return;
    this.peekShown = shown;
    if (session.current) await this.redraw(session.current);
  }

  /** What the card of a job shows of the stack, as a key that changes when that does. */
  private async peekKey(jobId: string): Promise<string> {
    const peek = await this.peek(jobId);
    return peek ? `${jobId}:${peek.next?.id}:${peek.next?.score ?? 0}:${peek.after}` : '';
  }

  /** A card without its part about the stack is only a label, so a failure must not stop the review. */
  private async redraw(jobId: string): Promise<void> {
    await this.notifier.card(jobId).catch((error) => log('card_failed', { job_id: jobId, error: errorText(error) }));
  }
}
