import type { Settings } from '../settings.ts';
import { meetsMinimum } from './score.ts';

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
  const spendable = balance - baseCost - boost.reserve_applications * boost.average_base_connects;
  return Math.max(0, Math.floor(Math.min(wanted, spendable)));
}

export interface LiveBoost {
  available: boolean;
  recommendation?: string;
  recommended_connects?: number;
  max_boost_connects?: number;
}

/** The lowest live bid that takes a top slot, when it fits under the ceiling; otherwise 0 (organic). */
export function recommendedBoost(ceiling: number, live: LiveBoost | null): number {
  if (!live?.available || live.recommendation === 'skip' || !live.recommended_connects) return 0;
  const fits = live.recommended_connects <= Math.min(ceiling, live.max_boost_connects ?? ceiling);
  return fits ? live.recommended_connects : 0;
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
  if (!(t.amount > 0)) return ['The amount must be above zero.'];
  if (!(t.expected_hours > 0)) problems.push('Expected hours are missing, so the effective rate cannot be checked.');
  else if (rate < policy.rate_floor) problems.push(`The effective rate of $${rate.toFixed(0)}/h is below the rate floor.`);
  if (t.expected_hours > 0 && !meetsMinimum(t.expected_hours, rate, policy)) problems.push('The work is below the minimum engagement.');
  if (bounds.min_rate && rate < bounds.min_rate) problems.push(`The effective rate is below this strategy's minimum of $${bounds.min_rate}/h.`);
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
