import type { Settings } from '../settings.ts';
import { lowestRate, meetsMinimum } from './score.ts';
import { isArmed, type AutoBoost } from './bidding.ts';
import type { Strategy } from './strategy.ts';

/** The most Connects a boost may cost for this job, never touching the reserve for base applications. */
export function boostCeiling(score: number, interest: number, balance: number | null, baseCost: number, boost: Settings['boost']): number {
  const band = boost.bands.filter((b) => score >= b.min_score).sort((a, b) => b.min_score - a.min_score)[0];
  if (!band || balance === null) return 0;
  const interestMultiplier = boost.interest_multipliers[interest - 1] ?? 1;
  const wanted = boost.budget
    ? Math.min(
        band.cap,
        boost.budget.remaining_connects,
        (boost.budget.remaining_connects / boost.budget.planned_applications) * band.multiplier * interestMultiplier,
      )
    : band.cap * interestMultiplier;
  return Math.max(0, Math.floor(Math.min(wanted, spendableOnBoost(balance - baseCost, boost))));
}

/** What a boost may take from a balance without touching the reserve for new proposals (OR-011). */
export const spendableOnBoost = (balance: number, boost: Settings['boost']): number => balance - boost.reserve_applications * boost.average_base_connects;

interface BoostJob {
  score: number | null;
  interest_level: number;
  boost_max: number | null;
  auto_boost: AutoBoost | null;
  invitation_uid: string | null;
}

/**
 * The most Connects the later boost of a proposal may cost; 0 means no boost. Chris's number for the job wins over the
 * strategy. A job that was never scored gets the lowest band, and Upwork boosts no answer to an invitation.
 */
export function boostMaximum(
  job: BoostJob,
  bidding: Strategy['bidding'] | null,
  balance: number | null,
  baseCost: number,
  settings: Pick<Settings, 'boost'>,
): number {
  if (job.invitation_uid) return 0;
  if (job.boost_max !== null) return job.boost_max;
  if ((bidding?.boost ?? 'never') === 'never') return 0;
  const { boost } = settings;
  const score = job.score ?? Math.min(...boost.bands.map((b) => b.min_score));
  // A strategy that never boosts has no share; asked for all the same, a boost gets all of the limit.
  const share = bidding?.share_of_ceiling || 1;
  return Math.floor(boostCeiling(score, job.interest_level, balance, baseCost, boost) * share);
}

/**
 * The most Connects for a boost of a proposal that is already submitted: what Chris approved with it, or else what the job
 * is worth, whatever was planned when it was sent. Neither touches the reserve.
 */
export function lateBoostLimit(
  job: BoostJob,
  application: { strategy: Pick<Strategy, 'bidding'> | null },
  balance: number | null,
  settings: Pick<Settings, 'boost'>,
): number {
  if (isArmed(job.auto_boost)) return balance === null ? 0 : Math.max(0, Math.min(job.auto_boost.max, spendableOnBoost(balance, settings.boost)));
  const bidding = { boost: 'when_client_active', share_of_ceiling: application.strategy?.bidding.share_of_ceiling ?? 1 } as const;
  return boostMaximum({ ...job, boost_max: null }, bidding, balance, 0, settings);
}

export interface Terms {
  contract_type: 'hourly' | 'fixed';
  /** Hourly rate, or the total for a fixed-price job. */
  amount: number;
  expected_hours: number;
  milestones: { description: string; amount: number }[];
}

export function effectiveRate(t: Terms): number {
  return t.contract_type === 'hourly' ? t.amount : t.expected_hours > 0 ? t.amount / t.expected_hours : 0;
}

/** Problems with proposed terms; an empty list means they respect the policy. */
export function termProblems(t: Terms, policy: Settings['policy'], bounds: { min_rate?: number; max_rate?: number } = {}): string[] {
  const problems: string[] = [];
  const rate = effectiveRate(t);
  // For a fixed price, the hours are a guess, so its rate only has to reach a share of each minimum (DEC-070).
  const share = t.contract_type === 'fixed' ? policy.fixed_price_floor_share : 1;
  const below = share < 1 ? ` (for a fixed price, ${Math.round(share * 100)}% of it)` : '';
  if (!(t.amount > 0)) return ['The amount must be above zero.'];
  if (!(t.expected_hours > 0)) problems.push('Expected hours are missing, so the effective rate cannot be checked.');
  else if (rate < lowestRate(t.contract_type, policy)) problems.push(`The effective rate of $${rate.toFixed(0)}/h is below the rate floor${below}.`);
  if (t.expected_hours > 0 && !meetsMinimum(t.expected_hours, rate, policy)) problems.push('The work is below the minimum engagement.');
  if (bounds.min_rate && rate < bounds.min_rate * share) problems.push(`The effective rate is below this strategy's minimum of $${bounds.min_rate}/h${below}.`);
  if (bounds.max_rate && rate > bounds.max_rate) problems.push(`The effective rate is above this strategy's maximum of $${bounds.max_rate}/h.`);
  if (t.milestones.length > 0) {
    const total = t.milestones.reduce((sum, m) => sum + m.amount, 0);
    if (Math.abs(total - t.amount) > 0.005) problems.push(`Milestones add up to $${total}, not $${t.amount}.`);
    if (t.milestones.some((m) => m.amount < 5 || m.amount > 50_000)) problems.push('Each milestone must be between $5 and $50,000.');
  }
  return problems;
}

export interface RevenueEstimate {
  low: number;
  base: number;
  high: number;
}

export function grossRevenue(t: Terms, hours: RevenueEstimate): RevenueEstimate {
  if (t.contract_type === 'fixed') return { low: t.amount, base: t.amount, high: t.amount };
  return { low: hours.low * t.amount, base: hours.base * t.amount, high: hours.high * t.amount };
}
