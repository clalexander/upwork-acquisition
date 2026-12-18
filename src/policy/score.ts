import type { Settings } from '../settings.ts';
import type { JobSummary } from '../upwork/parse.ts';

export const FACTORS = ['evidence', 'commercial', 'credibility', 'timing_competition', 'value_stability', 'arrangement'] as const;
export type Factor = (typeof FACTORS)[number];
/** How Chris reads them. `evidence` says how well Chris would do the work; proof only raises it (DEC-068). */
export const FACTOR_NAMES: Record<Factor, string> = {
  evidence: 'experience fit', commercial: 'pay', credibility: 'client', timing_competition: 'timing and competition', value_stability: 'value and stability', arrangement: 'arrangement',
};
const MINIMUM_FACTORS = ['evidence', 'commercial', 'credibility', 'arrangement'] as const satisfies readonly Factor[];

/** `invitation_only`: Chris put the job aside until its client invites them. */
export type Disposition = 'apply' | 'optional_apply' | 'conditional_apply' | 'skip' | 'already_applied' | 'closed' | 'expired' | 'invitation_only';

export interface PrefilterInput {
  applied: boolean | null;
  has_application: boolean;
  excluded: string | null;
  published_at: string | null;
  invited: boolean;
  pay: Pay;
  /** What the client has spent on Upwork, as the search says; null when it does not say. */
  client_spent: number | null;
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
  if (!job.invited && age > policy.max_age_hours * 3_600_000) return { disposition: 'expired', reason: 'older than the recency window' };
  if (job.invited) return null;
  const low = underpaid(job.pay, policy);
  if (low) return { disposition: 'skip', reason: low };
  // Only a fixed price says what the job is worth before anything is spent on it.
  const unserious = job.pay.contract_type === 'fixed' ? unseriousClient(job.client_spent, job.pay.budget_max ?? 0, policy) : null;
  if (unserious) return { disposition: 'skip', reason: unserious };
  return null;
}

const usd = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;

/**
 * Chris's rule for clients with little history: one who has spent less than a set amount on Upwork and asks for a job
 * worth many times that is not serious (DEC-075). Null when the rule does not apply, or the spending or the worth is unknown.
 */
export function unseriousClient(spent: number | null, worth: number, policy: Settings['policy']): string | null {
  const { low_below, job_multiple } = policy.client_spend;
  if (spent === null || spent >= low_below || worth <= 0 || worth <= job_multiple * spent) return null;
  const times = spent > 0 ? `, ${Math.floor(worth / spent)} times the ${usd(spent)} they have spent on Upwork` : ', and they have spent nothing on Upwork';
  return `client not serious: the job is worth about ${usd(worth)}${times}`;
}

/** What Upwork says about a job's pay and its client, as code reads it. */
export interface Listing {
  /** The fixed price, or the top hourly rate. */
  budget_max: number | null;
  client_spent: number | null;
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

/** The ratings that code goes by: Claude's, except that a fixed price that pays at least the lowest rate is never rated below the minimum for its pay (DEC-070). */
export function countedRatings(a: Pick<AssessmentInput, 'facts' | 'ratings'>, policy: Settings['policy']): Record<Factor, number> {
  if (!payFromGuess(a.facts, policy) || a.ratings.commercial >= policy.minimum_rating) return a.ratings;
  return { ...a.ratings, commercial: policy.minimum_rating };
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
 * It takes the ratings that code goes by (`countedRatings`).
 */
export function worthFullAssessment(ratings: Record<Factor, number>, policy: Settings['policy']): boolean {
  const { score, ratings: least } = policy.full_assessment_from;
  return totalScore(ratings, policy) >= score && MINIMUM_FACTORS.every((f) => ratings[f] >= least[f]);
}

/**
 * Whether a job that the first pass gave up on is assessed in full all the same, to see whether good ones get lost.
 * It goes by the job ID, so that the answer is the same each time. Such a job has both kinds of assessment.
 */
export function isSampled(jobId: string, ratings: Record<Factor, number>, policy: Settings['policy']): boolean {
  const { one_in, score } = policy.full_assessment_from.sample;
  return totalScore(ratings, policy) >= score && BigInt(jobId) % BigInt(one_in) === 0n;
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

export interface ScoredVerdict extends Verdict {
  score: number;
}

/** Applies gates, factor minimums and thresholds in order; the first match wins (DISP-005 to DISP-010). */
export function decide(a: AssessmentInput, policy: Settings['policy']): ScoredVerdict {
  const ratings = countedRatings(a, policy);
  const score = totalScore(ratings, policy);
  const gate = failedGate(a.facts, policy) ?? unseriousClient(a.listing.client_spent, jobWorth(a.facts, a.listing, policy), policy);
  if (gate) return { disposition: 'skip', reason: gate, score };
  const weak = MINIMUM_FACTORS.find((f) => ratings[f] < policy.minimum_rating);
  if (weak) return { disposition: 'skip', reason: `${FACTOR_NAMES[weak]} rated below the minimum`, score };
  if (score < policy.apply_threshold) return { disposition: 'skip', reason: 'score below the threshold', score };
  if (a.conditions.length + a.ai_gaps.length > 0) return { disposition: 'conditional_apply', reason: null, score };
  if (a.soft_downsides.length > 0) return { disposition: 'optional_apply', reason: null, score };
  return { disposition: 'apply', reason: null, score };
}
