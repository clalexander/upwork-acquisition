import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { getValue, log, setValue, type Sql } from './db.ts';
import { AUTOMATIC_MODES } from './policy/client-replies.ts';
import { readYaml } from './private-file.ts';
import { HOUR_MS } from './time.ts';

const dayNight = z.strictObject({ day: z.number().positive(), night: z.number().positive() });
const step = z.strictObject({ model: z.string(), effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']) });

/** Strict at every level, so that a misspelled setting is reported instead of ignored. */
export const SettingsSchema = z.strictObject({
  timezone: z.string(),
  policy: z.strictObject({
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
    client: z.strictObject({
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
    posting: z.strictObject({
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
    weights: z.strictObject({
      evidence: z.number(),
      commercial: z.number(),
      credibility: z.number(),
      timing_competition: z.number(),
      value_stability: z.number(),
      arrangement: z.number(),
    }),
    /** The inverted logistic curve that rates competition and timing (`src/policy/competition.ts`). */
    competition: z.strictObject({
      /** So many expected proposals alone, or so much age alone, halve the rating. */
      half_at_proposals: z.number().positive(),
      half_at_hours: z.number().positive(),
      steepness: z.number().positive(),
      /** How long Chris usually needs from the message to a submitted proposal. */
      reply_minutes: z.number().min(0),
      /** How the number of proposals of an ordinary job grows, measured on the collected jobs. */
      growth: z.strictObject({
        half_after_minutes: z.number().positive(),
        steepness: z.number().positive(),
        typical_proposals: z.number().positive(),
        /** How much the typical number counts against what was seen, as a share of the final number. */
        typical_weight: z.number().positive(),
      }),
    }),
    minimum_rating: z.number().min(0).max(5),
    /** What a job needs to be suggested, from Monday to Friday. The weekend has its own (`weekend.apply_threshold`). Chris may change both in Slack (DEC-084). */
    apply_threshold: z.number(),
    /** A temporary threshold from Slack ends after so many days, unless Chris names others (FR-052). */
    apply_threshold_revert_days: z.number().int().min(1).max(30).default(3),
    /** What the cheap first pass must find before the full assessment is worth its cost. */
    full_assessment_from: z.strictObject({
      score: z.number(),
      ratings: z.strictObject({ evidence: z.number(), commercial: z.number(), arrangement: z.number() }),
      /** One of so many jobs that just miss this, down to `score`, is assessed all the same, to see whether good ones get lost. */
      sample: z.strictObject({ one_in: z.number().int().positive(), score: z.number() }),
    }),
    boost_threshold: z.number(),
    review_threshold: z.number(),
    max_age_hours: z.number().positive(),
  }),
  boost: z.strictObject({
    bands: z.array(z.strictObject({ min_score: z.number(), multiplier: z.number(), cap: z.number() })).min(1),
    interest_multipliers: z.array(z.number()).length(5),
    budget: z.strictObject({ remaining_connects: z.number(), planned_applications: z.number().positive() }).nullable(),
    reserve_applications: z.number().min(0),
    average_base_connects: z.number().positive(),
    /** A boost is only possible while the client was seen opening or answering proposals this recently. */
    client_active_within_hours: z.number().positive(),
    /** How a bid is chosen from the live bids (`src/policy/bidding.ts`). */
    bidding: z.strictObject({
      /** A bid goes over the one it beats by this share, and by at least so many Connects. */
      cushion_share: z.number().min(0),
      cushion_min: z.number().int().min(1),
      /** Each place higher may add this share of the most that a boost may cost. */
      place_share: z.number().min(0),
    }).default({ cushion_share: 0.1, cushion_min: 3, place_share: 0.1 }),
    usd_per_connect: z.number().positive(),
  }),
  upwork: z.strictObject({
    max_calls_per_minute: z.number().int().positive(),
    background_calls_per_minute: z.number().int().positive(),
    detail_calls_per_minute: z.number().int().positive(),
    /**
     * Where background work stops for the day, so that Upwork's own daily limits are never reached. Job pages count over the
     * last 24 hours, as Upwork counts them, and background work opens none for a day after a refusal (DEC-072).
     */
    background_calls_per_day: z.strictObject({ search: z.number().int().positive(), read: z.number().int().positive(), job_page: z.number().int().positive() }),
    /**
     * Looks at proposals keep to the pace of the day, so that the reads of a day last until Upwork's reset: each hour adds
     * its part of the share, and a night hour counts this much of an hour by day (DEC-081).
     */
    night_pace: z.number().positive().max(1).default(0.33),
  }),
  /** Saturday and Sunday, with bounds of their own that no change for weekdays moves (DEC-083). Who they do not hold back: `jobPolicy`. */
  weekend: z.strictObject({
    /** New jobs are looked for so many times less often. */
    slower: z.number().min(1),
    /** In place of `policy.apply_threshold`. */
    apply_threshold: z.number(),
    /** In place of the two scores of `policy.full_assessment_from`. Its bounds for single ratings hold on every day. */
    full_assessment_from: z.strictObject({ score: z.number(), sample_score: z.number() }),
  }),
  schedule: z.strictObject({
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
  monitor: z.strictObject({
    fresh_days: z.number().positive(),
    fresh_minutes: z.number().positive(),
    older_minutes: z.number().positive(),
    max_age_days: z.number().positive(),
    /** With many live proposals, each one is looked at less often, so that all looks together stay below this. */
    looks_per_day: z.number().positive(),
  }),
  /** Messages of clients on Upwork. */
  messages: z.strictObject({
    /** Chris first gets this long to answer on Upwork, before an urgent message is brought to Slack. */
    unanswered_minutes: z.number().min(0),
    /** An older message is left alone, for example after the service was off for days. */
    max_age_hours: z.number().positive(),
    /** What goes to the client when Chris does not react in Slack either: nothing, an away message, or an answer where one is safe. */
    automatic_reply: z.enum(AUTOMATIC_MODES),
    automatic_after_minutes: z.number().positive(),
  }),
  /** Searches of the whole marketplace, newest first. `params` go to Upwork as they are. A quiet category can be read less often than every turn. */
  market_searches: z.array(z.strictObject({ name: z.string().min(1), every_minutes: z.number().positive().optional(), params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])) })),
  /** One title per turn, in rotation. */
  search_titles: z.array(z.string().min(1)).min(1),
  slack: z.strictObject({
    quiet_start_hour: z.number().int().min(0).max(23),
    quiet_end_hour: z.number().int().min(0).max(23),
    /** When the summary of what waits for Chris is sent. The last one of a day is left out when there is nothing to say. */
    summary_hours: z.array(z.number().int().min(0).max(23)).min(1).max(3).default([8, 18]),
    /** A review of the suggested jobs ends after so long without a reaction from Chris; new jobs then start a new one (FR-051). */
    review_timeout_minutes: z.number().positive().default(30),
  }),
  claude: z.strictObject({
    /** For a calendar month. How much of it one day may use is worked out from what is left. */
    monthly_budget_usd: z.number().positive(),
    /** A date such as 2026-12-15 on which work may use all that is left of the month. */
    no_daily_limit_on: z.iso.date().optional(),
    steps: z.strictObject({ triage: step, quick_assess: step, assess: step, draft: step, review: step, revise: step, advise: step, reply: step, command: step }),
  }),
});

export type Settings = z.infer<typeof SettingsSchema>;

/** The two parts of the week, each with a standard match threshold of its own (DEC-083). */
export const WEEK_PARTS = ['weekday', 'weekend'] as const;
export type WeekPart = (typeof WEEK_PARTS)[number];

/** The match thresholds as Chris sees them (FR-052). */
export interface Thresholds {
  /** What holds until Chris changes it, for each part of the week. */
  standard: Record<WeekPart, number>;
  /** One for some days, in force on every day of the week instead of the standard ones. */
  temporary: { value: number; until: Date } | null;
}

/** What Chris changed in Slack, as it is stored on top of the file (DEC-084). */
interface ThresholdChanges {
  /** `base` is the file's threshold when Chris changed it. A new one in the file ends the change, because it is the newer word. */
  standard: Partial<Record<WeekPart, { value: number; base: number; set_at: string }>>;
  temporary: { value: number; until: string; set_at: string } | null;
}

const CHANGES = 'threshold_changes';
/** What should hold for longer is a standard threshold. */
const MAX_DAYS = 30;

const wholeUpTo = (value: number, max: number): boolean => Number.isInteger(value) && value >= 1 && value <= max;

/** Why a match threshold cannot be used, or null. */
export const thresholdProblem = (value: number): string | null => (wholeUpTo(value, 100) ? null : 'The threshold is a whole number from 1 to 100.');

/** Why a temporary threshold cannot hold for so many days, or null. */
export const daysProblem = (days: number): string | null =>
  wholeUpTo(days, MAX_DAYS) ? null : `The days are a whole number from 1 to ${MAX_DAYS}. For longer, change the standard thresholds.`;

function refuse(problem: string | null): void {
  if (problem) throw new Error(problem);
}

/** When a temporary threshold set at `from` ends. At night it waits for the end of the quiet hours, so that Chris hears of it. */
export function revertAt(s: Settings, from: Date, days: number): Date {
  let at = from.getTime() + days * 24 * HOUR_MS;
  while (isQuiet(s, new Date(at))) at = Math.floor(at / HOUR_MS) * HOUR_MS + HOUR_MS;
  return new Date(at);
}

const thresholdOf = (s: Settings, part: WeekPart): number => (part === 'weekend' ? s.weekend : s.policy).apply_threshold;

/** Settings from the private repository. Each change becomes a version, so a result can be traced to the numbers behind it. */
export class SettingsStore {
  /** The settings in force: the file's, with the match thresholds as Chris changed them in Slack. */
  current!: Settings;
  version = 0;
  private readonly sql: Sql;
  private fromFile!: Settings;
  private changes: ThresholdChanges = { standard: {}, temporary: null };

  constructor(sql: Sql) {
    this.sql = sql;
  }

  /** Reads the file and returns whether it changed. A file with a mistake throws and leaves the current settings in use. */
  async load(privateDir: string): Promise<boolean> {
    this.fromFile = readYaml(join(privateDir, 'config/settings.yaml'), SettingsSchema);
    this.changes = (await getValue<ThresholdChanges>(this.sql, CHANGES)) ?? this.changes;
    const standard = { ...this.changes.standard };
    const outdated = WEEK_PARTS.filter((part) => standard[part] && standard[part].base !== thresholdOf(this.fromFile, part));
    if (outdated.length > 0) {
      for (const part of outdated) delete standard[part];
      log('threshold_change_ended', { reason: 'the settings file has a new threshold', parts: outdated });
      await this.saveChanges({ standard });
    }
    return this.apply('file', 'Read from config/settings.yaml');
  }

  thresholds(): Thresholds {
    const { standard, temporary } = this.changes;
    const of = (part: WeekPart): number => standard[part]?.value ?? thresholdOf(this.fromFile, part);
    return { standard: { weekday: of('weekday'), weekend: of('weekend') }, temporary: temporary && { value: temporary.value, until: new Date(temporary.until) } };
  }

  /** Chris's threshold for every day of the week, for `days` or the days of the settings; null ends it. Throws what is wrong with it. */
  async setTemporaryThreshold(value: number | null, days: number | null = null, now = new Date()): Promise<Thresholds> {
    const held = days ?? this.fromFile.policy.apply_threshold_revert_days;
    if (value === null) await this.saveChanges({ temporary: null });
    else {
      refuse(thresholdProblem(value) ?? daysProblem(held));
      await this.saveChanges({ temporary: { value, until: revertAt(this.fromFile, now, held).toISOString(), set_at: now.toISOString() } });
    }
    await this.apply('slack', value === null ? 'Chris ended the temporary threshold in Slack' : `Chris set a temporary threshold of ${value} in Slack, for ${held} days`);
    return this.thresholds();
  }

  /** Chris's standard thresholds from Slack, until Chris or the file changes them. A part that is missing or null stays as it is. Throws what is wrong with one. */
  async setStandardThresholds(values: Partial<Record<WeekPart, number | null>>, now = new Date()): Promise<Thresholds> {
    const standard = { ...this.changes.standard };
    for (const part of WEEK_PARTS) {
      const value = values[part] ?? null;
      if (value === null) continue;
      refuse(thresholdProblem(value));
      const base = thresholdOf(this.fromFile, part);
      if (value === base) delete standard[part];
      else standard[part] = { value, base, set_at: now.toISOString() };
    }
    await this.saveChanges({ standard });
    await this.apply('slack', 'Chris changed the standard thresholds in Slack');
    return this.thresholds();
  }

  /** Ends the temporary threshold when its time is up, and returns whether it did. */
  async expireTemporaryThreshold(now = Date.now()): Promise<boolean> {
    const { temporary } = this.changes;
    if (!temporary || Date.parse(temporary.until) > now) return false;
    await this.saveChanges({ temporary: null });
    await this.apply('expiry', 'The temporary threshold ran out');
    return true;
  }

  private async saveChanges(changed: Partial<ThresholdChanges>): Promise<void> {
    const changes = { ...this.changes, ...changed };
    await setValue(this.sql, CHANGES, changes);
    this.changes = changes;
  }

  /** Makes the settings in force from the file and Chris's thresholds, and records them when they changed. */
  private async apply(by: 'file' | 'slack' | 'expiry', note: string): Promise<boolean> {
    const { standard, temporary } = this.thresholds();
    const { policy, weekend } = this.fromFile;
    const values: Settings = {
      ...this.fromFile,
      policy: { ...policy, apply_threshold: temporary?.value ?? standard.weekday },
      weekend: { ...weekend, apply_threshold: temporary?.value ?? standard.weekend },
    };
    const [last] = await this.sql`select id, values from settings_version order by id desc limit 1`;
    const changed = !last || !isDeepStrictEqual(last.values, values);
    if (changed) {
      const [row] = await this.sql`insert into settings_version (values, changed_by, note) values (${this.sql.json(values as never)}, ${by}, ${note}) returning id`;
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

export const weekPart = (s: Settings, at = new Date()): WeekPart => (isWeekend(s, at) ? 'weekend' : 'weekday');

/** The policy with the bounds of that part of the week. `jobPolicy` says which ones a job meets. */
export function policyOn(s: Settings, part: WeekPart): Settings['policy'] {
  if (part === 'weekday') return s.policy;
  const { apply_threshold, full_assessment_from: { score, sample_score } } = s.weekend;
  const from = s.policy.full_assessment_from;
  return { ...s.policy, apply_threshold, full_assessment_from: { ...from, score, sample: { ...from.sample, score: sample_score } } };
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
