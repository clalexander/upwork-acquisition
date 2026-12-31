import type { Sql } from './db.ts';
import { cut } from './text.ts';
import { jobUrl, parseRow, type JobSummary } from './upwork/parse.ts';

/**
 * Upwork allows what its MCP server returns to be kept for 30 days at most (API & MCP Terms, 8.6). After that the raw
 * answers go, and what stays is the service's own: ratings, drafts, Chris's decisions, what came of each proposal, and a
 * summary of each job in the service's words (DEC-074).
 */
export const KEPT = '30 days';

export type Forgotten = Record<'observations' | 'proposal_looks' | 'account_looks' | 'previews' | 'proposals' | 'jobs' | 'issues', number>;

/** What the service itself wrote about a job: the assessment's summary and requirements, or the quick screen's reason. */
export interface OwnWords {
  id: string;
  outcome: string | null;
  problem: string | null;
  requirements: { requirement: string }[] | null;
  screen: string | null;
}

/** A job as the service describes it, in place of Upwork's text: its own title, summary and list of skills. */
export function ownSummary({ id, outcome, problem, requirements, screen }: OwnWords): JobSummary {
  const title = outcome ? cut(outcome.replace(/\s+/g, ' ').trim(), 100) : `Job ${id}`;
  const description = [outcome, problem].filter(Boolean).join(' ') || screen || '';
  return { ...parseRow({ id }), url: jobUrl(id), title, description, skills: (requirements ?? []).map((r) => r.requirement) };
}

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
  const jobs = await sql<OwnWords[]>`
    select j.id, a.output->'summary'->>'outcome' as outcome, a.output->'summary'->>'problem' as problem, a.output->'requirements' as requirements, t.reason as screen
    from job j
      left join lateral (select output from assessment where job_id = j.id order by version desc limit 1) a on true
      left join triage t on t.job_id = j.id
    where j.forgotten_at is null and j.last_seen_at < ${old} and coalesce(j.detail_at, j.last_seen_at) < ${old}`;
  for (const words of jobs) {
    const summary = ownSummary(words);
    // Upwork's title, text, budget, client and posting time go; the kind of contract stays, as a label of the service.
    await sql`
      update job set summary = ${sql.json(summary as never)}, title = ${summary.title}, url = ${summary.url}, detail = null, pasted_page = null, invitation_letter = null,
        auto_boost = auto_boost #- '{outcome,reason}',
        client_id = null, published_at = null, forgotten_at = now()
      where id = ${words.id}`;
    await sql`update application set job_title = ${summary.title} where job_id = ${words.id} and updated_at < ${old}`;
  }
  forgotten.jobs = jobs.length;
  return forgotten;
}
