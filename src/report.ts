import type { ClaudeGateway } from './claude/gateway.ts';
import { pausedWorkflows } from './workflows/runner.ts';
import type { SettingsStore } from './settings.ts';
import type { Store } from './store.ts';

const day = (at: Date | null) => (at ? `<!date^${Math.floor(at.getTime() / 1000)}^{time}|${at.toISOString()}>` : 'never');

/** What the service is doing right now, as Slack text. */
export async function statusText(store: Store, claude: ClaudeGateway, settings: SettingsStore): Promise<string> {
  const { sql } = store;
  const [stages, sources, paused, balance, spent, issues, [live]] = await Promise.all([
    sql`select stage, count(*)::int as n from job where stage not in ('closed', 'monitoring') group by stage order by stage`,
    sql`select source, last_success_at, last_error from source_state order by source`,
    pausedWorkflows(sql),
    store.connectsBalance(),
    claude.spentToday(),
    claude.issues.openCount(),
    sql`select count(distinct proposal_id)::int as n from proposal_snapshot where observed_at > now() - interval '1 day'`,
  ]);
  return [
    paused.length > 0 ? `:double_vertical_bar: *Paused:* ${paused.join(', ')}` : ':satellite_antenna: *Running*',
    `*Jobs:* ${stages.map((s) => `${s.stage.replaceAll('_', ' ')} ${s.n}`).join(', ') || 'none open'}`,
    `*Proposals followed:* ${live.n}   *Connects:* ${balance ?? 'unknown'}`,
    `*Claude today:* ${claude.configured ? `$${spent.toFixed(2)} of $${settings.current.claude.daily_cap_usd}` : 'no API key'}   *Open AI issues:* ${issues}`,
    `*Last read:* ${sources.map((s) => `${s.source} ${day(s.last_success_at)}${s.last_error ? ' :warning:' : ''}`).join(', ') || 'nothing yet'}`,
  ].join('\n');
}

export async function digestText(store: Store, claude: ClaudeGateway, settings: SettingsStore, escape: (s: string) => string): Promise<string> {
  const { sql } = store;
  const [funnel] = await sql`
    select count(*)::int as found,
      count(*) filter (where exists (select 1 from assessment a where a.job_id = job.id))::int as assessed,
      count(*) filter (where notified_at is not null)::int as notified,
      (percentile_cont(0.5) within group (order by extract(epoch from notified_at - first_seen_at) / 60) filter (where notified_at is not null))::float8 as minutes
    from job where first_seen_at > now() - interval '24 hours' and sources <> '{proposal}'`;
  const skips = await sql`
    select closed_reason, count(*)::int as n from job where stage = 'closed' and updated_at > now() - interval '24 hours'
    group by closed_reason order by n desc limit 6`;
  const changes = await sql`
    select job_title, status, client_viewed from application where updated_at > now() - interval '24 hours' order by updated_at desc limit 10`;
  const [calls] = await sql`
    select count(*)::int as total, count(*) filter (where status = 'throttled')::int as throttled from upwork_call where started_at > now() - interval '24 hours'`;
  return [
    '*Last 24 hours*',
    `Found ${funnel.found}, assessed ${funnel.assessed}, sent to you ${funnel.notified}${funnel.minutes === null ? '' : `, typically ${Math.round(funnel.minutes)} min after discovery`}`,
    `Closed: ${skips.map((s) => `${escape(s.closed_reason ?? 'other')} (${s.n})`).join(', ') || 'none'}`,
    `Proposals changed: ${changes.map((c) => `${escape(c.job_title)} (${c.status}${c.client_viewed ? ', viewed' : ''})`).join('; ') || 'none'}`,
    `Upwork calls: ${calls.total}, throttled ${calls.throttled}`,
    await statusText(store, claude, settings),
  ].join('\n');
}
