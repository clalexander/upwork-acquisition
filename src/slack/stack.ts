import { headlineOf, jobUrgency, type Ask, type Urgency } from '../policy/attention.ts';
import type { Settings } from '../settings.ts';
import type { StackView } from '../workflows/review.ts';
import { pauseLevel } from '../workflows/runner.ts';
import { aboutJob, jobFacts } from './job-card.ts';
import { actions, button, context, opening, section, slackTime, table, tags, type Block, type Cell, type Tag } from './kit.ts';
import { PAUSE_BUTTONS } from './pause.ts';

/** The key of the one current message about the stack. */
export const STACK_KEY = 'stack';

const BAND = 5;
const LONGEST_BAR = 30;

/** How many jobs score in each band of five points, from the band of the best one down to that of the lowest, empty bands included. */
export function scoreBands(scores: number[]): { from: number; n: number }[] {
  if (scores.length === 0) return [];
  const band = (score: number) => Math.floor(Math.round(score) / BAND) * BAND;
  const bands = scores.map(band);
  const result: { from: number; n: number }[] = [];
  for (let from = Math.max(...bands); from >= Math.min(...bands); from -= BAND) result.push({ from, n: bands.filter((b) => b === from).length });
  return result;
}

/** The spread of the matches on the stack, as a table with a bar for each band. */
function distribution(scores: number[]): Block {
  const label = (from: number) => (from >= 100 ? '100' : `${from} to ${from + BAND - 1}`);
  return table([['Match', 'Jobs', 'Share'], ...scoreBands(scores).map(({ from, n }): Cell[] => [label(from), String(n), n > 0 ? '█'.repeat(Math.min(n, LONGEST_BAR)) : '-'])]);
}

export interface StackMessage {
  /** The line that Slack shows in a notification. */
  title: string;
  /** What it says, in plain words, for a reply in its thread and for the list of what waits. */
  text: string;
  blocks: Block[];
  urgency: Urgency;
  /** Whether it waits for Chris. */
  open: boolean;
}

/**
 * The message about the stack of suggested jobs (FR-051): how many there are, how well they match, the first one, and
 * the buttons to start the review or to pause. While a review runs it only keeps count.
 */
export function stackMessage({ session: s, jobs, first, paused }: StackView, settings: Settings): StackMessage {
  const { policy, slack } = settings;
  const level = pauseLevel(paused);
  const n = jobs.length;
  const counted = n === 1 ? '1 job' : `${n} jobs`;
  const scores = jobs.map((job) => job.score ?? 0);
  const urgent = jobs.filter((job) => jobUrgency(job, policy) === 'now').length;
  const how = `One card at a time, best match first, and each card shows the next job. A review ends after ${slack.review_timeout_minutes} minutes without an answer from you; jobs that come later then start a new one.`;
  const labels: Tag[] = [...(n > 0 ? [[`Best match ${Math.round(scores[0])}`, 'green'] satisfies Tag] : []), ...(urgent > 0 ? [[`${urgent} cannot wait`, 'red'] satisfies Tag] : [])];
  const message = (ask: Ask, body: Block[], open = false, text = ask.title): StackMessage => ({
    title: `${headlineOf(ask)}${open ? `: best match ${Math.round(scores[0])}, ${jobs[0].title}` : ''}`.slice(0, 300),
    text, blocks: [...opening(ask, labels), ...body], urgency: open ? ask.urgency : 'info', open,
  });
  const spread = n > 0 ? [distribution(scores)] : [];

  if (paused.includes('suggestions')) {
    return message({ title: 'New job suggestions are paused', urgency: 'info', icon: '⏸️' }, [
      section(n > 0 ? `${counted} ${n === 1 ? 'waits' : 'wait'} here for your review when you resume.` : 'Nothing waits for your review.'),
      ...spread,
      actions('stack_controls', PAUSE_BUTTONS[level]),
    ]);
  }
  if (s.status === 'reviewing') {
    return message({ title: `Review under way: ${s.shown} shown, ${n} left`, urgency: 'info', icon: '📋' }, [
      ...spread,
      context(how),
      actions('stack_controls', PAUSE_BUTTONS[level]),
    ]);
  }
  if (n === 0) {
    const done = s.shown > 0 ? `You went through ${s.shown === 1 ? '1 job' : `${s.shown} jobs`}. ` : '';
    return message({ title: 'Nothing left to review', urgency: 'info', icon: '✅' }, [
      section(`${done}New suggestions start a new review.`),
      actions('stack_controls', PAUSE_BUTTONS[level]),
    ]);
  }
  const again = s.status === 'ended' && s.ended === 'timeout' && s.shown > 0;
  const ended = again
    ? [context(`The review ended at ${slackTime(new Date(Date.parse(s.active_at) + slack.review_timeout_minutes * 60_000))}, after ${slack.review_timeout_minutes} minutes without an answer from you.`)]
    : [];
  return message(
    { title: `${counted} to review`, urgency: urgent > 0 ? 'now' : 'decide' },
    [
      ...spread,
      ...ended,
      section('*First up*'),
      aboutJob(jobs[0], first),
      tags(jobFacts(jobs[0], settings, first)),
      actions('stack_controls', [button('review_start', again ? 'Start again' : 'Start the review', 'start', 'primary'), ...PAUSE_BUTTONS[level]]),
      context(how),
    ],
    true,
    `${counted} to review, best match ${Math.round(scores[0])}`,
  );
}
