import type { Settings } from '../settings.ts';
import type { ApplicationRow } from '../store.ts';
import { DAY_MS, HOUR_MS } from '../time.ts';
import type { ProposalState } from '../upwork/parse.ts';
import type { Purpose } from './attention.ts';

/** Statuses as Upwork labels them. Live proposals can still lead to work; only submitted ones can be boosted. */
export const SUBMITTED = 'Submitted';
export const LIVE = [SUBMITTED, 'Invitation accepted'];

/** By Upwork's name for the status, because its label for one was never seen. */
export const hasOffer = ({ payload }: Pick<ApplicationRow, 'payload'>): boolean => payload.status?.status === 'Offered';

/**
 * How a task about a proposal has ended by itself, or null while it can still wait for Chris. It rests on what Upwork
 * shows, so nothing stays on the list that Chris cannot act on (DEC-087). A boost has its own rules, in `boostState`.
 */
export function taskEnded(purpose: Purpose, application: Pick<ApplicationRow, 'status' | 'payload'>): { result: string; outcome: string } | null {
  const outcome = 'Nothing left to do';
  if (hasOffer(application)) return null;
  if (purpose === 'answer_offer') return { outcome, result: 'No offer is open here. When this client writes, that comes as its own message, and it closes when you have answered.' };
  const task = purpose === 'prepare_for_call' || purpose === 'consider_withdrawing';
  return task && !LIVE.includes(application.status) ? { outcome, result: `Upwork shows this proposal as "${application.status}" now.` } : null;
}

export const PROPOSAL_EVENTS = [
  'client_reading', 'client_shortlisting', 'client_messaging', 'client_inviting', 'client_interviewing', 'client_offering',
  'client_hired', 'proposal_viewed', 'job_closed', 'status_changed', 'review_requested',
] as const;
export type ProposalEventType = (typeof PROPOSAL_EVENTS)[number];

export interface ProposalEvent {
  type: ProposalEventType;
  detail: string;
}

const COUNTS = [
  ['proposals_opened', 'client_reading', 'proposals opened'],
  ['shortlisted', 'client_shortlisting', 'shortlisted'],
  ['messaged', 'client_messaging', 'messaged'],
  ['invites_sent', 'client_inviting', 'invitations sent'],
  ['interviewing', 'client_interviewing', 'interviewing'],
  ['offered', 'client_offering', 'offers made'],
  ['hired', 'client_hired', 'hired'],
] as const;

/**
 * Signs that the client is working through the proposals. The others are not enough to spend Connects on: Upwork's own
 * assistant also shortlists, often ten at a time while nothing was opened, and invitations and interviews mostly concern
 * people whom the client looked for elsewhere.
 */
const ACTIVITY: readonly ProposalEventType[] = ['client_reading', 'client_messaging'];

/** What changed between two looks. The first look is only a baseline, because nobody knows when those things happened. */
export function detectEvents(before: ProposalState | null, after: ProposalState): ProposalEvent[] {
  if (!before) return [];
  const events: ProposalEvent[] = [];
  for (const [key, type, label] of COUNTS) {
    const [a, b] = [before[key], after[key]];
    if (a !== null && b !== null && b > a) events.push({ type, detail: `${label}: ${a} to ${b}` });
  }
  if (before.viewed === false && after.viewed) events.push({ type: 'proposal_viewed', detail: 'the client opened this proposal' });
  if (before.job_open && after.job_open === false) events.push({ type: 'job_closed', detail: 'the listing is closed' });
  if (before.status !== after.status) events.push({ type: 'status_changed', detail: `${before.status} to ${after.status}` });
  return events;
}

export const clientIsActive = (events: { type: ProposalEventType }[]): boolean => events.some((e) => ACTIVITY.includes(e.type));

/**
 * The client did something after this moment, as far as the looks at a proposal show (newest first); null when nothing was
 * seen. It is the look before the change, so that a long gap between two looks never passes for fresh activity.
 */
export function activeSince(looks: { state: ProposalState; observed_at: Date }[]): Date | null {
  const at = looks.findIndex((look, i) => i + 1 < looks.length && clientIsActive(detectEvents(looks[i + 1].state, look.state)));
  return at < 0 ? null : looks[at + 1].observed_at;
}

/** Upwork closes the auction seven days after the job is posted, or at the first hire. */
const AUCTION_MS = 7 * DAY_MS;
export const auctionEnd = (postedAt: Date): Date => new Date(postedAt.getTime() + AUCTION_MS);

/** Why Upwork refused a boost. The bids are the only place where the price of a top slot shows. */
export interface BoostRefusal {
  at: string;
  /** The smallest bid that takes a top slot, when Upwork named one. */
  needed: number | null;
  /** The most that Chris's balance allowed at that time. */
  affordable: number | null;
  message: string;
}

/** Reads Upwork's answer to a bid that takes no slot, or to a job without boosts. Null when the refusal is about something else. */
export function boostRefusal(message: string, now = Date.now()): BoostRefusal | null {
  const needed = /needs? at least (\d+)/i.exec(message)?.[1];
  const affordable = /can bid (\d+)/i.exec(message)?.[1];
  if (!needed && !/boost\w* is (not available|unavailable)/i.test(message)) return null;
  return { at: new Date(now).toISOString(), needed: needed ? Number(needed) : null, affordable: affordable ? Number(affordable) : null, message: message.slice(0, 600) };
}

export interface BoostCase {
  boosted: boolean;
  posted_at: Date | null;
  refusal: BoostRefusal | null;
  balance: number | null;
  /** The last time the client was seen working through the proposals, as `activeSince` tells it. */
  active_since: Date | null;
}

/** Whether a submitted proposal can still get a boost. */
export interface BoostState {
  /** Why not any more, or null. */
  closed: string | null;
  /** Why it is not the time for one, or null. Changes when the client opens or answers proposals. */
  waiting: string | null;
  /** Why the last price Upwork named is out of reach, or null. Another look at the bids could still help. */
  too_dear: string | null;
  ends_at: Date | null;
}

/** Why Upwork takes no boost for this proposal any more, or null when it still does. */
export function boostClosed(p: BoostCase, state: ProposalState, now = Date.now()): string | null {
  if (p.boosted) return 'it already has a boost, and Upwork does not let a bid change';
  if (state.status !== SUBMITTED) return `its status is ${state.status}`;
  if (state.viewed) return 'the client has already opened yours, so a better place in the list adds little';
  if (state.hired) return 'the client has already hired someone';
  if (state.job_open === false) return 'the listing is closed';
  if (p.posted_at && now > auctionEnd(p.posted_at).getTime()) return 'boosting ended seven days after the job was posted';
  if (p.refusal?.needed === null) return 'Upwork does not offer a boost for this job';
  return null;
}

/**
 * Chris's rule: no boost without client activity. Upwork charges the top four at the end of the auction even when the
 * client never opens anything, so a boost for a silent job pays for a place that nobody looks at.
 */
export function boostWaits(p: Pick<BoostCase, 'active_since'>, activeHours: number, now = Date.now()): string | null {
  if (!p.active_since) return 'I have not seen this client open or answer a proposal since you applied';
  return now - p.active_since.getTime() > activeHours * HOUR_MS ? `the client has not opened or answered a proposal in the last ${activeHours} hours` : null;
}

/** Bids rarely fall, so the last price Upwork named counts until Chris looks again. */
export function boostState(p: BoostCase, state: ProposalState | null, limit: number, activeHours: number, now = Date.now()): BoostState {
  const needed = p.refusal?.needed ?? 0;
  const slot = `a top slot needed at least ${needed} Connects`;
  return {
    closed: state && boostClosed(p, state, now),
    waiting: boostWaits(p, activeHours, now),
    too_dear: p.balance !== null && needed > p.balance ? `${slot}, and you have ${p.balance}` : needed > limit ? `${slot}, and the limit for this job is ${limit}` : null,
    ends_at: p.posted_at && auctionEnd(p.posted_at),
  };
}

/**
 * When to look again. `fresh` is how many proposals share the looks of a day. Upwork recalculates its numbers every half
 * hour and shows them about half an hour later, so waiting for a recalculation gains nothing: until revision 36 it halved
 * the hour between looks (DEC-081).
 */
export function nextLook(submittedAt: Date | null, monitor: Settings['monitor'], fresh: number, now = Date.now()): Date {
  const age = submittedAt ? now - submittedAt.getTime() : Infinity;
  if (age > monitor.fresh_days * DAY_MS) return new Date(now + monitor.older_minutes * 60_000);
  return new Date(now + Math.max(monitor.fresh_minutes, (fresh * 1440) / monitor.looks_per_day) * 60_000);
}
