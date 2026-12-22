import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Sql } from './db.ts';
import { AUTOMATIC_MODES } from './policy/client-replies.ts';
import { readYaml } from './private-file.ts';

const dayNight = z.object({ day: z.number().positive(), night: z.number().positive() });
const step = z.object({ model: z.string(), effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']) });

export const SettingsSchema = z.object({
  timezone: z.string(),
  policy: z.object({
    rate_floor: z.number().positive(),
    /**
     * The hours behind a fixed price are a guess, so its effective rate counts against a job only below this share of the
     * rate floor (DEC-070). The commercial rubric of the private policy names the same share.
     */
    fixed_price_floor_share: z.number().positive().max(1),
    /**
     * Code's part of the client rating (DEC-077). A job worth more than `spend_multiple` times the client's spending raised
     * to `history_exponent` holds the rating at 1, or at 0 when they spent nothing, unless the client is new with verified payment, at most
     * `new_max_jobs` jobs posted and outside `lower_rate_countries`. Such a country holds the rating at 3 unless the budget
     * pays the floor, and with payment not verified it skips the job.
     */
    client: z.object({
      spend_multiple: z.number().positive(),
      /** Above 1, a client who has spent more may ask for a larger multiple of it. */
      history_exponent: z.number().positive(),
      new_max_jobs: z.number().int().min(0),
      /** As Upwork names them, in full or by three-letter code; letter case and accents do not matter. */
      lower_rate_countries: z.array(z.string()),
    }),
    /**
     * What a thin posting costs the score, in points (DEC-078). A description shorter than `short_below_words` costs up
     * to `short_points`, and a job worth less than `small_below` dollars up to `small_points`, the more the further below;
     * a posting that Claude finds generic costs `generic_points`.
     */
    posting: z.object({
      short_below_words: z.number().int().positive(),
      short_points: z.number().min(0),
      generic_points: z.number().min(0),
      small_below: z.number().positive(),
      small_points: z.number().min(0),
    }),
    /** Jobs that advertise less are skipped before anything is spent on them. */
    skip_hourly_below: z.number().min(0),
    skip_fixed_up_to: z.number().min(0),
    public_rate: z.number().positive(),
    minimum_hours: z.number().positive(),
    minimum_hours_at_public_rate: z.number().positive(),
    weights: z.object({
      evidence: z.number(),
      commercial: z.number(),
      credibility: z.number(),
      timing_competition: z.number(),
      value_stability: z.number(),
      arrangement: z.number(),
    }),
    /** The inverted logistic curve that rates competition and timing (`src/policy/competition.ts`). */
    competition: z.object({
      /** So many expected proposals alone, or so much age alone, halve the rating. */
      half_at_proposals: z.number().positive(),
      half_at_hours: z.number().positive(),
      steepness: z.number().positive(),
      /** How long Chris usually needs from the message to a submitted proposal. */
      reply_minutes: z.number().min(0),
      /** How the number of proposals of an ordinary job grows, measured on the collected jobs. */
      growth: z.object({
        half_after_minutes: z.number().positive(),
        steepness: z.number().positive(),
        typical_proposals: z.number().positive(),
        /** How much the typical number counts against what was seen, as a share of the final number. */
        typical_weight: z.number().positive(),
      }),
    }),
    minimum_rating: z.number().min(0).max(5),
    apply_threshold: z.number(),
    /** What the cheap first pass must find before the full assessment is worth its cost. */
    full_assessment_from: z.object({
      score: z.number(),
      ratings: z.object({ evidence: z.number(), commercial: z.number(), arrangement: z.number() }),
      /** One of so many jobs that just miss this, down to `score`, is assessed all the same, to see whether good ones get lost. */
      sample: z.object({ one_in: z.number().int().positive(), score: z.number() }),
    }),
    boost_threshold: z.number(),
    review_threshold: z.number(),
    max_age_hours: z.number().positive(),
  }),
  boost: z.object({
    bands: z.array(z.object({ min_score: z.number(), multiplier: z.number(), cap: z.number() })).min(1),
    interest_multipliers: z.array(z.number()).length(5),
    budget: z.object({ remaining_connects: z.number(), planned_applications: z.number().positive() }).nullable(),
    reserve_applications: z.number().min(0),
    average_base_connects: z.number().positive(),
    /** A boost is only possible while the client was seen opening or answering proposals this recently. */
    client_active_within_hours: z.number().positive(),
    usd_per_connect: z.number().positive(),
  }),
  upwork: z.object({
    max_calls_per_minute: z.number().int().positive(),
    background_calls_per_minute: z.number().int().positive(),
    detail_calls_per_minute: z.number().int().positive(),
    /**
     * Where background work stops for the day, so that Upwork's own daily limits are never reached. Job pages count over the
     * last 24 hours, as Upwork counts them, and background work opens none for a day after a refusal (DEC-072).
     */
    background_calls_per_day: z.object({ search: z.number().int().positive(), read: z.number().int().positive(), job_page: z.number().int().positive() }),
    /**
     * Looks at proposals keep to the pace of the day, so that the reads of a day last until Upwork's reset: each hour adds
     * its part of the share, and a night hour counts this much of an hour by day (DEC-081).
     */
    night_pace: z.number().positive().max(1).default(0.33),
  }),
  /** Saturday and Sunday. Jobs that Chris asked for or is invited to are not affected. */
  weekend: z.object({
    /** New jobs are looked for so many times less often. */
    slower: z.number().min(1),
    /** So many points more are needed for a full assessment and for a suggestion. */
    extra_points: z.number().min(0),
  }),
  schedule: z.object({
    day_start_hour: z.number().int().min(0).max(23),
    night_start_hour: z.number().int().min(0).max(23),
    feed_minutes: dayNight,
    market_minutes: dayNight,
    search_minutes: dayNight,
    account_minutes: dayNight,
    proposals_minutes: dayNight,
    messages_minutes: dayNight,
  }),
  /** How often submitted proposals are looked at. Upwork refreshes its client-activity numbers every half hour. */
  monitor: z.object({
    fresh_days: z.number().positive(),
    fresh_minutes: z.number().positive(),
    older_minutes: z.number().positive(),
    max_age_days: z.number().positive(),
    /** With many live proposals, each one is looked at less often, so that all looks together stay below this. */
    looks_per_day: z.number().positive(),
  }),
  /** Messages of clients on Upwork. */
  messages: z.object({
    /** Chris first gets this long to answer on Upwork, before an urgent message is brought to Slack. */
    unanswered_minutes: z.number().min(0),
    /** An older message is left alone, for example after the service was off for days. */
    max_age_hours: z.number().positive(),
    /** What goes to the client when Chris does not react in Slack either: nothing, an away message, or an answer where one is safe. */
    automatic_reply: z.enum(AUTOMATIC_MODES),
    automatic_after_minutes: z.number().positive(),
  }),
  /** Searches of the whole marketplace, newest first. `params` go to Upwork as they are. A quiet category can be read less often than every turn. */
  market_searches: z.array(z.object({ name: z.string().min(1), every_minutes: z.number().positive().optional(), params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])) })),
  /** One title per turn, in rotation. */
  search_titles: z.array(z.string().min(1)).min(1),
  slack: z.object({
    quiet_start_hour: z.number().int().min(0).max(23),
    quiet_end_hour: z.number().int().min(0).max(23),
    /** When the summary of what waits for Chris is sent. The last one of a day is left out when there is nothing to say. */
    summary_hours: z.array(z.number().int().min(0).max(23)).min(1).max(3).default([8, 18]),
    /** A review of the suggested jobs ends after so long without a reaction from Chris; new jobs then start a new one (FR-051). */
    review_timeout_minutes: z.number().positive().default(30),
  }),
  claude: z.object({
    /** For a calendar month. How much of it one day may use is worked out from what is left. */
    monthly_budget_usd: z.number().positive(),
    /** A date such as 2026-12-15 on which work may use all that is left of the month. */
    no_daily_limit_on: z.iso.date().optional(),
    steps: z.object({ triage: step, quick_assess: step, assess: step, draft: step, review: step, revise: step, advise: step, reply: step, command: step }),
  }),
});

export type Settings = z.infer<typeof SettingsSchema>;

/** Settings from the private repository. Each change becomes a version, so a result can be traced to the numbers behind it. */
export class SettingsStore {
  current!: Settings;
  version = 0;
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  /** Reads the file and returns whether it changed. A file with a mistake throws and leaves the current settings in use. */
  async load(privateDir: string): Promise<boolean> {
    const values = readYaml(join(privateDir, 'config/settings.yaml'), SettingsSchema);
    const [last] = await this.sql`select id, values from settings_version order by id desc limit 1`;
    const changed = !last || !isDeepStrictEqual(last.values, values);
    if (changed) {
      const [row] = await this.sql`
        insert into settings_version (values, changed_by, note)
        values (${this.sql.json(values as never)}, 'file', 'Read from config/settings.yaml') returning id`;
      this.version = row.id;
    } else this.version = last.id;
    this.current = values;
    return changed;
  }
}

export interface LocalTime {
  hour: number;
  date: string;
  /** Such as `Sat`. */
  weekday: string;
}

/** Wall-clock hour and date in the configured timezone. */
export function localTime(timezone: string, at = new Date()): LocalTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return { hour: Number(parts.hour), date: `${parts.year}-${parts.month}-${parts.day}`, weekday: parts.weekday.slice(0, 3) };
}

/** True when `hour` falls in the window [start, end), which may cross midnight. */
export function inWindow(hour: number, start: number, end: number): boolean {
  return start <= end ? hour >= start && hour < end : hour >= start || hour < end;
}

export function isDay(s: Settings, at = new Date()): boolean {
  return inWindow(localTime(s.timezone, at).hour, s.schedule.day_start_hour, s.schedule.night_start_hour);
}

export function isWeekend(s: Settings, at = new Date()): boolean {
  return ['Sat', 'Sun'].includes(localTime(s.timezone, at).weekday);
}

/** The policy for jobs that nobody asked for. Its bar is higher on a weekend, when Chris answers later. */
export function policyAt(s: Settings, at = new Date()): Settings['policy'] {
  if (!isWeekend(s, at)) return s.policy;
  const { policy, weekend: { extra_points: extra } } = s;
  const from = policy.full_assessment_from;
  return {
    ...policy,
    apply_threshold: policy.apply_threshold + extra,
    full_assessment_from: { ...from, score: from.score + extra, sample: { ...from.sample, score: from.sample.score + extra } },
  };
}

/** The regular reads of Upwork that look for new jobs. */
const JOB_SEARCHES = ['market', 'feed', 'search'] as const;
type ReadMinutes = keyof { [K in keyof Settings['schedule'] as K extends `${infer S}_minutes` ? S : never]: true };

/** How many minutes lie between two reads of a source at a time. */
export function minutesBetween(s: Settings, source: ReadMinutes, at = new Date(), time: 'day' | 'night' = isDay(s, at) ? 'day' : 'night'): number {
  const slower = isWeekend(s, at) && (JOB_SEARCHES as readonly string[]).includes(source) ? s.weekend.slower : 1;
  return s.schedule[`${source}_minutes`][time] * slower;
}

export function isQuiet(s: Settings, at = new Date()): boolean {
  return inWindow(localTime(s.timezone, at).hour, s.slack.quiet_start_hour, s.slack.quiet_end_hour);
}
