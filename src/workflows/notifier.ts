import type { Purpose, Urgency } from '../policy/attention.ts';
import type { ApplicationRow } from '../store.ts';
import type { StackView } from './review.ts';

/** One piece of news about a submitted proposal. */
export interface ProposalNews {
  application: ApplicationRow;
  purpose: Purpose;
  /** What happened, with the number that matters. */
  headline: string;
  /** A reminder of what the job is. */
  about: string;
  reason: string;
  /** Connects that Chris named for a boost; null decides from the live bids. */
  connects?: number | null;
}

/** How the workflows reach Chris. They know nothing about Slack. */
export interface Notifier {
  /** Posts the job card, or updates it when it exists. */
  card(jobId: string): Promise<void>;
  /** The analysis of a job is done: posts its card, or updates it and says in its thread what is different now. */
  ready(jobId: string): Promise<void>;
  /** Posts the card again as a new message, and leaves a pointer in place of the old one. Returns the names of its buttons. */
  repost(jobId: string): Promise<string[]>;
  /** Writes into the job's thread. `mention` is for what Chris waits for, because Slack is silent about replies in threads. */
  note(jobId: string, text: string, options?: { mention?: boolean }): Promise<void>;
  say(text: string, thread?: string | null): Promise<void>;
  /** A problem. While it lasts, its message is updated in place and never sent again. */
  alert(key: string, text: string, about?: { urgency?: Urgency; job_id?: string }): Promise<void>;
  /** The problem behind an alert is over. */
  resolve(key: string): Promise<void>;
  /** News about one proposal. There is one current message for each, so the same news never comes twice. */
  news(news: ProposalNews): Promise<void>;
  /** Shows a client's message as it stands now: posts it when it has begun to wait for Chris, otherwise updates it. `told` goes into its thread. */
  clientMessage(id: number, about?: { told?: string }): Promise<void>;
  /** Takes something off the list of what waits for Chris, because they say that nothing is left to do. Returns what came of it. */
  clear(task: string): Promise<string>;
  /** The answer to a review that Chris asked for: all proposals in one message. */
  review(items: ProposalNews[]): Promise<void>;
  /** The message about the stack of suggested jobs: a new one when `fresh`, otherwise the current one, when it changed (FR-051). */
  stack(view: StackView, fresh: boolean): Promise<void>;
}
