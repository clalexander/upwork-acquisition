import { thresholdText } from '../report.ts';
import { daysProblem, thresholdProblem, WEEK_PARTS, type Settings, type Thresholds, type WeekPart } from '../settings.ts';
import { actions, alert, button, chooseMany, context, heading, modal, numberInput, readMany, readOne, section, slackDay, table, type Block, type Cell, type FormState } from './kit.ts';

/** Where the match thresholds stand, for a message (FR-052). */
export const thresholdMessage = (thresholds: Thresholds): string => thresholdText(thresholds, slackDay);

/** The reply to a change. `at_once` says whether it changed what is in force now. */
export const thresholdChanged = (thresholds: Thresholds, at_once: boolean): string =>
  `✅ ${thresholdMessage(thresholds)}${at_once ? ' Open cards, the jobs waiting for your review and recently skipped jobs are scored again within a minute.' : ''}`;

/** A line at the top of Home while a temporary threshold holds. */
export const temporaryAlert = ({ standard, temporary }: Thresholds): Block[] =>
  temporary ? [alert('info', `The match threshold is ${temporary.value} every day until ${slackDay(temporary.until)}, then ${standard.weekday} on weekdays and ${standard.weekend} on weekends.`)] : [];

/** Among the main buttons of Home, because it is for passing reasons such as a holiday. */
export const temporaryButton = ({ temporary }: Thresholds): Block =>
  button('home_temporary_threshold', temporary ? `Temporary threshold: ${temporary.value}` : 'Temporary threshold', 'temporary');

const PARTS: Record<WeekPart, { name: string; days: string }> = {
  weekday: { name: 'Weekday match threshold', days: 'Monday to Friday' },
  weekend: { name: 'Weekend match threshold', days: 'Saturday and Sunday' },
};

/** The settings on Home that Chris can change there, with one button for all of them. A new one gets a row here and an input in `settingsModal`. */
export function settingsSection({ standard, temporary }: Thresholds, timezone: string): Block[] {
  // A table cannot hold a time that Slack writes in Chris's timezone.
  const end = temporary?.until.toLocaleString('en-US', { timeZone: timezone, month: 'short', day: 'numeric', hour: 'numeric' });
  return [
    heading('Settings'),
    table([
      ['Setting', 'Applies on', 'Value', 'In force now'],
      ...WEEK_PARTS.map((part): Cell[] => [
        PARTS[part].name,
        PARTS[part].days,
        [String(standard[part]), 'blue'],
        temporary ? [`${temporary.value} until ${end}`, 'yellow'] : [String(standard[part]), 'green'],
      ]),
    ]),
    actions('home_settings', [button('home_settings', 'Change settings', 'settings')]),
  ];
}

/** The window for a threshold for some days, and to end it early. */
export function temporaryModal({ standard, temporary }: Thresholds, { policy, weekend }: Settings): Block {
  return modal('temporary_threshold', 'Temporary threshold', '', [
    section(`For a holiday, a busy week or anything else that passes. It holds on every day of the week. Then the standard thresholds come back by themselves: *${standard.weekday}* on weekdays and *${standard.weekend}* on weekends.`),
    context(
      `A new job is suggested when its match reaches the threshold. Jobs under ${policy.full_assessment_from.score} on weekdays and ${weekend.full_assessment_from.score} on weekends get only the cheap first rating, so a threshold below that lets few more through.`,
    ),
    numberInput('value', 'Threshold for now', temporary?.value ?? null),
    numberInput('days', 'For how many days', policy.apply_threshold_revert_days, { hint: 'Whole days, 1 to 30, counted from now. When it would end at night, it waits for the morning.' }),
    ...(temporary ? [chooseMany('end', 'Or end it', [{ value: 'now', text: `Go back to ${standard.weekday} and ${standard.weekend} now` }], [])] : []),
  ], 'Set');
}

/** The window for the settings that stay until Chris changes them again. */
export function settingsModal({ standard, temporary }: Thresholds): Block {
  return modal('settings', 'Settings', '', [
    section('These stay until you change them again. A new job is suggested when its match reaches the threshold of the day on which it is assessed.'),
    ...(temporary ? [context(`The temporary threshold of ${temporary.value} holds until ${slackDay(temporary.until)}. What you change here counts from then on.`)] : []),
    ...WEEK_PARTS.map((part) => numberInput(part, PARTS[part].name, standard[part], { hint: `${PARTS[part].days}, 1 to 100.` })),
  ]);
}

/** What a window asks for, or what is wrong with it by input. */
export type FormResult<T> = { type: 'valid'; input: T } | { type: 'invalid'; errors: Record<string, string> };

function checked<T>(input: T, problems: Record<string, string | null>): FormResult<T> {
  const errors = Object.fromEntries(Object.entries(problems).filter((entry): entry is [string, string] => entry[1] !== null));
  return Object.keys(errors).length > 0 ? { type: 'invalid', errors } : { type: 'valid', input };
}

export interface TemporaryChange {
  /** Null ends it. */
  value: number | null;
  /** Null for the days of the settings. */
  days: number | null;
}

export function readTemporary(state: FormState): FormResult<TemporaryChange> {
  if (readMany(state, 'end')?.includes('now')) return checked({ value: null, days: null }, {});
  const [value, days] = [Number(readOne(state, 'value')), Number(readOne(state, 'days'))];
  return checked({ value, days }, { value: thresholdProblem(value), days: daysProblem(days) });
}

export function readSettings(state: FormState): FormResult<Record<WeekPart, number>> {
  const [weekday, weekend] = [Number(readOne(state, 'weekday')), Number(readOne(state, 'weekend'))];
  return checked({ weekday, weekend }, { weekday: thresholdProblem(weekday), weekend: thresholdProblem(weekend) });
}

const NUMBER = /^\d+(\.\d+)?$/;
const RESET_WORDS = ['reset', 'back', 'off', 'default'];
const FILLERS = ['for', 'on', 'to', 'day', 'days'];

export type ThresholdCommand = { type: 'show' } | ({ type: 'temporary' } & TemporaryChange) | { type: 'standard'; values: Partial<Record<WeekPart, number>> };

/**
 * `/upwork threshold` with nothing shows them. A number is a temporary threshold and a second one its days: "80", "80 for
 * 5 days"; "reset" ends it. A part of the week with a number is a standard one, which stays: "weekend 78". Anything else
 * throws, because the wrong one could change otherwise.
 */
export function parseThreshold(argument: string): ThresholdCommand {
  const words = argument.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { type: 'show' };
  const parts = WEEK_PARTS.filter((part) => words.some((word) => word === part || word === `${part}s`));
  const numbers = words.filter((word) => NUMBER.test(word)).map(Number);
  const reset = words.some((word) => RESET_WORDS.includes(word));
  const known = words.every((word) => parts.some((part) => word === part || word === `${part}s`) || NUMBER.test(word) || RESET_WORDS.includes(word) || FILLERS.includes(word));
  if (known && parts.length === 0) {
    if (reset && numbers.length === 0) return { type: 'temporary', value: null, days: null };
    if (!reset && (numbers.length === 1 || numbers.length === 2)) return { type: 'temporary', value: numbers[0], days: numbers[1] ?? null };
  }
  if (known && parts.length === 1 && !reset && numbers.length === 1) return { type: 'standard', values: { [parts[0]]: numbers[0] } };
  throw new Error('Write `/upwork threshold 80 for 5 days` for a temporary threshold on every day, `/upwork threshold reset` to end it, or `/upwork threshold weekend 78` or `weekday 72` to change a standard one, which stays.');
}
