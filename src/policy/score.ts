import type { Settings } from '../settings.ts';

export const FACTORS = ['evidence', 'commercial', 'credibility', 'timing_competition', 'value_stability', 'arrangement'] as const;
export type Factor = (typeof FACTORS)[number];
const MINIMUM_FACTORS: readonly Factor[] = ['evidence', 'commercial', 'credibility', 'arrangement'];

export type Disposition = 'apply' | 'optional_apply' | 'conditional_apply' | 'skip' | 'already_applied' | 'closed' | 'expired';

export interface PrefilterInput {
  applied: boolean | null;
  has_application: boolean;
  excluded: string | null;
  published_at: string | null;
  invited: boolean;
}

export interface Verdict {
  disposition: Disposition;
  reason: string | null;
}

/** Rules that need no judgment; null means the job goes on to triage (DISP-001 to DISP-003). */
export function prefilter(job: PrefilterInput, policy: Settings['policy'], now = Date.now()): Verdict | null {
  if (job.applied || job.has_application) return { disposition: 'already_applied', reason: 'already applied' };
  if (job.excluded) return { disposition: 'skip', reason: `excluded: ${job.excluded}` };
  const age = job.published_at ? now - Date.parse(job.published_at) : 0;
  if (!job.invited && age > policy.max_age_hours * 3_600_000) return { disposition: 'expired', reason: 'older than the recency window' };
  return null;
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
  if (f.budget_is_firm && rate > 0 && rate < policy.rate_floor) return 'firm budget below the rate floor';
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
  ratings: Record<Factor, number>;
  /** Only whether there are any matters here. */
  conditions: readonly unknown[];
  ai_gaps: readonly unknown[];
  soft_downsides: readonly unknown[];
}

export interface ScoredVerdict extends Verdict {
  score: number;
}

/** Applies gates, factor minimums and thresholds in order; the first match wins (DISP-005 to DISP-010). */
export function decide(a: AssessmentInput, policy: Settings['policy']): ScoredVerdict {
  const score = totalScore(a.ratings, policy);
  const gate = failedGate(a.facts, policy);
  if (gate) return { disposition: 'skip', reason: gate, score };
  const weak = MINIMUM_FACTORS.find((f) => a.ratings[f] < policy.minimum_rating);
  if (weak) return { disposition: 'skip', reason: `${weak} rated below the minimum`, score };
  if (score < policy.apply_threshold) return { disposition: 'skip', reason: 'score below the threshold', score };
  if (a.conditions.length + a.ai_gaps.length > 0) return { disposition: 'conditional_apply', reason: null, score };
  if (a.soft_downsides.length > 0) return { disposition: 'optional_apply', reason: null, score };
  return { disposition: 'apply', reason: null, score };
}
