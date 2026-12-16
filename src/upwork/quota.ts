import type { Sql } from '../db.ts';

/**
 * What Upwork counts for each user, from midnight UTC on: 750 searches and 750 other reads a day (help center article
 * 56577997707923). It publishes no number for job pages, but refuses them after some, also until midnight UTC.
 */
export const CALL_GROUPS = ['search', 'read', 'job_page'] as const;
export type CallGroup = (typeof CALL_GROUPS)[number];
export type DailyCalls = Record<CallGroup, number>;

const DAY_MS = 86_400_000;

export function callGroup(tool: string, action: string): CallGroup | null {
  if (tool === 'find_jobs') return action === 'get' ? 'job_page' : 'search';
  if (tool === 'search_help_center') return 'search';
  return /^(get|list)_/.test(tool) ? 'read' : null;
}

/** Milliseconds until Upwork starts counting from zero. */
export const untilReset = (now = Date.now()): number => DAY_MS - (now % DAY_MS);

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
