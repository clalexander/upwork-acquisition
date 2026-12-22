import type { Sql } from '../db.ts';
import { isDay, type Settings } from '../settings.ts';

/**
 * What Upwork counts for each user, from midnight UTC on: 750 searches and 750 other reads a day (help center article
 * 56577997707923). It publishes no number for job pages. It refuses them after some, counted over a rolling 24 hours,
 * and lets earlier ones age out over a few hours (its answer to a refused page says so).
 */
export const CALL_GROUPS = ['search', 'read', 'job_page'] as const;
export type CallGroup = (typeof CALL_GROUPS)[number];
export type DailyCalls = Record<CallGroup, number>;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export function callGroup(tool: string, action: string): CallGroup | null {
  if (tool === 'find_jobs') return action === 'get' ? 'job_page' : 'search';
  if (tool === 'search_help_center') return 'search';
  return /^(get|list)_/.test(tool) ? 'read' : null;
}

/** Milliseconds until Upwork starts counting from zero. */
export const untilReset = (now = Date.now()): number => DAY_MS - (now % DAY_MS);

/** What each hour of the UTC day that holds `now` is worth for the pace: 1 by day, `upwork.night_pace` at night (DEC-081). */
export function hourWeights(s: Settings, now = Date.now()): number[] {
  const start = now - (now % DAY_MS);
  return Array.from({ length: 24 }, (_, hour) => (isDay(s, new Date(start + hour * HOUR_MS + HOUR_MS / 2)) ? 1 : s.upwork.night_pace));
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/**
 * How many calls of a day's share may be used by `now` on an even pace: every hour since midnight UTC adds its weight's
 * part of the share, so the share lasts until Upwork's reset and the day gets more of it than the night (DEC-081).
 */
export function pacedShare(share: number, weights: readonly number[], now = Date.now()): number {
  const hours = (now % DAY_MS) / HOUR_MS;
  return (share / sum(weights)) * weights.reduce((done, weight, hour) => done + weight * Math.min(1, Math.max(0, hours - hour)), 0);
}

/** Milliseconds until the pace allows more than `used` calls; 0 when it does now. */
export function paceWait(share: number, weights: readonly number[], used: number, now = Date.now()): number {
  if (used < pacedShare(share, weights, now)) return 0;
  const needed = (used * sum(weights)) / share;
  let reached = 0;
  for (const [hour, weight] of weights.entries()) {
    if (reached + weight > needed) return Math.max(1000, now - (now % DAY_MS) + (hour + (needed - reached) / weight) * HOUR_MS - now + 1000);
    reached += weight;
  }
  return untilReset(now);
}

/** The job pages of the last 24 hours, as Upwork counts them. */
export interface JobPages {
  opened: number;
  /** Opened for something that Chris did, such as asking for a letter. */
  for_chris: number;
  refused: number;
  last_refused: Date | null;
  /** The first refusal since the last page that opened, while Upwork still refuses. */
  refused_since: Date | null;
  /** When the oldest page of the last 24 hours stops counting. */
  oldest_ages_out: Date | null;
}

export async function jobPages(sql: Sql): Promise<JobPages> {
  const [row] = await sql<(JobPages & { oldest: Date | null })[]>`
    select count(*) filter (where status = 'ok')::int as opened,
      count(*) filter (where status = 'ok' and lane = 'interactive')::int as for_chris,
      count(*) filter (where status = 'throttled')::int as refused,
      max(started_at) filter (where status = 'throttled') as last_refused,
      min(started_at) filter (where status = 'ok') as oldest,
      (select min(started_at) from upwork_call where tool = 'find_jobs' and action = 'get' and status = 'throttled'
        and id > coalesce((select max(id) from upwork_call where tool = 'find_jobs' and action = 'get' and status = 'ok'), 0)) as refused_since
    from upwork_call where tool = 'find_jobs' and action = 'get' and started_at > now() - interval '24 hours'`;
  const { oldest, ...pages } = row;
  return { ...pages, oldest_ages_out: oldest && new Date(oldest.getTime() + DAY_MS) };
}

/** Background work opens no job page for this long after Upwork refused one, so that the next ones are Chris's (DEC-072). */
export const PAUSE_AFTER_REFUSAL_MS = DAY_MS;

/** Why background work may not open a job page now, with how long that holds, or null. */
export function pagesLeft(pages: JobPages, share: number, now = Date.now()): { reason: string; wait_ms: number } | null {
  const refused = pages.last_refused?.getTime();
  if (refused && now - refused < PAUSE_AFTER_REFUSAL_MS) {
    return { reason: 'Upwork refused a job page within the last 24 hours, so background work opens none and leaves them to Chris.', wait_ms: refused + PAUSE_AFTER_REFUSAL_MS - now };
  }
  if (pages.opened >= share) {
    return { reason: `${pages.opened} job pages were opened in the last 24 hours, and background work stops at ${share}.`, wait_ms: Math.max(60_000, (pages.oldest_ages_out?.getTime() ?? now) - now) };
  }
  return null;
}

/** All calls of the service since midnight UTC. */
export async function callsToday(sql: Sql): Promise<DailyCalls> {
  const rows = await sql<{ tool: string; action: string; n: number }[]>`
    select tool, action, count(*)::int as n from upwork_call where started_at >= date_trunc('day', now(), 'UTC') group by tool, action`;
  const total: DailyCalls = { search: 0, read: 0, job_page: 0 };
  for (const { tool, action, n } of rows) {
    const group = callGroup(tool, action);
    if (group) total[group] += n;
  }
  return total;
}
