import type { Settings } from '../src/settings.ts';
import { sampleCard } from '../src/slack/sample.ts';
import type { JobRow, Move, Stage } from '../src/store.ts';

/** Made-up numbers: the real ones live in the private settings. */
export const settings = {
  policy: {
    rate_floor: 50,
    fixed_price_floor_share: 0.4,
    posting: { short_below_words: 80, short_points: 12, generic_points: 6, small_below: 2000, small_points: 6 },
    client: { spend_multiple: 10, history_exponent: 1.1, new_max_jobs: 3, lower_rate_countries: ['Freedonia', 'FRD', 'Ruritania'] },
    skip_hourly_below: 30,
    skip_fixed_up_to: 200,
    public_rate: 100,
    minimum_hours: 10,
    minimum_hours_at_public_rate: 4,
    weights: { evidence: 25, commercial: 25, credibility: 15, timing_competition: 15, value_stability: 10, arrangement: 10 },
    competition: { half_at_proposals: 100, half_at_hours: 50, steepness: 1.5, reply_minutes: 30, growth: { half_after_minutes: 20, steepness: 1.5, typical_proposals: 40, typical_weight: 0.1 } },
    minimum_rating: 3,
    apply_threshold: 70,
    full_assessment_from: { score: 45, ratings: { evidence: 2, commercial: 2, arrangement: 2 }, sample: { one_in: 10, score: 40 } },
    boost_threshold: 80,
    review_threshold: 80,
    max_age_hours: 36,
  },
  weekend: { slower: 4, apply_threshold: 75, full_assessment_from: { score: 50, sample_score: 44 } },
  timezone: 'America/New_York',
  schedule: { day_start_hour: 7, night_start_hour: 20, market_minutes: { day: 5, night: 30 }, proposals_minutes: { day: 60, night: 120 } },
  boost: {
    bands: [
      { min_score: 80, multiplier: 1, cap: 20 },
      { min_score: 85, multiplier: 1.5, cap: 40 },
      { min_score: 90, multiplier: 2, cap: 80 },
    ],
    interest_multipliers: [0.5, 0.75, 1, 1.5, 2],
    budget: null,
    reserve_applications: 10,
    average_base_connects: 10,
    client_active_within_hours: 24,
    bidding: { cushion_share: 0.1, cushion_min: 3, place_share: 0.1 },
    usd_per_connect: 0.15,
  },
} as unknown as Settings;

/** One job with the rules of the real store about stages and turns. `moves` are the stages it went to. */
export function jobStore(known: Partial<JobRow> = {}) {
  const job: JobRow = { ...sampleCard(settings).job, id: '1', facts: [], ...known };
  const moves: Stage[] = [];
  const messages: { author: string; text: string }[] = [];
  const store = {
    /** A database without stored values, so nothing is paused. */
    sql: async () => [],
    job: async () => ({ ...job }),
    waiting: async (stage: Stage) => (job.stage === stage ? [{ ...job }] : []),
    advance: async (_: string, from: Stage | Stage[], to: Stage, patch: Partial<JobRow> = {}, { turn, told = [], said }: Move = {}) => {
      if (![from].flat().includes(job.stage) || (turn !== undefined && turn !== job.turn)) return false;
      Object.assign(job, patch, { stage: to, facts: [...job.facts, ...told] });
      moves.push(to);
      if (said) messages.push(said);
      return true;
    },
    isCurrent: async ({ stage, turn }: JobRow) => job.stage === stage && job.turn === turn,
    conversation: async () => [...messages],
    patch: async (_: string, patch: Partial<JobRow>) => void Object.assign(job, patch),
    recordAction: async () => {},
    cancelPreviews: async () => {},
    isSubmitting: async () => false,
    allowAgain: async () => {},
    exclude: async () => {},
    needsLetter: async () => job.wants_letter,
    chrisDecides: async () => false,
  };
  return { job, moves, messages, store };
}
