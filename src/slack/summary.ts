import { headlineOf } from '../policy/attention.ts';
import { pausedText, type Outstanding, type Summary } from '../report.ts';
import { cut, usd } from '../text.ts';
import { ago, bullets, context, escape, linkCell, opening, section, table, URGENCY_TAGS, type Block, type Cell } from './kit.ts';

export const OUTSTANDING_HEADER = ['What', 'Job', 'How urgent', 'Since'];
/** One thing that waits for Chris: what to do, by default linked to its message, the job, how urgent it is, and since when. */
export const outstandingRow = (i: Outstanding & { url: string }, what: Cell = linkCell(i.ask, i.url)): Cell[] => [what, cut(i.title, 100), URGENCY_TAGS[i.urgency], ago(i.since)];

/** What waits for Chris, most urgent first, each with the link to its message. */
export function outstandingTable(items: (Outstanding & { url: string })[]): Block {
  return table([OUTSTANDING_HEADER, ...items.map((i) => outstandingRow(i))]);
}

/** The message that Chris gets once or twice a day: first what waits for them, then what happened. */
export function summaryBlocks({ funnel, changes, state, hours }: Summary, items: (Outstanding & { url: string })[]): Block[] {
  const urgent = items.some((i) => i.urgency === 'now');
  const n = items.length;
  const ask = n > 0
    ? { title: `${n} ${n === 1 ? 'thing waits' : 'things wait'} for you`, urgency: urgent ? 'now' as const : 'decide' as const }
    : { title: 'Summary: nothing waits for you', urgency: 'info' as const, icon: '☕' };
  const { spending } = state;
  return [
    ...opening(ask, [[`${funnel.found} jobs found`, 'blue'], [`${funnel.sent} sent to you`, 'blue'], [`${state.proposals} proposals followed`, 'blue'], [`${state.connects ?? 'unknown'} Connects`, 'gray']]),
    ...(n > 0 ? [outstandingTable(items)] : []),
    section(`*Your proposals, last ${hours} hours*\n${changes.length > 0 ? bullets(changes.map((c) => `${c.job_title}: ${c.status}${c.client_viewed ? ', opened by the client' : ''}`)) : 'No changes.'}`),
    section(`*Jobs, last 24 hours*\n${bullets([
      `Found ${funnel.found}, assessed ${funnel.assessed}, sent to you ${funnel.sent}${funnel.minutes === null ? '' : `, typically ${Math.round(funnel.minutes)} min after discovery`}`,
      ...(funnel.closed.length > 0 ? [`Not sent: ${funnel.closed.map((c) => `${c.reason} (${c.n})`).join(', ')}`] : []),
    ])}`),
    context([
      pausedText(state.paused) ? `⏸️ Paused: ${pausedText(state.paused)}` : '🟢 Running',
      ...(spending ? [`Claude ${usd(spending.today)} of ${usd(spending.today_limit)} today, ${usd(spending.month)} of ${usd(spending.month_budget)} this month`] : []),
      ...(state.open_issues > 0 ? [`${state.open_issues} open AI issues`] : []),
      ...state.sources.filter((s) => s.last_error).map((s) => `⚠️ ${s.source}: ${escape(s.last_error!.slice(0, 120))}`),
    ].join('   ')),
  ];
}

export const summaryTitle = (items: Outstanding[]): string =>
  items.length > 0 ? `${headlineOf({ title: `${items.length} waiting for you`, urgency: items.some((i) => i.urgency === 'now') ? 'now' : 'decide' })}: ${items.map((i) => i.title).join(', ').slice(0, 150)}` : 'Summary: nothing waits for you';
