import type { ApplicationRow } from '../store.ts';
import type { ProposalState } from '../upwork/parse.ts';

/** One proposal in a message to Chris, with a boost button when a boost makes sense. */
export interface ProposalNotice {
  application: ApplicationRow;
  /** The last look at it, when there was one. */
  state: ProposalState | null;
  text: string;
  /** Connects for the button: a fixed number, or null to decide from live bids. Absent means no button. */
  boost?: number | null;
}

/** How the workflows reach Chris. They know nothing about Slack. */
export interface Notifier {
  /** Posts the job card, or updates it when it exists. */
  card(jobId: string): Promise<void>;
  /** Writes into the job's thread. */
  note(jobId: string, text: string): Promise<void>;
  say(text: string, thread?: string | null): Promise<void>;
  /** A warning that is not repeated for a while. */
  alert(key: string, text: string): Promise<void>;
  proposals(title: string, notices: ProposalNotice[]): Promise<void>;
}
