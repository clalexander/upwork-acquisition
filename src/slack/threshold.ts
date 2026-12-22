import { thresholdText } from '../report.ts';
import type { Settings, ThresholdState } from '../settings.ts';
import { context, modal, numberInput, readOne, section, slackDay, type Block, type FormState, type Tag } from './kit.ts';

/** Where the match threshold stands, for a message (FR-052). */
export const thresholdMessage = (state: ThresholdState): string => thresholdText(state, slackDay);

/** What a change of the threshold did, for the reply to it. */
export const thresholdChanged = (state: ThresholdState): string =>
  `✅ ${thresholdMessage(state)} Open cards, the jobs waiting for your review and recently skipped jobs are scored again within a minute.`;

/** The label on Home, which cannot hold a time that Slack writes in your timezone. */
export function thresholdTag({ value, until }: ThresholdState, timezone: string): Tag {
  if (!until) return [`Threshold ${value}`, 'gray'];
  return [`Threshold ${value} until ${until.toLocaleString('en-US', { timeZone: timezone, month: 'short', day: 'numeric', hour: 'numeric' })}`, 'yellow'];
}

/** The window for a threshold for some days. */
export const thresholdModal = (state: ThresholdState, { policy }: Settings): Block =>
  modal('threshold', 'Match threshold', '', [
    section(thresholdMessage(state)),
    context(
      `A new job is suggested when its match reaches the threshold. Jobs under ${policy.full_assessment_from.score} get only the cheap first rating, so a threshold below that lets few more through. A lasting change goes into the settings file.`,
    ),
    numberInput('value', 'Threshold', state.value, { hint: `${state.base}, the one in the settings, goes back to it now.` }),
    numberInput('days', `Back to ${state.base} after so many days`, policy.apply_threshold_revert_days, { hint: 'Whole days, 1 to 30. When that falls at night, it waits for the morning.' }),
  ], 'Set');

/** The threshold and days from the window. */
export function readThreshold(state: FormState): { value: number; days: number } {
  return { value: Number(readOne(state, 'value')), days: Number(readOne(state, 'days')) };
}

/**
 * `/upwork threshold` with nothing shows it, with "reset" goes back to the settings, and with numbers sets the threshold
 * and, if a second number follows, the days: "72", "72 5", "72 for 5 days".
 */
export function parseThreshold(argument: string): { value: number | null; days: number | null } | null {
  const words = argument.trim().toLowerCase();
  if (!words) return null;
  if (/^(reset|back|off|default)\b/.test(words)) return { value: null, days: null };
  const [value, days] = (words.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (value === undefined) throw new Error('Write the threshold as a number, for example `/upwork threshold 72 for 5 days`, or `reset`.');
  return { value, days: days ?? null };
}
