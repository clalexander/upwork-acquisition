import { z } from 'zod';
import { PURPOSES } from '../policy/attention.ts';
import { WORDS } from '../policy/draft-checks.ts';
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

const rating = z.object({ rating: z.number().describe('0 to 5'), why: z.string().describe('One sentence with the reason') });

const question = z.object({
  question: z.string().describe('One clear question or request to Chris, at most 150 characters'),
  why: z.string().describe('What it changes, at most 100 characters'),
  type: z.enum(['yes_no', 'choose_one', 'choose_many', 'text']).describe('How Chris answers. Prefer a choice over text when the likely answers are known'),
  options: z.array(z.string()).describe('For choose_one and choose_many: two to eight answers of at most 70 characters. Otherwise empty'),
});
export type Question = z.infer<typeof question>;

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
    mandatory_non_ai_gap: z.string().describe('A mandatory requirement that no learning can meet, such as a citizenship, a clearance, a license or a place; empty if none. Never missing experience'),
    client_sets_proposal_length: z.boolean().describe('True if the client asks for a proposal length or format that overrides the default'),
    generic_posting: z
      .boolean()
      .describe('True if the posting could stand for many projects: it names no specific product, system, problem or deliverable, or reads as a template'),
  }),
  requirements: z.array(
    z.object({
      requirement: z.string(),
      type: z.enum(['mandatory', 'preferred']),
      support: z.enum(['met', 'partial', 'gap', 'unknown']),
      evidence_ids: z.array(z.string()),
    }),
  ),
  // Code adds `timing_competition`, which follows from numbers.
  ratings: z.object({
    evidence: rating,
    commercial: rating,
    credibility: rating,
    value_stability: rating,
    arrangement: rating,
  }),
  delivery: z.object({
    lead_with: z.enum(['chris', 'team']).describe('Who the proposal presents as doing the work'),
    why: z.string().describe('One short sentence about this job and client'),
  }),
  conditions: z.array(question).describe('Facts only Chris can supply, or instructions only Chris can follow'),
  ai_gaps: z.array(question).describe('AI experience the client wants that the evidence does not document'),
  reasons_to_apply: z.array(z.string()).describe('Up to four short, specific reasons why this job fits Chris, the strongest first'),
  soft_downsides: z.array(z.string()).describe('Real drawbacks, each one short sentence'),
  risks: z.array(z.string()).describe('Up to four other risks of the project, the client or a proposal that Chris should know but that are no drawback of the job itself. Do not repeat soft_downsides'),
});
type Judged = z.infer<typeof AssessmentSchema>;
/** What Claude judged, with the rating that code adds. Assessments from before 2026-12-17 lack the number of proposals. */
export type Assessment = Omit<Judged, 'ratings'> & { ratings: Judged['ratings'] & { timing_competition: z.infer<typeof rating> & { proposals?: number | null } } };

export const DURATIONS = ['less_than_1_month', '1_to_3_months', '3_to_6_months', 'more_than_6_months'] as const;

export const DraftSchema = z.object({
  strategy_id: z.string().describe('The ID of one of the applicable strategies'),
  fit_rationale: z.string().describe('One or two sentences: why this strategy fits this job better than the others'),
  approach: z.object({
    opening: z.string().describe('The idea behind the opening line'),
    price_position: z.string().describe('Why this price, relative to the budget, the bids and the value'),
    client_question: z.string().describe('The question or next step that invites a reply'),
  }),
  boost_assessment: z.string().describe('One or two sentences: whether a boost would be worth its Connects on this job once the client is seen going through the proposals, given the competition, the value and the fit. No boost goes out with the proposal. Code sets the amount'),
  terms: z.object({
    contract_type: z.enum(['hourly', 'fixed']),
    amount: z.number().describe('Hourly rate in USD, or the total for fixed price'),
    hours: z.object({ low: z.number(), base: z.number(), high: z.number() }).describe('Realistic total billable hours'),
    duration: z.enum(DURATIONS),
    milestones: z.array(z.object({ description: z.string().describe('At most 200 characters'), amount: z.number() })).describe('Fixed price only, otherwise empty'),
  }),
  cover_letter: z.string().describe(`Never more than ${WORDS.max} words, also when the posting asks for several things, unless the client sets another length`),
  screening_answers: z.array(z.object({ question: z.string(), answer: z.string() })).describe('Only for formal questions you were given'),
  highlight_evidence_ids: z.array(z.string()).describe('Up to four evidence IDs whose Upwork highlight should be attached'),
  claim_audit: z.array(z.object({ claim: z.string(), evidence_id: z.string(), level: z.enum(['L0', 'L1', 'L2', 'L3']) })),
  missing_for_client: z.array(z.string()).describe('What the client asks for that only Chris can supply, so the letter and the answers leave it out without a gap. One short sentence each; empty if nothing'),
  notes_for_chris: z.string().describe('Anything else Chris should check or decide before sending; empty if nothing'),
});
export type Draft = z.infer<typeof DraftSchema>;

/** What belongs into the issue log and not into this proposal. */
const standing_requests = z.array(z.string()).describe("What Chris asked for that should hold for all future proposals, or for the service itself, and not only for this job. One sentence each, with the facts in Chris's words. Leave out what already_noted contains. Empty if nothing");
export const WriteSchema = DraftSchema.extend({ standing_requests });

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
  standing_requests,
});

export const ClientReplySchema = z.object({
  needs_reply: z.boolean().describe('False only when the last message asks for nothing and an answer would add nothing, such as a plain thank you'),
  urgent: z.boolean().describe('True when waiting until Chris looks at Upwork by themselves could cost the job, the client or money'),
  headline: z.string().describe('What the client wants, as a headline of at most 70 characters'),
  about: z.string().describe('A reminder for Chris of at most 140 characters: who the client is and what the job is'),
  analysis: z.string().describe('Two to four sentences for Chris: what the client really asks for, what it means for getting or keeping the work, and what to watch out for'),
  options: z.array(
    z.object({
      label: z.string().describe('What this answer does, at most 28 characters, such as "Offer two times"'),
      when: z.string().describe('One sentence: when Chris should choose this one'),
      message: z.string().describe('The complete message as Chris would write it, ready to send'),
    }),
  ).describe('Two or three answers that differ in substance, the best one first. Empty when needs_reply is false'),
  automatic: z.object({
    can_answer: z.boolean().describe('True only when the question can be answered in full from the evidence register or from what Chris already wrote in this conversation, and nothing in the answer decides anything for Chris'),
    reason: z.string().describe('One sentence for Chris: why this can or cannot be answered without them'),
    answer: z.string().describe("The answer, written as Chris's AI assistant; empty when can_answer is false"),
    evidence_ids: z.array(z.string()).describe('The evidence the answer rests on; empty when it only repeats the conversation'),
    away: z.string().describe("The away message for this client, written as Chris's AI assistant"),
  }).describe('What could go to the client if Chris does not react'),
});
export type ClientReply = z.infer<typeof ClientReplySchema>;

export const AdviceSchema = z.object({
  proposals: z.array(
    z.object({
      proposal_id: z.string(),
      action: z.enum(PURPOSES).describe('`answer_offer` only while `offer_open` is true. Messages from clients are followed elsewhere, so never say that one waits or may wait for an answer'),
      headline: z.string().describe('What happened, as a headline of at most 70 characters, with the number that matters'),
      about: z.string().describe('A reminder of what this job is, at most 140 characters: who the client is and what they want done. Chris has many proposals out and does not remember titles'),
      reason: z.string().describe('One or two sentences for Chris: what it means, and why to do what you suggest'),
      worth_telling: z.boolean().describe('For "wait" only: true if Chris would want to know about the change anyway'),
    }),
  ),
});
