import { headlineOf, PURPOSE_ASKS, type Ask, type Purpose } from '../policy/attention.ts';
import type { AutoBoost } from '../policy/bidding.ts';
import { taskEnded, type BoostState } from '../policy/proposals.ts';
import type { Settings } from '../settings.ts';
import type { ApplicationRow, PreviewRow } from '../store.ts';
import { jobUrl, type ProposalState } from '../upwork/parse.ts';
import type { ProposalNews } from '../workflows/notifier.ts';
import { boostChoice, proposalTags, proposalUrl } from './job-card.ts';
import { actions, busyLine, button, context, escape, escapeText, link, opening, resultLine, section, type Block, type Tag } from './kit.ts';
import { boostPreview } from './preview.ts';

/** What is stored about a news message, to draw it again after each step. */
export interface NewsContent {
  headline: string;
  about: string;
  reason: string;
  connects: number | null;
  /** What Chris did last, and what came of it. */
  result: string | null;
  /** How it ended. Takes the place of the question at the top. */
  outcome: string | null;
  /** The client went quiet before Chris answered, so the same offer may come again. */
  lapsed?: boolean;
}

export interface NewsData {
  purpose: Purpose;
  open: boolean;
  content: NewsContent;
  application: ApplicationRow;
  state: ProposalState | null;
  boost: BoostState | null;
  /** What Chris approved with the proposal. */
  auto: AutoBoost | null;
  /** The official boost preview that waits for Chris's confirmation. */
  preview: PreviewRow | undefined;
  busy?: string | undefined;
  settings: Settings;
}

const ACTIONABLE: Purpose[] = ['prepare_for_call', 'answer_offer', 'consider_withdrawing'];
/** Whether a message with this purpose waits for Chris. */
export const waitsForChris = (purpose: Purpose): boolean => purpose === 'boost' || ACTIONABLE.includes(purpose);

function newsAsk({ purpose, open, content, preview, boost }: NewsData): Ask {
  if (preview) return { title: `Boost with ${preview.connects_boost} Connects? Check and confirm`, urgency: 'now' };
  if (open && purpose === 'boost' && boost?.too_dear) return { title: 'The boost costs more than planned. Go higher?', urgency: 'now' };
  if (open || !waitsForChris(purpose)) return PURPOSE_ASKS[purpose];
  return { title: content.outcome ?? 'Done', urgency: 'info', icon: '☑️' };
}

function newsButtons(data: NewsData): Block[] {
  const { purpose, open, content, application: a, boost, auto, preview, busy, settings } = data;
  const page = link('Open the proposal', proposalUrl(a.proposal_id));
  const row = (...buttons: Block[]) => actions(`news:${a.proposal_id}`, buttons);
  if (busy) return [busyLine(busy)];
  if (preview) return [section('*Step 2 of 2.* Nothing is spent yet.'), ...boostPreview(preview, settings)];
  if (purpose === 'boost') {
    // An amount that Chris named is checked as it is, whatever was too much before.
    if (open && content.connects !== null && !boost?.closed && !boost?.waiting) {
      return [row(button('prepare_boost', `Check a boost with ${content.connects} Connects`, `${a.proposal_id}|${content.connects}`, 'primary'), button('news_dismiss', 'Not now', a.proposal_id), page)];
    }
    const { buttons, note } = boostChoice(a, boost, auto, open ? 'primary' : undefined);
    return [
      ...(note ? [context(note)] : []),
      row(...buttons, ...(open ? [button('news_dismiss', 'Not now', a.proposal_id)] : []), page),
      ...(open && buttons.some((b) => b.action_id === 'prepare_boost') ? [context('Step 1 of 2. You see the live bids and the price first. Nothing is spent by this.')] : []),
    ];
  }
  if (!ACTIONABLE.includes(purpose)) return [row(page)];
  if (open) return [row({ ...page, style: 'primary' }, button('news_done', 'Done', a.proposal_id))];
  return [row(page, ...(taskEnded(purpose, a) ? [] : [button('news_reopen', 'Not done yet', a.proposal_id)]))];
}

/** One proposal, one message: what it wants, what the job is, what happened, and the buttons for it. */
export function newsBlocks(data: NewsData): Block[] {
  const { purpose, open, content, application: a, state, boost } = data;
  const settled: Tag | undefined = waitsForChris(purpose) && !open && !data.preview ? ['Settled', 'green'] : undefined;
  return [
    ...opening(newsAsk(data), proposalTags(a, state, boost), settled),
    section(`*<${jobUrl(a.job_id)}|${escape(a.job_title)}>*${content.about ? `\n_${escape(content.about)}_` : ''}`),
    section(`*${escape(content.headline)}*\n${escapeText(content.reason)}`),
    ...resultLine(content.result),
    ...newsButtons(data),
  ];
}

export const newsTitle = (data: NewsData): string => `${headlineOf(newsAsk(data))} | ${data.application.job_title}`;

/** What a reply in the thread of a news message refers to. */
export const newsText = ({ purpose, content, application }: Pick<NewsData, 'purpose' | 'content' | 'application'>): string =>
  [`${PURPOSE_ASKS[purpose].title} "${application.job_title}"`, content.headline, content.reason, content.result].filter(Boolean).join('\n');

/** The answer to a review that Chris asked for: one line for each proposal, what needs something first. */
export function reviewBlocks(items: ProposalNews[]): Block[] {
  const rank = { now: 0, decide: 1, info: 2 };
  const sorted = [...items].sort((a, b) => rank[PURPOSE_ASKS[a.purpose].urgency] - rank[PURPOSE_ASKS[b.purpose].urgency]);
  const waiting = sorted.filter((i) => waitsForChris(i.purpose)).length;
  return [
    ...opening({ title: 'Your live proposals, reviewed', urgency: 'info', icon: '🔎' }, [[`${items.length} proposals`, 'blue']], waiting > 0 ? [`${waiting} need something from you, each in its own message`, 'orange'] : undefined),
    ...sorted.slice(0, 20).map((i) =>
      section(`${headlineOf(PURPOSE_ASKS[i.purpose])}: *<${proposalUrl(i.application.proposal_id)}|${escape(i.application.job_title)}>*\n_${escape(i.about)}_\n${escape(i.headline)}. ${escapeText(i.reason)}`),
    ),
  ];
}
