import { thresholdText } from '../report.ts';
import { WEEK_PARTS, type Settings, type Threshold, type Thresholds, type WeekPart } from '../settings.ts';
import { actions, alert, button, context, modal, numberInput, readOne, ROW_VALUE, section, slackDay, type Block, type FormState, type Tag } from './kit.ts';

/** Where the match thresholds stand, for a message (FR-052). */
export const thresholdMessage = (thresholds: Thresholds): string => thresholdText(thresholds, slackDay);

/** What a change of a threshold did, for the reply to it. */
export const thresholdChanged = (thresholds: Thresholds): string =>
  `✅ ${thresholdMessage(thresholds)} Open cards, the jobs waiting for your review and recently skipped jobs are scored again within a minute.`;

const title = (part: WeekPart): string => (part === 'weekend' ? 'Weekend threshold' : 'Weekday threshold');

/** The labels on Home, which cannot hold a time that Slack writes in your timezone. */
export const thresholdTags = (thresholds: Thresholds, timezone: string): Tag[] =>
  WEEK_PARTS.map((part) => {
    const { value, until } = thresholds[part];
    const end = until?.toLocaleString('en-US', { timeZone: timezone, month: 'short', day: 'numeric', hour: 'numeric' });
    return [`${title(part)} ${value}${end ? ` until ${end}` : ''}`, end ? 'yellow' : 'gray'];
  });

/** A line for each threshold from Slack while it holds. */
export const thresholdAlerts = (thresholds: Thresholds): Block[] =>
  WEEK_PARTS.flatMap((part) => {
    const { value, base, until } = thresholds[part];
    return until ? [alert('info', `The match threshold on ${part}s is ${value} instead of ${base} until ${slackDay(until)}, then it goes back by itself.`)] : [];
  });

/** A button to change each threshold, and one to go back while it is from Slack. */
export const thresholdButtons = (thresholds: Thresholds): Block =>
  actions('home_thresholds', [
    ...WEEK_PARTS.map((part) => button(`home_threshold${ROW_VALUE}${part}`, `${title(part)}: ${thresholds[part].value}`, part)),
    ...WEEK_PARTS.filter((part) => thresholds[part].until).map((part) => button(`home_threshold_reset${ROW_VALUE}${part}`, `Back to ${thresholds[part].base} on ${part}s`, part)),
  ]);

/** The window for a threshold for some days. It carries the part of the week it is for. */
export function thresholdModal(part: WeekPart, { value, base }: Threshold, { policy, weekend }: Settings): Block {
  const { score } = part === 'weekend' ? weekend.full_assessment_from : policy.full_assessment_from;
  return modal('threshold', title(part), part, [
    section(part === 'weekend' ? 'For jobs that are assessed on Saturday and Sunday. The weekday threshold stays as it is.' : 'For jobs that are assessed from Monday to Friday. The weekend threshold stays as it is.'),
    context(
      `A new job is suggested when its match reaches the threshold. On ${part}s, jobs under ${score} get only the cheap first rating, so a threshold below that lets few more through. A lasting change goes into the settings file.`,
    ),
    numberInput('value', 'Threshold', value, { hint: `${base}, the one in the settings, goes back to it now.` }),
    numberInput('days', `Back to ${base} after so many days`, policy.apply_threshold_revert_days, { hint: `Whole days, 1 to 30, counted from the next ${part === 'weekend' ? 'weekend day' : 'weekday'}, which can be today. When that falls at night, it waits for the morning.` }),
  ], 'Set');
}

/** The threshold and days from the window. */
export function readThreshold(state: FormState): { value: number; days: number } {
  return { value: Number(readOne(state, 'value')), days: Number(readOne(state, 'days')) };
}

const partOf = (word: string): WeekPart | undefined => WEEK_PARTS.find((part) => word === part || word === `${part}s`);
const NUMBER = /^\d+(\.\d+)?$/;
const RESET_WORDS = ['reset', 'back', 'off', 'default'];
const FILLERS = ['for', 'on', 'to', 'day', 'days'];

export interface ThresholdChange {
  parts: readonly WeekPart[];
  /** Null goes back to the settings. */
  value: number | null;
  days: number | null;
}

/**
 * `/upwork threshold` with nothing shows both. A number sets one, and a second number its days: "72", "weekend 78 for 5
 * days". "reset" goes back to the settings. Without a part of the week, a number is for the one of `today` and a reset
 * for both. A word it does not know throws, because the wrong threshold could change otherwise.
 */
export function parseThreshold(argument: string, today: WeekPart): ThresholdChange | null {
  const words = argument.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const parts = [...new Set(words.flatMap((word) => partOf(word) ?? []))];
  const numbers = words.filter((word) => NUMBER.test(word)).map(Number);
  const reset = words.some((word) => RESET_WORDS.includes(word));
  const known = words.every((word) => partOf(word) || NUMBER.test(word) || RESET_WORDS.includes(word) || FILLERS.includes(word));
  if (!known || (reset ? numbers.length > 0 : numbers.length === 0 || numbers.length > 2)) {
    throw new Error('Write for example `/upwork threshold weekday 72`, `/upwork threshold weekend 78 for 5 days`, or `/upwork threshold weekend reset`.');
  }
  if (reset) return { parts: parts.length > 0 ? parts : WEEK_PARTS, value: null, days: null };
  return { parts: parts.length > 0 ? parts : [today], value: numbers[0], days: numbers[1] ?? null };
}
