import type { Spending } from './claude/budget.ts';
import type { ClaudeGateway } from './claude/gateway.ts';
import type { Sql } from './db.ts';
import { clientTask, roomKey } from './messages.ts';
import { jobAsk, jobStep, jobUrgency, PURPOSE_ASKS, REQUESTED_PRIORITY, type Urgency } from './policy/attention.ts';
import { minutesBetween, type Settings, type SettingsStore, type Thresholds } from './settings.ts';
import { newSuggestion, QUEUED_STAGES, type ApplicationRow, type JobRow, type Store } from './store.ts';
import { HOUR_MS } from './time.ts';
import { jobUrl, PROPOSALS_URL, roomUrl, type ProposalState } from './upwork/parse.ts';
import { callsToday, hourWeights, jobPages, pacedShare, PAUSE_AFTER_REFUSAL_MS, type DailyCalls, type JobPages } from './upwork/quota.ts';
import { pausedNow, pauseLevel, SOURCES, type Pausable, type Source } from './workflows/runner.ts';

const clock = (at: Date | null) => (at ? `<!date^${Math.floor(at.getTime() / 1000)}^{time}|${at.toISOString()}>` : 'never');

export interface SourceState {
  source: Source;
  every_minutes: number;
  last_run_at: Date | null;
  last_success_at: Date | null;
  last_error: string | null;
  /** Jobs of the last 24 hours that this source brought or also showed. */
  jobs: number;
}

/** What the sources are called in `job.sources`. */
const JOB_SOURCES: Partial<Record<Source, string>> = { market: 'market', feed: 'feed', search: 'search', account: 'invitation' };

export interface ServiceState {
  paused: Pausable[];
  /** New jobs on their way to a card that nobody asked for. While suggestions are paused, they wait for the resume. */
  new_queued: number;
  /** Those of them that are judged and wait for Chris's review (FR-051). */
  stack: number;
  stages: { stage: JobRow['stage']; n: number }[];
  sources: SourceState[];
  connects: number | null;
  /** Connects kept for plain applications; below this no boost is suggested. */
  connects_reserve: number;
  proposals: number;
  /** Null without an API key. */
  spending: Spending | null;
  open_issues: number;
  /** Job pages opened and refused in the last 24 hours. */
  job_pages: JobPages;
  /** Upwork calls since midnight UTC, and where background work stops. */
  calls: DailyCalls;
  calls_limit: DailyCalls;
  /** The other reads that the pace of the day allows by now; looks at proposals wait above it (DEC-081). */
  reads_pace: number;
  /** The standard match thresholds, and the temporary one while it holds (FR-052). */
  thresholds: Thresholds;
}

/** What the service is doing right now. */
export async function serviceState(store: Store, claude: ClaudeGateway, settings: SettingsStore): Promise<ServiceState> {
  const { sql } = store;
  const { boost } = settings.current;
  const [stages, rows, paused, connects, spending, open_issues, [live], found, job_pages, calls, [queued]] = await Promise.all([
    sql<ServiceState['stages']>`select stage, count(*)::int as n from job where stage not in ('closed', 'monitoring') group by stage order by stage`,
    sql<Omit<SourceState, 'every_minutes' | 'jobs'>[]>`select source, last_run_at, last_success_at, last_error from source_state`,
    pausedNow(sql),
    store.connectsBalance(),
    claude.spending(),
    claude.issues.openCount(),
    sql`select count(distinct proposal_id)::int as n from proposal_snapshot where observed_at > now() - interval '1 day'`,
    sql`
      select split_part(s, ':', 1) as type, count(distinct id)::int as n from job, unnest(sources) s
      where first_seen_at > now() - interval '24 hours' group by 1`,
    jobPages(sql),
    callsToday(sql),
    sql`
      select count(*)::int as n, count(*) filter (where stage = 'notify_queued')::int as stack
      from job where stage in ${sql(QUEUED_STAGES)} and ${newSuggestion(sql)}`,
  ]);
  const sources = (Object.keys(SOURCES) as Source[]).map((source) => ({
    last_run_at: null, last_success_at: null, last_error: null, ...rows.find((r) => r.source === source),
    source, every_minutes: minutesBetween(settings.current, source), jobs: found.find((f) => f.type === JOB_SOURCES[source])?.n ?? 0,
  }));
  return { paused, new_queued: queued.n, stack: queued.stack, stages, sources, connects, connects_reserve: boost.reserve_applications * boost.average_base_connects, proposals: live.n, spending: claude.configured ? spending : null, open_issues, job_pages, calls, calls_limit: settings.current.upwork.background_calls_per_day,
    reads_pace: Math.floor(pacedShare(settings.current.upwork.background_calls_per_day.read, hourWeights(settings.current))),
    thresholds: settings.thresholds(),
  };
}

const PAUSE_NAMES: Record<Pausable, string> = {
  suggestions: 'new job suggestions', discovery: 'finding jobs', analysis: 'judging and drafting', proposals: 'following proposals', messages: 'client messages',
};

/** What is paused, in words, or null when nothing is. */
export function pausedText(paused: readonly Pausable[]): string | null {
  const level = pauseLevel(paused);
  if (level === 'none') return null;
  return level === 'everything' ? 'everything' : paused.map((p) => PAUSE_NAMES[p]).join(', ');
}

/** A time as it is where Chris is, for text that Slack does not write in Chris's timezone itself. */
export const localWhen = (d: Date, timezone: string): string => `${d.toLocaleString('en-US', { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' })} (${timezone})`;

/** Where the match thresholds stand, with `when` writing the time the temporary one ends (FR-052). */
export function thresholdText({ standard, temporary }: Thresholds, when: (d: Date) => string): string {
  const usual = `*${standard.weekday}* on weekdays and *${standard.weekend}* on weekends`;
  return temporary ? `The match threshold is *${temporary.value}* every day until ${when(temporary.until)}. After that it is ${usual}.` : `The match threshold is ${usual}.`;
}

/** For example "320 of 600 searches, 280 of 650 other reads (the pace of the day allows 300 by now)". */
export const callsText = ({ calls, calls_limit, reads_pace }: Pick<ServiceState, 'calls' | 'calls_limit' | 'reads_pace'>): string =>
  `${calls.search} of ${calls_limit.search} searches, ${calls.read} of ${calls_limit.read} other reads (the pace of the day allows ${reads_pace} by now)`;

/** Since when Upwork refuses job pages, while it does: it refused one within the last day, and none opened since. */
export const pagesRefusedSince = (p: JobPages, now = Date.now()): Date | null =>
  p.refused_since && p.last_refused && now - p.last_refused.getTime() < PAUSE_AFTER_REFUSAL_MS ? p.refused_since : null;

export const pagesText = ({ job_pages: p, calls_limit }: Pick<ServiceState, 'job_pages' | 'calls_limit'>): string =>
  `${p.opened} job pages opened in the last 24 hours (${p.for_chris} for you), ${p.refused} refused. Background work opens at most ${calls_limit.job_page}, and none for a day after a refusal, so that the rest are yours`;

/** What Chris should know while Upwork refuses job pages. */
export const refusalText = (since: Date, p: JobPages): string =>
  `Upwork has refused to open job pages since ${clock(since)}, after ${p.opened} opened in the last 24 hours (${p.for_chris} for you). It counts them over 24 hours and lets older ones age out over a few hours. Meanwhile new jobs are judged from the search results, letters are written without the page, and Prepare goes on all the same, because Upwork's own preview shows the client's questions. Background work opens no job page until a day after the last refusal, so that the next ones are yours.`;

export async function statusText(store: Store, claude: ClaudeGateway, settings: SettingsStore): Promise<string> {
  const s = await serviceState(store, claude, settings);
  return [
    pausedText(s.paused) ? `:double_vertical_bar: *Paused:* ${pausedText(s.paused)}` : ':satellite_antenna: *Running*',
    `*Jobs:* ${s.stages.map(({ stage, n }) => `${stage.replaceAll('_', ' ')} ${n}`).join(', ') || 'none open'}`,
    `*Proposals followed:* ${s.proposals}   *Connects:* ${s.connects ?? 'unknown'}`,
    `*Claude:* ${s.spending === null ? 'no API key' : `$${s.spending.today.toFixed(2)} of $${s.spending.today_limit.toFixed(2)} today, $${s.spending.month.toFixed(2)} of $${s.spending.month_budget} this month`}   *Open AI issues:* ${s.open_issues}`,
    `*Match threshold:* ${thresholdText(s.thresholds, (d) => localWhen(d, settings.current.timezone))}`,
    `*Upwork calls since midnight UTC:* ${callsText(s)}. ${pagesText(s)}.`,
    `*Last read:* ${s.sources.map((x) => `${x.source} ${clock(x.last_success_at)}, every ${x.every_minutes} min${x.last_error ? ' :warning:' : ''}`).join('; ')}`,
  ].join('\n');
}

export interface Funnel {
  found: number;
  assessed: number;
  sent: number;
  /** Typical time from finding a job to its card. */
  minutes: number | null;
  closed: { reason: string; n: number }[];
}

/** What became of the jobs of the last 24 hours. */
export async function funnel(sql: Sql): Promise<Funnel> {
  const [[counts], closed] = await Promise.all([
    sql`
      select count(*)::int as found,
        count(*) filter (where exists (select 1 from assessment a where a.job_id = job.id))::int as assessed,
        count(*) filter (where notified_at is not null)::int as sent,
        (percentile_cont(0.5) within group (order by extract(epoch from notified_at - first_seen_at) / 60) filter (where notified_at is not null))::float8 as minutes
      from job where first_seen_at > now() - interval '24 hours' and sources <> '{proposal}'`,
    sql<Funnel['closed']>`
      select case when closed_reason like 'pays %' then 'advertised pay too low' else split_part(coalesce(closed_reason, 'other'), ':', 1) end as reason, count(*)::int as n
      from job where stage = 'closed' and updated_at > now() - interval '24 hours' group by 1 order by n desc limit 6`,
  ]);
  return { ...(counts as Omit<Funnel, 'closed'>), closed: [...closed] };
}

/** Something that waits for Chris, with the message where they can settle it. */
export interface Outstanding {
  /** A job that waits for Chris's decision, a client who waits for an answer, or a message about something else. */
  type: 'job' | 'client_message' | 'message';
  /** The job to skip, for a row of type `job`. */
  job_id: string | null;
  ask: string;
  title: string;
  urgency: Urgency;
  since: Date;
  channel: string | null;
  ts: string | null;
  /** Where to go when there is no message. */
  url: string;
  /** How Chris takes it off the list when nothing is left to do: what `Notifier.clear` is given, and the words on the button. Null for a job, which is skipped, and for the review. */
  clear: { task: string; label: string } | null;
}

/** The button for a client who needs no answer, on their message and on Home. */
export const NO_ANSWER = 'No answer needed';
const RANK: Record<Urgency, number> = { now: 0, decide: 1, info: 2 };

/** Clients who wait for an answer. One without a message in Slack, because it is not urgent, leads to Upwork. */
async function unanswered(store: Store): Promise<Outstanding[]> {
  const rows = (await store.clientMessages.open()).filter((m) => m.status !== 'new');
  return Promise.all(rows.map(async (m): Promise<Outstanding> => {
    const urgent = m.status === 'waiting' || m.status === 'sending';
    const message = m.alerted_at ? await store.messages.current(roomKey(m.room_id)) : undefined;
    return {
      type: 'client_message', job_id: null,
      ask: urgent ? 'Answer this client' : 'Answer this client, no hurry', title: [m.client, m.topic ?? m.analysis?.about].filter(Boolean).join(': '),
      urgency: urgent ? 'now' : 'decide', since: m.received_at, channel: message?.channel ?? null, ts: message?.ts ?? null, url: roomUrl(m.room_id),
      clear: { task: clientTask(m.id), label: NO_ANSWER },
    };
  }));
}

/** Everything that waits for Chris, most urgent first: clients, jobs to decide, news about proposals, and problems. */
export async function outstanding(store: Store, { policy }: Settings): Promise<Outstanding[]> {
  const [clients, jobs, messages] = await Promise.all([
    unanswered(store),
    store.sql<JobRow[]>`select * from job where stage in ('awaiting_user', 'preview_ready') order by score desc nulls last, published_at desc nulls last limit 15`,
    store.messages.waiting(),
  ]);
  const items = await Promise.all(jobs.map(async (job): Promise<Outstanding | null> => {
    const [assessment, draft] = await Promise.all([store.assessment(job.id), store.draft(job.id)]);
    if (!assessment) return null;
    const { title, urgency } = jobAsk(jobStep(job, assessment, draft), jobUrgency(job, policy));
    return { type: 'job', job_id: job.id, ask: title, title: job.title, urgency, since: job.notified_at ?? job.first_seen_at, channel: job.slack_channel, ts: job.slack_ts, url: job.url, clear: null };
  }));
  return [
    ...clients,
    ...items.filter((i) => i !== null),
    ...messages.map((m): Outstanding => ({
      type: 'message', job_id: null,
      ask: m.purpose ? PURPOSE_ASKS[m.purpose].title : m.type === 'stack' ? 'Review the suggested jobs' : 'Solve a problem',
      title: m.job_title ?? m.text.slice(0, 150), urgency: m.urgency, since: m.created_at, channel: m.channel, ts: m.ts,
      url: m.job_id ? jobUrl(m.job_id) : PROPOSALS_URL,
      clear: m.type === 'stack' ? null : { task: m.key, label: m.purpose === 'boost' ? 'Not now' : m.purpose ? 'Done' : 'Got it' },
    })),
  ].sort((a, b) => RANK[a.urgency] - RANK[b.urgency]);
}

export interface Summary {
  state: ServiceState;
  funnel: Funnel;
  /** How far back `changes` goes. */
  hours: number;
  changes: { job_title: string; status: string; client_viewed: boolean | null }[];
}

export async function summary(store: Store, claude: ClaudeGateway, settings: SettingsStore, hours: number): Promise<Summary> {
  const [state, jobs, changes] = await Promise.all([
    serviceState(store, claude, settings),
    funnel(store.sql),
    store.sql<Summary['changes']>`
      select job_title, status, client_viewed from application where updated_at > now() - ${`${hours} hours`}::interval order by updated_at desc limit 10`,
  ]);
  return { state, funnel: jobs, hours, changes: [...changes] };
}

export interface Period {
  start: Date;
  found: number;
  assessed: number;
  sent: number;
}

/** The last 24 hours in steps of two, oldest first, each with what became of the jobs found in it. */
export async function periods(sql: Sql): Promise<Period[]> {
  const start = (Math.floor(Date.now() / HOUR_MS) - 23) * HOUR_MS;
  const rows = await sql`
    select floor(extract(epoch from first_seen_at - ${new Date(start)}::timestamptz) / 7200)::int as step, count(*)::int as found,
      count(*) filter (where exists (select 1 from assessment a where a.job_id = job.id))::int as assessed,
      count(*) filter (where notified_at is not null)::int as sent
    from job where first_seen_at >= ${new Date(start)} and sources <> '{proposal}' group by 1`;
  return Array.from({ length: 12 }, (_, step) => {
    const row = rows.find((r) => r.step === step);
    return { start: new Date(start + 2 * step * HOUR_MS), found: row?.found ?? 0, assessed: row?.assessed ?? 0, sent: row?.sent ?? 0 };
  });
}

/** The newest submitted proposals, each with its last known state. */
export async function newestProposals(sql: Sql, limit: number): Promise<(ApplicationRow & { state: ProposalState | null })[]> {
  return sql<(ApplicationRow & { state: ProposalState | null })[]>`
    select a.*, (select state from proposal_snapshot s where s.proposal_id = a.proposal_id order by id desc limit 1) as state
    from application a order by submitted_at desc nulls last limit ${limit}`;
}

/** The lists of jobs on the Home tab. */
export const JOB_LISTS = ['newest', 'in_progress', 'best', 'skipped'] as const;
export type JobList = (typeof JOB_LISTS)[number];

export async function listJobs(sql: Sql, list: JobList, limit: number): Promise<{ jobs: JobRow[]; total: number }> {
  const which = {
    newest: sql`sources <> '{proposal}'`,
    in_progress: sql`stage not in ('awaiting_user', 'preview_ready', 'submitted', 'monitoring', 'closed')`,
    best: sql`score is not null and first_seen_at > now() - interval '7 days'`,
    // A job that Chris asked to assess again keeps its place, so that the next row does not move under the pointer.
    skipped: sql`disposition in ('skip', 'invitation_only') and (stage = 'closed' or (priority >= ${REQUESTED_PRIORITY} and stage not in ('awaiting_user', 'preview_ready', 'submitted', 'monitoring')))`,
  }[list];
  const order = list === 'best' ? sql`score desc, published_at desc nulls last` : sql`published_at desc nulls last, first_seen_at desc`;
  const [jobs, [{ total }]] = await Promise.all([
    sql<JobRow[]>`select * from job where ${which} order by ${order} limit ${limit}`,
    sql`select count(*)::int as total from job where ${which}`,
  ]);
  return { jobs: [...jobs], total };
}
