import type { Settings } from '../settings.ts';
import type { AssessmentRow, DraftRow, JobRow } from '../store.ts';
import { HOUR_MS } from '../time.ts';
import type { CardData } from './job-card.ts';

const SAMPLE_ID = 'sample';
export const isSample = (value: unknown): boolean => value === SAMPLE_ID;

const hoursAgo = (n: number) => new Date(Date.now() - n * HOUR_MS);

/** An invented job that fills every part of the card. None of it comes from Upwork, and nothing can be sent with it. */
export function sampleCard(settings: Settings): CardData & { assessment: AssessmentRow; draft: DraftRow } {
  const job: JobRow = {
    id: SAMPLE_ID,
    url: 'https://www.upwork.com/nx/find-work/',
    title: '[SAMPLE] Senior engineer to rescue a slow order platform',
    published_at: hoursAgo(1.2),
    first_seen_at: hoursAgo(1.1),
    last_seen_at: hoursAgo(0.1),
    contract_type: 'hourly',
    client_id: null,
    applied: false,
    sources: ['market:software'],
    summary: {
      id: SAMPLE_ID, url: '', title: '', description: '', published_at: null, contract_type: 'hourly', budget_min: 90, budget_max: 150, duration: '1 to 3 months',
      engagement: null, experience_level: 'EXPERT', proposals_tier: '5_to_10', proposals_count: 8, applied: false, skills: [], activity: null,
      client: { country: 'Canada', verified: true, rating: 4.9, total_spent: 84_000, total_hires: 12, total_posted_jobs: 15 },
    },
    detail: {
      title: '', url: '', contract_type: 'hourly', budget_min: 90, budget_max: 150, open: true, applied: false, can_apply: true,
      description: 'This is an invented posting.\n\nOur order platform times out whenever a sale starts. We need a senior engineer who finds the cause, fixes it, and leaves us with a system that our two developers can run.\n\nPlease tell us how you would spend the first week.',
      activity: { invites_sent: 3, interviewing: 1, offered: 0, hired: 0 },
      bids: { min: 45, average: 96, max: 160 },
      client: { timezone: 'America/Toronto', feedback_count: 11, hire_rate_percent: 80, jobs_posted: 15, open_jobs: 1, contracts_total: 12, contracts_active: 2 },
      connects_cost: 16, connects_balance: 200, client_id: null, screening_questions: ['Describe a similar system you made faster.'], raw: {},
    },
    detail_at: hoursAgo(0.2),
    stage: 'awaiting_user',
    disposition: 'conditional_apply',
    score: 87,
    closed_reason: null,
    priority: 10,
    interest_level: 3,
    invitation_uid: null,
    invitation_letter: null,
    is_private: false,
    facts: [],
    turn: 0,
    updated_at: new Date(),
    last_error: null,
    fixed_strategy_id: null,
    boost_max: null,
    auto_boost: null,
    attempts: 0,
    retry_at: null,
    slack_channel: null,
    slack_ts: null,
    notified_at: null,
    last_result: null,
    answered: false,
    wants_letter: true,
    submit_failure: null,
    pasted_page: null,
    forgotten_at: null,
  };
  const rating = (value: number, why: string) => ({ rating: value, why });
  const assessment: AssessmentRow = {
    version: 1,
    step: 'assess',
    score: 87,
    disposition: 'conditional_apply',
    reason: null,
    created_at: hoursAgo(1),
    output: {
      summary: {
        outcome: 'Orders go through during sales, and two in-house developers can keep it that way.',
        client: 'An online shop that has hired on Upwork before and pays at the level of this work.',
        problem: 'The database is probably the bottleneck, because the timeouts start with the traffic.',
        why_now: 'The next sale is close (inferred from the wording).',
      },
      facts: {
        categories: [], budget_is_firm: false, effective_hourly_at_budget: 150, expected_hours: 80, exclusivity_required: false, azure_centered_build: false, ai_training_data_work: false,
        unpaid_or_speculative: false, survey_or_recruiting: false, openings_filled: false, mandatory_non_ai_gap: '', client_sets_proposal_length: false, generic_posting: false,
      },
      requirements: [
        { requirement: 'Performance work on a live system', type: 'mandatory', support: 'met', evidence_ids: ['E1'] },
        { requirement: 'Handover to a small team', type: 'mandatory', support: 'met', evidence_ids: ['E2'] },
        { requirement: 'Experience with their shop software', type: 'preferred', support: 'unknown', evidence_ids: [] },
      ],
      ratings: {
        evidence: rating(4.5, 'The same kind of rescue is documented'),
        commercial: rating(4, 'The budget covers the usual rate'),
        credibility: rating(4.5, 'Verified, 11 reviews, 80% hire rate'),
        timing_competition: { ...rating(4.5, '8 proposals, 1 hour after posting. About 9 to expect when yours arrives.'), proposals: 8 },
        value_stability: rating(3.5, 'Two months, with a chance of more'),
        arrangement: rating(4, 'Remote, with one weekly call'),
      },
      delivery: { lead_with: 'chris', why: 'The client wants one senior person to find the cause.' },
      conditions: [
        { question: 'Have you worked with their shop software before?', why: 'The client lists it as a plus', type: 'yes_no', options: [] },
        { question: 'How do you want to start?', why: 'The client asks about the first week', type: 'choose_one', options: ['Paid audit of one week', 'Fix the worst query first', 'Load test first'] },
        { question: 'Which of these can you show the client?', why: 'Proof makes the letter stronger', type: 'choose_many', options: ['A before and after chart', 'A reference', 'A written case study'] },
      ],
      ai_gaps: [{ question: 'Which project should the letter mention as the closest match?', why: 'The client asks for one example', type: 'text', options: [] }],
      reasons_to_apply: ['The same kind of rescue work is documented, with results', 'Posted an hour ago, with only 8 proposals', 'The client has spent $84,000 and hires for most posts'],
      soft_downsides: ['One person is already being interviewed'],
      risks: ['The cause may turn out to be the shop software itself', 'The date of the next sale is not stated'],
    },
  };
  const strategy = {
    id: 'sample_strategy', name: 'Sample strategy', default: true, bidding: { boost: 'when_client_active', share_of_ceiling: 1 },
  } as DraftRow['strategy_snapshot'];
  const draft: DraftRow = {
    job_id: SAMPLE_ID,
    version: 1,
    assessment_version: 1,
    author: 'claude',
    strategy_id: strategy.id,
    strategy_snapshot: strategy,
    strategy_chosen_by: 'claude',
    applicable_strategy_ids: [strategy.id],
    problems: [],
    review: { stands_out: ['The first line names the likely cause'], generic_parts: [], missing: ['What happens after the first week'], verdict: 'send' },
    output: {
      strategy_id: strategy.id,
      fit_rationale: 'A fresh post with a clear problem rewards a specific first step.',
      approach: {
        opening: 'Start from the moment the timeouts begin.',
        price_position: 'Inside the budget, above the average bid.',
        client_question: 'Ask for the slowest page during the last sale.',
      },
      boost_assessment: 'Worth a modest boost once the client starts reading: a good client, and few proposals so far.',
      terms: { contract_type: 'hourly', amount: 130, hours: { low: 60, base: 80, high: 120 }, duration: '1_to_3_months', milestones: [] },
      cover_letter: 'Timeouts that start the minute a sale opens usually mean that one query everybody runs at once, not a server that is too small.\n\nIn the first week I would replay the traffic of your last sale, find that query, and fix it before touching anything else. Then we agree on what is worth changing and what your two developers will own.\n\nWhich page did customers complain about first last time?',
      screening_answers: [{ question: 'Describe a similar system you made faster.', answer: 'This is an invented answer. A real one names the system, what was slow and what changed.' }],
      highlight_evidence_ids: ['E1'],
      claim_audit: [{ claim: 'Similar rescue work', evidence_id: 'E1', level: 'L1' }],
      missing_for_client: ['The date on which you could start'],
      notes_for_chris: 'The next sale may be close, so a quick answer helps.',
    },
  };
  return {
    job, assessment, previous: undefined, draft, application: undefined, state: null, bids: null, preview: undefined, boost: null, balance: 200, strategies: [],
    evidence: [
      { id: 'E1', title: 'Sample highlight: platform rescue', supports: '', portfolio_project_id: '1' },
      { id: 'E2', title: 'Sample highlight: team handover', supports: '', portfolio_project_id: '2' },
    ],
    settings,
  };
}
