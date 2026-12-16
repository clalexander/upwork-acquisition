import type { Settings } from '../src/settings.ts';

/** Made-up numbers: the real ones live in the private settings. */
export const settings = {
  policy: {
    rate_floor: 50,
    skip_hourly_below: 30,
    skip_fixed_up_to: 200,
    public_rate: 100,
    minimum_hours: 10,
    minimum_hours_at_public_rate: 4,
    weights: { evidence: 25, commercial: 25, credibility: 15, timing_competition: 15, value_stability: 10, arrangement: 10 },
    competition: { half_at_proposals: 100, half_at_hours: 50, steepness: 1.5, reply_minutes: 30, growth: { half_after_minutes: 20, steepness: 1.5, typical_proposals: 40, typical_weight: 0.1 } },
    minimum_rating: 3,
    apply_threshold: 70,
    full_assessment_from: { score: 45, rating: 2 },
    boost_threshold: 80,
    review_threshold: 80,
    max_age_hours: 36,
  },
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
    usd_per_connect: 0.15,
  },
} as unknown as Settings;
