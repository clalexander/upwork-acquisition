import type { Sql } from './db.ts';
import { parseRow } from './upwork/parse.ts';

/**
 * Upwork allows what its MCP server returns to be kept for 30 days at most (API & MCP Terms, 8.6). After that the raw
 * answers go, and what stays is the service's own: ratings, drafts, Chris's decisions, and what came of each proposal
 * (DEC-071). A job keeps its ID, link, title and dates, so that the results can still be told apart.
 */
export const KEPT = '30 days';

export type Forgotten = Record<'observations' | 'proposal_looks' | 'account_looks' | 'previews' | 'proposals' | 'jobs' | 'issues', number>;

export async function forgetUpworkData(sql: Sql): Promise<Forgotten> {
  const old = sql`now() - ${KEPT}::interval`;
  const count = async (query: Promise<{ count: number }>) => (await query).count;
  const forgotten: Forgotten = {
    observations: await count(sql`delete from observation where observed_at < ${old}`),
    // The last look at a proposal is its result, so it stays.
    proposal_looks: await count(sql`
      delete from proposal_snapshot s where observed_at < ${old}
        and exists (select 1 from proposal_snapshot n where n.proposal_id = s.proposal_id and n.observed_at > s.observed_at)`),
    account_looks: await count(sql`delete from account_snapshot s where observed_at < ${old} and exists (select 1 from account_snapshot n where n.observed_at > s.observed_at)`),
    // A preview keeps its status, terms and Connects: that is the result.
    previews: await count(sql`update preview set response = '{}'::jsonb, result = null, details = null where created_at < ${old} and (response <> '{}'::jsonb or result is not null or details is not null)`),
    proposals: await count(sql`update application set payload = '{}'::jsonb where updated_at < ${old} and payload <> '{}'::jsonb`),
    jobs: 0,
    // Open issues keep what is needed to fix them.
    issues: await count(sql`update ai_issue set context = '{}'::jsonb where status <> 'open' and last_seen_at < ${old} and context <> '{}'::jsonb`),
  };
  const jobs = await sql<{ id: string; url: string; title: string; contract_type: string | null; published_at: Date | null }[]>`
    select id, url, title, contract_type, published_at from job
    where last_seen_at < ${old} and coalesce(detail_at, last_seen_at) < ${old} and (detail is not null or coalesce(summary->>'description', '') <> '')`;
  for (const { id, url, title, contract_type, published_at } of jobs) {
    const summary = parseRow({ id, url, title, job_type: contract_type, published_date: published_at?.toISOString() ?? null });
    await sql`update job set summary = ${sql.json(summary as never)}, detail = null where id = ${id}`;
  }
  forgotten.jobs = jobs.length;
  return forgotten;
}
