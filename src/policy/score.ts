import type { Assessment } from '../claude/schemas.ts';
import { policyOn, weekPart, type Settings } from '../settings.ts';
import type { JobRow } from '../store.ts';
import type { JobSummary } from '../upwork/parse.ts';
import { usd, wordCount } from '../text.ts';
import { HOUR_MS } from '../time.ts';
import { isRequested } from './attention.ts';
import { clientCap, clientGate, type Client } from './client.ts';

export const FACTORS = ['evidence', 'commercial', 'credibility', 'timing_competition', 'value_stability', 'arrangement'] as const;
export type Factor = (typeof FACTORS)[number];
/** How Chris reads them. `evidence` says how well Chris would do the work; proof only raises it (DEC-068). */
export const FACTOR_NAMES: Record<Factor, string> = {
  evidence: 'experience fit', commercial: 'pay', credibility: 'client', timing_competition: 'timing and competition', value_stability: 'value and stability', arrangement: 'arrangement',
};
/** The client has no minimum: a weak client pulls the score down, often far, and skips a job only by `clientGate` (DEC-077). */
const MINIMUM_FACTORS = ['evidence', 'commercial', 'arrangement'] as const satisfies readonly Factor[];

/** `invitation_only`: Chris put the job aside until its client invites them. */
export type Disposition = 'apply' | 'optional_apply' | 'conditional_apply' | 'skip' | 'already_applied' | 'closed' | 'expired' | 'invitation_only';

export interface PrefilterInput {
  applied: boolean | null;
  has_application: boolean;
  excluded: string | null;
  published_at: string | null;
  invited: boolean;
  pay: Pay;
  client: Client;
}

export type Pay = Pick<JobSummary, 'contract_type' | 'budget_max'>;

export interface Verdict {
  disposition: Disposition;
  reason: string | null;
}

/** Why the advertised pay rules a job out, or null. An unknown budget never does (DISP-012). */
export function underpaid({ contract_type, budget_max }: Pay, policy: Settings['policy']): string | null {
  if (!budget_max) return null;
  if (contract_type === 'hourly' && budget_max < policy.skip_hourly_below) return `pays at most $${budget_max} an hour`;
  if (contract_type === 'fixed' && budget_max <= policy.skip_fixed_up_to) return `pays $${budget_max} in total`;
  return null;
}

/** Rules that need no judgment; null means the job goes on to triage (DISP-001 to DISP-003, DISP-012). */
export function prefilter(job: PrefilterInput, policy: Settings['policy'], now = Date.now()): Verdict | null {
  if (job.applied || job.has_application) return { disposition: 'already_applied', reason: 'already applied' };
  if (job.excluded) return { disposition: 'skip', reason: `excluded: ${job.excluded}` };
  const age = job.published_at ? now - Date.parse(job.published_at) : 0;
  if (!job.invited && age > policy.max_age_hours * HOUR_MS) return { disposition: 'expired', reason: 'older than the recency window' };
  // Always, invitations included (Chris, DEC-077).
  const client = clientGate(job.client, policy);
  if (client) return { disposition: 'skip', reason: client };
  const low = job.invited ? null : underpaid(job.pay, policy);
  if (low) return { disposition: 'skip', reason: low };
  return null;
}

/** What Upwork says about a job's pay and its client, as code reads it. */
export interface Listing {
  /** The fixed price, or the top hourly rate. */
  budget_max: number | null;
  client: Client;
  /** The length of the job's description; null when unknown. */
  description_words: number | null;
}

/** Roughly what a job is worth: its fixed price, or the expected hours at the client's top rate, or else at the floor. 0 when unknown. */
export function jobWorth(f: Pick<GateFacts, 'contract_type' | 'expected_hours' | 'effective_hourly_at_budget'>, listing: Listing, policy: Settings['policy']): number {
  if (f.contract_type === 'fixed') return listing.budget_max || f.expected_hours * f.effective_hourly_at_budget;
  return f.expected_hours * (f.effective_hourly_at_budget > 0 ? f.effective_hourly_at_budget : policy.rate_floor);
}

export interface GateFacts {
  contract_type: 'hourly' | 'fixed';
  budget_is_firm: boolean;
  /** Best hourly rate the client's stated budget supports; 0 when unknown. */
  effective_hourly_at_budget: number;
  expected_hours: number;
  exclusivity_required: boolean;
  azure_centered_build: boolean;
  ai_training_data_work: boolean;
  unpaid_or_speculative: boolean;
  survey_or_recruiting: boolean;
  openings_filled: boolean;
  mandatory_non_ai_gap: string;
  /** Assessments from before 2026-12-18 lack it. */
  generic_posting?: boolean | undefined;
}

/**
 * The lowest effective rate that does not count against a job. The hours behind a fixed price are a guess that is often
 * far off, so a fixed price only fails below a share of the floor (DEC-070).
 */
export function lowestRate(contract_type: 'hourly' | 'fixed' | null, policy: Settings['policy']): number {
  return contract_type === 'fixed' ? policy.rate_floor * policy.fixed_price_floor_share : policy.rate_floor;
}

/** Whether a low pay rating comes only from guessed hours, so that it does not count: a fixed price that pays at least the lowest rate. */
export function payFromGuess(f: Pick<GateFacts, 'contract_type' | 'effective_hourly_at_budget'>, policy: Settings['policy']): boolean {
  return f.contract_type === 'fixed' && (f.effective_hourly_at_budget <= 0 || f.effective_hourly_at_budget >= lowestRate('fixed', policy));
}

export interface Override {
  rating: number;
  why: string;
}

/**
 * Where code overrides Claude's rating, with the rating it counts and why: a fixed price that pays at least the lowest
 * rate is never rated below the minimum for its pay (DEC-070), and the client is held down by `clientCap` (DEC-077).
 */
export function overrides(a: Pick<AssessmentInput, 'facts' | 'ratings' | 'listing'>, policy: Settings['policy']): Partial<Record<Factor, Override>> {
  const result: Partial<Record<Factor, Override>> = {};
  if (payFromGuess(a.facts, policy) && a.ratings.commercial < policy.minimum_rating) {
    result.commercial = { rating: policy.minimum_rating, why: 'Fixed price, so the guessed hours do not count against it.' };
  }
  const paysFloor = a.facts.effective_hourly_at_budget >= lowestRate(a.facts.contract_type, policy);
  const cap = clientCap(a.listing.client, jobWorth(a.facts, a.listing, policy), paysFloor, policy);
  if (cap && a.ratings.credibility > cap.rating) result.credibility = cap;
  return result;
}

/** The ratings that code goes by: Claude's, with the `overrides`. */
export function countedRatings(a: Pick<AssessmentInput, 'facts' | 'ratings' | 'listing'>, policy: Settings['policy']): Record<Factor, number> {
  const counted = { ...a.ratings };
  for (const [factor, { rating }] of Object.entries(overrides(a, policy)) as [Factor, Override][]) counted[factor] = rating;
  return counted;
}

export interface PostingCost {
  points: number;
  why: string[];
}

/**
 * What a thin posting costs the score, in points (DEC-078): a short description and a small job each cost up to their
 * points, the more the further below their bound, and a generic posting costs its points.
 */
export function postingCost(a: Pick<AssessmentInput, 'facts' | 'listing'>, policy: Settings['policy']): PostingCost {
  const p = policy.posting;
  const parts: [number, string][] = [];
  const words = a.listing.description_words;
  if (words !== null && words < p.short_below_words) parts.push([p.short_points * (1 - words / p.short_below_words), `short posting (${words} words)`]);
  if (a.facts.generic_posting === true) parts.push([p.generic_points, 'generic posting']);
  const worth = jobWorth(a.facts, a.listing, policy);
  if (worth > 0 && worth < p.small_below) parts.push([p.small_points * (1 - worth / p.small_below), `small job (about ${usd(Math.round(worth))})`]);
  return { points: Math.round(parts.reduce((sum, [points]) => sum + points, 0) * 10) / 10, why: parts.map(([, why]) => why) };
}

/**
 * The score that code goes by: the weighted total of the counted ratings, less what the posting costs, rounded down to a
 * whole number. Decisions, order and messages all use this one number, so what Chris reads is what counted (DEC-085).
 */
export function scoreOf(a: Pick<AssessmentInput, 'facts' | 'listing' | 'ratings'>, policy: Settings['policy']): number {
  const points = totalScore(countedRatings(a, policy), policy) - postingCost(a, policy).points;
  // Both have one decimal, but their difference can be a hair below it, such as 84.99999999999999 for 85.
  return Math.max(0, Math.floor(Math.round(points * 10) / 10));
}

/** The first failed hard gate, or null (DISP-005). */
export function failedGate(f: GateFacts, policy: Settings['policy']): string | null {
  if (f.exclusivity_required) return 'exclusive engagement required';
  if (f.azure_centered_build) return 'Azure-centered build';
  if (f.ai_training_data_work) return 'AI training-data work';
  if (f.unpaid_or_speculative) return 'unpaid or speculative work';
  if (f.survey_or_recruiting) return 'survey or research recruiting';
  if (f.openings_filled) return 'openings already filled';
  if (f.mandatory_non_ai_gap) return `mandatory requirement not met: ${f.mandatory_non_ai_gap}`;
  const rate = f.effective_hourly_at_budget;
  if (f.budget_is_firm && rate > 0 && rate < lowestRate(f.contract_type, policy)) return 'firm budget below the rate floor';
  if (f.expected_hours > 0 && !meetsMinimum(f.expected_hours, rate, policy)) return 'below the minimum engagement';
  return null;
}

export function meetsMinimum(hours: number, rate: number, policy: Settings['policy']): boolean {
  return hours >= policy.minimum_hours || (hours >= policy.minimum_hours_at_public_rate && rate >= policy.public_rate);
}

export function totalScore(ratings: Record<Factor, number>, policy: Settings['policy']): number {
  const total = FACTORS.reduce((sum, f) => sum + (policy.weights[f] * Math.min(5, Math.max(0, ratings[f]))) / 5, 0);
  return Math.round(total * 10) / 10;
}

export interface AssessmentInput {
  facts: GateFacts;
  listing: Listing;
  ratings: Record<Factor, number>;
  /** Only whether there are any matters here. */
  conditions: readonly unknown[];
  ai_gaps: readonly unknown[];
  soft_downsides: readonly unknown[];
}

/**
 * Whether a first, cheap pass leaves enough hope to pay for the full assessment. Its bounds are lower than those of
 * `decide`, and it ignores the hard gates, because the cheap model is less exact: the full assessment confirms those.
 * It goes by the ratings and the score that code goes by.
 */
export function worthFullAssessment(a: Pick<AssessmentInput, 'facts' | 'listing' | 'ratings'>, policy: Settings['policy']): boolean {
  const { score, ratings: least } = policy.full_assessment_from;
  const ratings = countedRatings(a, policy);
  return scoreOf(a, policy) >= score && MINIMUM_FACTORS.every((f) => ratings[f] >= least[f]);
}

/**
 * Whether a job that the first pass gave up on is assessed in full all the same, to see whether good ones get lost.
 * It goes by the job ID, so that the answer is the same each time. Such a job has both kinds of assessment.
 */
export function isSampled(jobId: string, a: Pick<AssessmentInput, 'facts' | 'listing' | 'ratings'>, policy: Settings['policy']): boolean {
  const { one_in, score } = policy.full_assessment_from.sample;
  return scoreOf(a, policy) >= score && BigInt(jobId) % BigInt(one_in) === 0n;
}

interface Rated {
  rating: number;
  why: string;
}
type Ratings = Record<Factor, Rated>;

/** What a new assessment judges differently, with its reasons. */
export function changedRatings(before: Ratings, after: Ratings): { factor: Factor; before: number; after: number; why: string }[] {
  return FACTORS.filter((f) => before[f].rating !== after[f].rating).map((factor) => ({ factor, before: before[factor].rating, after: after[factor].rating, why: after[factor].why }));
}

/** What speaks most against a job. */
export function weakRatings(ratings: Ratings): (Rated & { factor: Factor })[] {
  return FACTORS.filter((f) => ratings[f].rating <= 3).map((factor) => ({ factor, ...ratings[factor] }));
}

/** What code scores: Claude's assessment, with the kind of contract and Upwork's numbers about pay and client. */
export const scoreInput = (job: JobRow, output: Assessment): AssessmentInput => ({
  ...output,
  facts: { ...output.facts, contract_type: job.contract_type ?? 'hourly' },
  listing: {
    budget_max: job.detail?.budget_max ?? job.summary.budget_max,
    client: job.summary.client,
    description_words: wordCount(job.detail?.description || job.summary.description) || null,
  },
  ratings: Object.fromEntries(Object.entries(output.ratings).map(([factor, { rating }]) => [factor, rating])) as Record<Factor, number>,
});

/**
 * The bounds a job meets: those of the part of the week in which it is assessed. A job that Chris has a card for, asked
 * for or is invited to is not held back by the weekend: it meets the bounds of a weekday, or those of the weekend where
 * they are lower and the job was assessed or suggested then (DEC-063, DEC-083).
 */
export function jobPolicy(s: Settings, job: Pick<JobRow, 'priority' | 'invitation_uid' | 'notified_at'>, assessed = new Date()): Settings['policy'] {
  if (!isRequested(job) && !job.invitation_uid && !job.notified_at) return policyOn(s, weekPart(s, assessed));
  const ofWeekend = [assessed, job.notified_at].some((at) => at && weekPart(s, at) === 'weekend');
  const [weekday, weekend] = [policyOn(s, 'weekday'), policyOn(s, 'weekend')];
  return ofWeekend && weekend.apply_threshold < weekday.apply_threshold ? weekend : weekday;
}

export interface ScoredVerdict extends Verdict {
  score: number;
}

/** Applies gates, factor minimums and thresholds in order; the first match wins (DISP-005 to DISP-010). */
export function decide(a: AssessmentInput, policy: Settings['policy']): ScoredVerdict {
  const ratings = countedRatings(a, policy);
  const score = scoreOf(a, policy);
  const gate = failedGate(a.facts, policy) ?? clientGate(a.listing.client, policy);
  if (gate) return { disposition: 'skip', reason: gate, score };
  const weak = MINIMUM_FACTORS.find((f) => ratings[f] < policy.minimum_rating);
  if (weak) return { disposition: 'skip', reason: `${FACTOR_NAMES[weak]} rated below the minimum`, score };
  if (score < policy.apply_threshold) return { disposition: 'skip', reason: 'score below the threshold', score };
  if (a.conditions.length + a.ai_gaps.length > 0) return { disposition: 'conditional_apply', reason: null, score };
  if (a.soft_downsides.length > 0) return { disposition: 'optional_apply', reason: null, score };
  return { disposition: 'apply', reason: null, score };
}
