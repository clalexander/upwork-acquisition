import { z } from 'zod';
import { CATEGORIES } from '../policy/strategy.ts';

export const TriageSchema = z.object({
  jobs: z.array(
    z.object({
      job_id: z.string(),
      verdict: z.enum(['reject', 'plausible', 'strong']),
      reason_code: z.enum([
        'good_fit', 'possible_fit', 'skill_mismatch', 'too_small', 'rate_too_low', 'exclusive', 'azure_build',
        'ai_training_data', 'unpaid_or_survey', 'filled', 'other',
      ]),
      reason: z.string().describe('One short sentence'),
    }),
  ),
});

const rating = z.object({ rating: z.number().describe('0 to 5'), why: z.string().describe('One sentence of evidence') });

export const AssessmentSchema = z.object({
  summary: z.object({
    client: z.string().describe('Who the client is and how reliable they look, in one or two sentences'),
    outcome: z.string().describe('What the client actually wants to achieve'),
    problem: z.string().describe('The underlying business or technical problem'),
    why_now: z.string().describe('Why they are hiring now, marked as inference when it is one'),
  }),
  facts: z.object({
    categories: z.array(z.enum(CATEGORIES)),
    budget_is_firm: z.boolean().describe('True only if the client says the budget cannot change'),
    effective_hourly_at_budget: z.number().describe('Best hourly rate the stated budget supports for your realistic hours; 0 if no budget is stated'),
    expected_hours: z.number().describe('Realistic total billable hours for the work; 0 if it cannot be estimated'),
    exclusivity_required: z.boolean(),
    azure_centered_build: z.boolean(),
    ai_training_data_work: z.boolean(),
    unpaid_or_speculative: z.boolean(),
    survey_or_recruiting: z.boolean(),
    openings_filled: z.boolean(),
    mandatory_non_ai_gap: z.string().describe('A mandatory, non-AI requirement Chris clearly cannot meet; empty if none'),
    client_sets_proposal_length: z.boolean().describe('True if the client asks for a proposal length or format that overrides the default'),
  }),
  requirements: z.array(
    z.object({
      requirement: z.string(),
      type: z.enum(['mandatory', 'preferred']),
      support: z.enum(['met', 'partial', 'gap', 'unknown']),
      evidence_ids: z.array(z.string()),
    }),
  ),
  ratings: z.object({
    evidence: rating,
    commercial: rating,
    credibility: rating,
    timing_competition: rating,
    value_stability: rating,
    arrangement: rating,
  }),
  conditions: z.array(z.string()).describe('Facts only Chris can supply, or instructions only Chris can follow, each as one clear request'),
  ai_gaps: z.array(z.string()).describe('AI experience the client wants that the evidence does not document, each as a question for Chris'),
  soft_downsides: z.array(z.string()),
});
export type Assessment = z.infer<typeof AssessmentSchema>;

export const DURATIONS = ['less_than_1_month', '1_to_3_months', '3_to_6_months', 'more_than_6_months'] as const;

export const DraftSchema = z.object({
  strategy_id: z.string().describe('The ID of one of the applicable strategies'),
  fit_rationale: z.string().describe('One or two sentences: why this strategy fits this job better than the others'),
  approach: z.object({
    opening: z.string().describe('The idea behind the opening line'),
    price_position: z.string().describe('Why this price, relative to the budget, the bids and the value'),
    client_question: z.string().describe('The question or next step that invites a reply'),
  }),
  terms: z.object({
    contract_type: z.enum(['hourly', 'fixed']),
    amount: z.number().describe('Hourly rate in USD, or the total for fixed price'),
    hours: z.object({ low: z.number(), base: z.number(), high: z.number() }).describe('Realistic total billable hours'),
    duration: z.enum(DURATIONS),
    milestones: z.array(z.object({ description: z.string().describe('At most 200 characters'), amount: z.number() })).describe('Fixed price only, otherwise empty'),
  }),
  cover_letter: z.string(),
  screening_answers: z.array(z.object({ question: z.string(), answer: z.string() })).describe('Only for formal questions you were given'),
  highlight_evidence_ids: z.array(z.string()).describe('Up to four evidence IDs whose Upwork highlight should be attached'),
  claim_audit: z.array(z.object({ claim: z.string(), evidence_id: z.string(), level: z.enum(['L0', 'L1', 'L2', 'L3']) })),
  notes_for_chris: z.string().describe('Anything Chris should check or decide before sending; empty if nothing'),
});
export type Draft = z.infer<typeof DraftSchema>;

export const ReviewSchema = z.object({
  stands_out: z.array(z.string()),
  generic_parts: z.array(z.string()),
  missing: z.array(z.string()),
  verdict: z.enum(['send', 'revise']),
});
export type Review = z.infer<typeof ReviewSchema>;

export const ReviseSchema = z.object({
  type: z.enum(['answer', 'revision']),
  message: z.string().describe('The answer to Chris, or a one or two sentence summary of what changed'),
  draft: DraftSchema.nullable().describe('The complete revised draft when type is revision, otherwise null'),
});

export const AdviceSchema = z.object({
  proposals: z.array(
    z.object({
      proposal_id: z.string(),
      action: z.enum(['wait', 'boost', 'prepare_for_call', 'answer_client', 'consider_withdrawing', 'stop_following']),
      reason: z.string().describe('One or two sentences for Chris: what happened, what it means, and what to do'),
      worth_telling: z.boolean().describe('For "wait" only: true if Chris would want to know about the change anyway'),
    }),
  ),
});
