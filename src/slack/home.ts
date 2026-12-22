import { nearLimit, type Spending } from '../claude/budget.ts';
import { callsText, JOB_LISTS, pagesRefusedSince, pagesText, pausedText, refusalText, type Funnel, type JobList, type Outstanding, type Period, type ServiceState, type SourceState } from '../report.ts';
import { isNewSuggestion, type ApplicationRow, type JobRow, type Stage } from '../store.ts';
import type { ProposalState } from '../upwork/parse.ts';
import { usd } from '../text.ts';
import { pauseLevel, SOURCES, type PauseLevel, type Source } from '../workflows/runner.ts';
import { OUTSTANDING_HEADER, outstandingRow } from './summary.ts';
import { competition, proposalUrl, range, VERDICTS } from './job-card.ts';
import { PAUSE_BUTTONS } from './pause.ts';
import { thresholdTag } from './threshold.ts';
import {
  actions, ago, alert, barChart, beside, button, buttonCell, context, escape, fold, heading, linkCell, numberCell, plain, section, slackDay, slackTime, sortableTable, table, tags, tiles,
  timeCell, words, type Block, type Cell, type Color, type Tag,
} from './kit.ts';

export interface HomeData {
  at: Date;
  timezone: string;
  state: ServiceState;
  funnel: Funnel;
  periods: Period[];
  /** Everything that needs an answer, each with the link to its message. */
  waiting: (Outstanding & { url: string })[];
  list: JobList;
  jobs: JobRow[];
  total: number;
  proposals: (ApplicationRow & { state: ProposalState | null })[];
  titles: number;
  help: string;
}

const LISTS: Record<JobList, string> = {
  newest: 'Newest',
  in_progress: 'Being worked on',
  best: 'Highest scores this week',
  skipped: 'Skipped',
};

const STAGES: Partial<Record<Stage, Tag>> = {
  new: ['Just found', 'blue'],
  triage_queued: ['Waiting for first look', 'blue'],
  detail_queued: ['Waiting for details', 'blue'],
  assess_queued: ['Being assessed', 'blue'],
  draft_queued: ['Proposal being written', 'purple'],
  notify_queued: ['About to be sent', 'purple'],
  awaiting_user: ['Waiting for you', 'orange'],
  revise_queued: ['Being revised', 'purple'],
  preview_pending: ['Preview coming', 'purple'],
  preview_ready: ['Ready to submit', 'orange'],
  submitted: ['Applied', 'green'],
  monitoring: ['Applied', 'green'],
};

const SOURCE_NAMES: Record<Source, string> = {
  market: 'New jobs, all of the marketplace',
  feed: 'Your personal Upwork feed',
  search: 'Title searches',
  account: 'Invitations and Connects',
  proposals: 'Your submitted proposals',
  messages: 'Messages from clients',
};

/** What Home says while something is paused. */
function pauseAlert({ paused, new_queued, stack }: ServiceState): Block[] {
  const level = pauseLevel(paused);
  if (level === 'none') return [];
  if (level === 'suggestions') {
    return [alert('info', `New job suggestions are paused: ${new_queued - stack} new jobs wait to be judged and ${stack} to be reviewed. Invitations, the jobs you ask for, proposals and client messages go on.`)];
  }
  const what = level === 'everything' ? 'Everything is paused: no jobs are found or judged, and proposals and client messages are not followed.' : `Paused: ${pausedText(paused)}. Nothing new happens there until you resume.`;
  return [alert('warning', `${what} Your messages, Prepare and Submit still work.`)];
}

/** What the state tag at the top says. */
const PAUSE_TAGS: Record<PauseLevel, Tag> = {
  none: ['Running', 'green'], suggestions: ['Suggestions paused', 'yellow'], everything: ['Paused', 'yellow'], partly: ['Partly paused', 'yellow'],
};

function problems(state: ServiceState): Block[] {
  const { sources, spending, job_pages } = state;
  const refused = pagesRefusedSince(job_pages);
  const { threshold } = state;
  return [
    ...pauseAlert(state),
    ...(threshold.until ? [alert('info', `The match threshold is ${threshold.value} instead of ${threshold.base} until ${slackDay(threshold.until)}, then it goes back by itself.`)] : []),
    ...sources.filter((s) => s.last_error).map((s) => alert('error', `${SOURCE_NAMES[s.source]}: the last read failed. ${escape(s.last_error!)}`)),
    ...(refused ? [alert('warning', refusalText(refused, job_pages))] : []),
    ...(spending === null ? [alert('error', 'There is no Anthropic API key, so jobs are collected but not judged.')] : []),
    ...(spending && nearLimit(spending) ? [alert('warning', `Claude has cost ${usd(spending.today)} today. Background work stops at ${usd(spending.today_limit)} and goes on tomorrow.`)] : []),
  ];
}

function claudeTiles(spending: Spending | null): [string, string, Color][] {
  if (!spending) return [['Claude', 'no API key', 'red']];
  return [
    ['Claude today', `${usd(spending.today)} of ${usd(spending.today_limit)}`, nearLimit(spending) ? 'orange' : 'green'],
    ['Claude this month', `${usd(spending.month)} of ${usd(spending.month_budget)}`, spending.month >= spending.month_budget ? 'red' : 'green'],
  ];
}

function sourcesFold(state: ServiceState, titles: number): Block {
  const { sources, paused } = state;
  const rows = sources.map(({ source, every_minutes, last_run_at, last_success_at, last_error, jobs }): Cell[] => {
    const stopped = paused.includes(SOURCES[source]);
    const next = last_run_at ? new Date(last_run_at.getTime() + every_minutes * 60_000) : null;
    return [
      source === 'search' ? `${SOURCE_NAMES.search}, one of ${titles} each time` : SOURCE_NAMES[source],
      stopped ? ['Paused', 'yellow'] : last_error ? ['Failing', 'red'] : last_success_at ? ['Working', 'green'] : ['Not read yet', 'gray'],
      `${every_minutes} min`,
      last_success_at ? timeCell(last_success_at) : 'never',
      stopped ? '-' : next && next.getTime() > Date.now() ? timeCell(next) : 'now',
      SOURCES[source] === 'discovery' ? String(jobs) : '-',
    ];
  });
  const working = sources.filter((s) => s.last_success_at && !s.last_error).length;
  const newest = Math.max(...sources.map((s) => s.last_success_at?.getTime() ?? 0));
  return fold('satellite_antenna', 'What it reads, and when', [
    [`${working} of ${sources.length} working`, working === sources.length ? 'green' : 'red'],
    ...(newest > 0 ? [[`Last read ${ago(new Date(newest))}`, 'gray'] satisfies Tag] : []),
    [`${state.job_pages.opened} job pages in 24 h`, pagesRefusedSince(state.job_pages) ? 'red' : 'gray'],
  ], [
    table([['Source', 'State', 'Every', 'Last read', 'Next', 'Jobs in 24 h'], ...rows]),
    context(`Calls to Upwork since midnight UTC: ${callsText(state)}. Background work stops there, so that your own actions always go through, and looks at proposals keep to the pace, so that the reads last until the reset. ${pagesText(state)}.`),
  ]);
}

const scoreCell = (score: number | null): Cell => (score === null ? numberCell(-1, '-') : numberCell(score, String(score)));
const postedCell = ({ published_at }: JobRow): Cell => (published_at ? numberCell(Math.floor(published_at.getTime() / 60_000), ago(published_at)) : numberCell(0, 'unknown'));

function payCell({ summary: s, detail, contract_type }: JobRow): Cell {
  const max = detail?.budget_max ?? s.budget_max;
  const amount = range(detail?.budget_min ?? s.budget_min, max);
  return amount ? numberCell(max ?? 0, contract_type === 'hourly' ? `${amount} /h` : `${amount} fixed`) : numberCell(0, 'Not stated');
}

/** The jobs table takes the most room; this leaves the rest of Slack's 20,000 characters to the other tables. */
const WAITING_CHARACTERS = 5_000;

/** What waits for Chris, each with a link to its message and, for a job, a button to skip it there (FR-047). */
function waitingTable(items: HomeData['waiting']): Block {
  const rows = items.map((i): Cell[] => [
    ...outstandingRow(i, i.ask),
    linkCell('View', i.url),
    i.type === 'job' && i.job_id ? buttonCell('home_skip', 'Skip', i.job_id) : '-',
  ]);
  return sortableTable('home_waiting', 'Most urgent first', [...OUTSTANDING_HEADER, 'View', 'Skip'], rows, 10, WAITING_CHARACTERS);
}

/** A suggested job that waits on the stack is waiting for Chris's review, not about to be sent (FR-051). */
const stageTag = (job: JobRow): Tag =>
  job.stage === 'notify_queued' && isNewSuggestion(job) ? ['Waiting for your review', 'orange'] : (STAGES[job.stage] ?? [words(job.stage), 'blue']);

function jobRow(job: JobRow): Cell[] {
  const closed = job.stage === 'closed';
  const { text, floor } = competition(job);
  return [
    linkCell(job.title, job.url),
    closed ? (VERDICTS[job.disposition ?? 'closed'] ?? ['Closed', 'gray']) : stageTag(job),
    scoreCell(job.score),
    payCell(job),
    numberCell(floor ?? -1, text.replace(/ proposals$/, '').replace(/^Proposals /, '')),
    postedCell(job),
    closed ? words(job.closed_reason ?? '-') : '-',
    closed && job.disposition !== 'already_applied' ? buttonCell('home_assess', 'Assess', job.id) : '-',
  ];
}

function lastDay({ found, assessed, sent, closed }: Funnel, periods: Period[], timezone: string): Block {
  const hour = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', hour: 'numeric' });
  return beside(
    'Last 24 hours',
    barChart('Jobs by the time they were found', periods.map((p) => hour.format(p.start).replace(', ', ' ')), [
      { name: 'Found', values: periods.map((p) => p.found) },
      { name: 'Assessed in full', values: periods.map((p) => p.assessed) },
      { name: 'Sent to you', values: periods.map((p) => p.sent) },
    ]),
    table([
      ['What happened', 'Jobs'],
      ['Found', [String(found), 'blue']],
      ['Assessed in full', [String(assessed), 'blue']],
      ['Sent to you', [String(sent), sent > 0 ? 'green' : 'gray']],
      ...closed.map((c): Cell[] => [`Not sent: ${words(c.reason)}`, [String(c.n), 'gray']]),
    ]),
  );
}

function proposalsFold(proposals: HomeData['proposals'], followed: number): Block {
  const opened = proposals.filter((p) => p.client_viewed).length;
  return fold('outbox_tray', 'Your newest proposals', [[`${followed} followed`, 'blue'], [`${opened} of these ${proposals.length} opened`, opened > 0 ? 'green' : 'gray']], [
    table([
      ['Job', 'Status', 'Client', 'Proposals opened', 'Submitted', 'Boost'],
      ...proposals.map((p): Cell[] => [
        linkCell(p.job_title, proposalUrl(p.proposal_id)),
        [p.status, p.status === 'Hired' ? 'green' : p.status.startsWith('Declined') ? 'gray' : 'blue'],
        p.client_viewed ? ['Opened yours', 'green'] : ['Not opened yet', 'gray'],
        p.state?.proposals_total ? `${p.state.proposals_opened ?? 0} of ${p.state.proposals_total}` : 'unknown',
        p.submitted_at ? ago(p.submitted_at) : 'unknown',
        p.boosted ? ['Boosted', 'purple'] : ['None', 'gray'],
      ]),
    ]),
  ]);
}

/** The app's Home tab: whether it runs, what needs an answer, the jobs it pulled, and what became of them. */
export function homeBlocks(data: HomeData): Block[] {
  const { at, state, waiting, list, jobs, total } = data;
  const level = pauseLevel(state.paused);
  const urgent = waiting.filter((w) => w.urgency === 'now').length;
  const moving = state.stages.filter((s) => !['awaiting_user', 'preview_ready', 'submitted'].includes(s.stage)).reduce((sum, s) => sum + s.n, 0);
  // New jobs held by a pause of suggestions wait, and so do those on the stack; nothing works on them.
  const working = moving - (state.paused.includes('suggestions') ? state.new_queued : state.stack);
  const option = (value: JobList) => ({ text: plain(LISTS[value]), value });
  const shown = sortableTable(`home_jobs:${list}`, LISTS[list], ['Job', 'Result', 'Score', 'Pay', 'Proposals', 'Posted', 'Why', 'Again'], jobs.map(jobRow));
  return [
    tags([
      PAUSE_TAGS[level],
      waiting.length === 0 ? ['Nothing waits for you', 'gray'] : urgent > 0 ? [`${urgent} urgent`, 'red'] : [`${waiting.length} waiting for you`, 'orange'],
      thresholdTag(state.threshold, data.timezone),
    ]),
    ...(waiting.length > 0 ? [heading(`${urgent > 0 ? '🚨' : '👉'} Waiting for you: ${waiting.length}`), waitingTable(waiting)] : []),
    context(`As of ${slackTime(at)}. The page is written anew every five minutes and when you open it, so an old time here means that the service has stopped.`),
    ...problems(state),
    actions('home_controls', [
      button('home_refresh', 'Refresh', 'refresh'),
      button('home_check', 'Look for jobs now', 'check'),
      ...PAUSE_BUTTONS[level],
      button('home_threshold', 'Change the threshold', 'threshold'),
      ...(state.threshold.until ? [button('home_threshold_reset', `Back to ${state.threshold.base}`, 'reset')] : []),
    ]),
    tiles('Numbers', [
      [
        ['Being worked on', String(working), working > 0 ? 'blue' : 'gray'],
        ['Proposals followed', String(state.proposals), 'blue'],
        ['Connects', String(state.connects ?? 'unknown'), state.connects === null ? 'gray' : state.connects < state.connects_reserve ? 'orange' : 'green'],
      ],
      [
        ...claudeTiles(state.spending),
        ['Open AI issues', String(state.open_issues), state.open_issues > 0 ? 'orange' : 'green'],
      ],
    ]),
    sourcesFold(state, data.titles),
    heading('Jobs it found'),
    actions('home_list', [{ type: 'static_select', action_id: 'home_list', options: JOB_LISTS.map(option), initial_option: option(list) }]),
    ...(jobs.length > 0
      ? [shown, context(`${shown.rows.length - 1} of ${total}. Tap a column title to sort. Assess runs the full analysis, whatever the result was before, and sends you the card.`)]
      : [section('Nothing here right now.')]),
    heading('Last 24 hours'),
    lastDay(data.funnel, data.periods, data.timezone),
    proposalsFold(data.proposals, state.proposals),
    fold('speech_balloon', 'What you can write to me', [], [section(data.help)]),
  ];
}
