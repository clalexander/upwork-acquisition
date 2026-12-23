import type { Settings } from '../settings.ts';
import type { JobRow } from '../store.ts';
import { HOUR_MS } from '../time.ts';
import { TIER_FLOORS, type JobSummary } from '../upwork/parse.ts';

type Rules = Settings['policy']['competition'];
type Seen = Pick<JobRow, 'published_at' | 'last_seen_at' | 'invitation_uid'> & { summary: Pick<JobSummary, 'proposals_count' | 'proposals_tier'> };

export interface CompetitionRating {
  rating: number;
  why: string;
  /** How many proposals there were, as far as Upwork said. */
  proposals: number | null;
}


/** The share of its final number of proposals that an ordinary job has after this time. */
function share(hours: number, { half_after_minutes, steepness }: Rules['growth']): number {
  return hours <= 0 ? 0 : 1 / (1 + (half_after_minutes / 60 / hours) ** steepness);
}

/** The number of proposals that Upwork gave, or the middle of the range it gave instead. */
export function proposalsSeen({ proposals_count: count, proposals_tier: tier }: Seen['summary']): number | null {
  if (count !== null || tier === null) return count;
  const floor = TIER_FLOORS[tier];
  const next = Object.values(TIER_FLOORS).find((f) => f > floor) ?? 2 * floor;
  return (floor + next) / 2;
}

const ageHours = ({ published_at }: Seen, at: number): number | null => (published_at ? Math.max(0, at - published_at.getTime()) / HOUR_MS : null);

/**
 * How many proposals a job will have by the time Chris's could arrive. A count from the first minutes says little, so it is
 * weighed against what jobs usually get: "0 proposals" after two minutes is no sign of a quiet job.
 */
export function proposalsOnArrival(job: Seen, rules: Rules, now = Date.now()): number {
  const { growth } = rules;
  const seen = proposalsSeen(job.summary);
  const age = ageHours(job, now);
  if (age === null) return seen ?? growth.typical_proposals;
  const counted = seen === null ? 0 : share(ageHours(job, job.last_seen_at.getTime())!, growth);
  const final = ((seen ?? 0) + growth.typical_weight * growth.typical_proposals) / (counted + growth.typical_weight);
  return Math.round((seen ?? 0) + final * Math.max(0, share(age + rules.reply_minutes / 60, growth) - counted));
}

const plural = (n: number, unit: string): string => `${Math.round(n)} ${unit}${Math.round(n) === 1 ? '' : 's'}`;
const duration = (hours: number): string => (hours < 1 ? plural(hours * 60, 'minute') : hours < 36 ? plural(hours, 'hour') : plural(hours / 24, 'day'));

/**
 * Rates competition and timing in one number from 0 to 5: an inverted logistic curve over the proposals to expect and the
 * age of the job. It falls slowly at first, fastest around the half points of the settings, and never jumps.
 */
export function rateCompetition(job: Seen, rules: Rules, now = Date.now()): CompetitionRating {
  const proposals = job.summary.proposals_count ?? (job.summary.proposals_tier ? TIER_FLOORS[job.summary.proposals_tier] : null);
  if (job.invitation_uid) return { rating: 5, why: 'The client invited you, so the other proposals matter little.', proposals };
  const expected = proposalsOnArrival(job, rules, now);
  const age = ageHours(job, now);
  const load = expected / rules.half_at_proposals + ((age ?? 0) + rules.reply_minutes / 60) / rules.half_at_hours;
  const seen = proposals === null ? 'Upwork gave no number of proposals' : `${job.summary.proposals_count === null ? 'At least ' : ''}${plural(proposals, 'proposal')}`;
  return {
    rating: Math.round(50 / (1 + load ** rules.steepness)) / 10,
    why: `${seen}${age === null ? '' : `, ${duration(age)} after posting`}. About ${expected} to expect when yours arrives.`,
    proposals,
  };
}

/**
 * The rating that counts for a job whose card Chris has: never lower than the one behind the card. Other proposals keep
 * coming while Chris reads and answers, which is known beforehand and no reason to take a suggestion back.
 */
export function heldRating(now: CompetitionRating, suggested: number | null): CompetitionRating {
  if (suggested === null || suggested <= now.rating) return now;
  return { ...now, rating: suggested, why: `${now.why} Rated as when I suggested it, because more proposals since then are no reason to drop it.` };
}
