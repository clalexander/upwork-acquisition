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

/** Upwork closes the auction after seven days or the first hire. */
const AUCTION_MS = 7 * 86_400_000;

/** Why a boost cannot be added any more, or null when it still can. */
export function boostClosed(p: { boosted: boolean; posted_at: Date | null }, state: ProposalState, now = Date.now()): string | null {
  if (p.boosted) return 'it already has a boost, and Upwork does not let a bid change';
  if (state.status !== SUBMITTED) return `its status is ${state.status}`;
  if (state.viewed) return 'the client has already opened it';
  if (state.hired) return 'the client has already hired someone';
  if (state.job_open === false) return 'the listing is closed';
  if (p.posted_at && now - p.posted_at.getTime() > AUCTION_MS) return 'boosting ends seven days after the job is posted';
  return null;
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
