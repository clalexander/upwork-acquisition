import type { Settings } from '../settings.ts';
import type { ProposalState } from '../upwork/parse.ts';

/** Statuses as Upwork labels them. Live proposals can still lead to work; only submitted ones can be boosted. */
export const SUBMITTED = 'Submitted';
export const LIVE = [SUBMITTED, 'Invitation accepted'];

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

/** Signs that the client is working through the proposals right now. */
const ACTIVITY: readonly ProposalEventType[] = ['client_reading', 'client_shortlisting', 'client_messaging', 'client_inviting', 'client_interviewing'];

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

/** Upwork closes the auction seven days after the job is posted, or at the first hire. */
const AUCTION_MS = 7 * 86_400_000;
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
}

/** Whether a submitted proposal can still get a boost. */
export interface BoostState {
  /** Why not any more, or null. */
  closed: string | null;
  /** Why the last price Upwork named is out of reach, or null. Another look at the bids could still help. */
  too_dear: string | null;
  ends_at: Date | null;
}

/** Why Upwork takes no boost for this proposal any more, or null when it still does. */
export function boostClosed(p: BoostCase, state: ProposalState, now = Date.now()): string | null {
  if (p.boosted) return 'it already has a boost, and Upwork does not let a bid change';
  if (state.status !== SUBMITTED) return `its status is ${state.status}`;
  if (state.viewed) return 'the client has already opened it';
  if (state.hired) return 'the client has already hired someone';
  if (state.job_open === false) return 'the listing is closed';
  if (p.posted_at && now > auctionEnd(p.posted_at).getTime()) return 'boosting ended seven days after the job was posted';
  if (p.refusal?.needed === null) return 'Upwork does not offer a boost for this job';
  return null;
}

/** Bids rarely fall, so the last price Upwork named counts until Chris looks again. */
export function boostState(p: BoostCase, state: ProposalState | null, limit: number, now = Date.now()): BoostState {
  const needed = p.refusal?.needed ?? 0;
  const slot = `a top slot needed at least ${needed} Connects`;
  return {
    closed: state && boostClosed(p, state, now),
    too_dear: p.balance !== null && needed > p.balance ? `${slot}, and you have ${p.balance}` : needed > limit ? `${slot}, and the limit for this job is ${limit}` : null,
    ends_at: p.posted_at && auctionEnd(p.posted_at),
  };
}

const REFRESH_MS = 61 * 60_000;
const SOONEST_MS = 10 * 60_000;

/**
 * When to look again. A fresh proposal is read just after Upwork's next hourly recalculation,
 * so client activity is seen as early as Upwork shows it.
 */
export function nextLook(submittedAt: Date | null, computedAt: string | null, monitor: Settings['monitor'], now = Date.now()): Date {
  const age = submittedAt ? now - submittedAt.getTime() : Infinity;
  if (age > monitor.fresh_days * 86_400_000) return new Date(now + monitor.older_minutes * 60_000);
  const regular = now + monitor.fresh_minutes * 60_000;
  const refresh = computedAt ? Date.parse(computedAt) + REFRESH_MS : regular;
  return new Date(Math.max(now + SOONEST_MS, Math.min(regular, refresh)));
}
