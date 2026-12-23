import { headlineOf, type Ask, type Urgency } from '../policy/attention.ts';
import { cut } from '../text.ts';
import { HOUR_MS } from '../time.ts';

/** Small builders for Slack's Block Kit, so cards read like an outline. */
export type Block = Record<string, any>;

export const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** For text of our own that may quote a client: formatting stays, mentions and links do not work. */
export const escapeText = (s: string) => s.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const words = (s: string) => s.replaceAll('_', ' ');
export const bullets = (items: string[]) => items.map((i) => `• ${escape(i)}`).join('\n');
export const slackTime = (d: Date) => `<!date^${Math.floor(d.getTime() / 1000)}^{time}|${d.toISOString()}>`;

/** A day and a time, such as "today at 2:34 PM". */
export const slackDay = (d: Date) => `<!date^${Math.floor(d.getTime() / 1000)}^{date_short_pretty} at {time}|${d.toISOString()}>`;

export function ago(d: Date, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - d.getTime()) / 60_000));
  return minutes < 90 ? `${minutes} min ago` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
}

/** How long until then, for a label. */
export function left(until: Date, now = Date.now()): string {
  const hours = Math.max(0, (until.getTime() - now) / HOUR_MS);
  return hours < 1 ? 'less than an hour' : hours < 48 ? `${Math.floor(hours)} h` : `${Math.floor(hours / 24)} days`;
}

export const plain = (text: string, max = 75) => ({ type: 'plain_text', text: cut(text, max) });
const mrkdwn = (text: string, max: number) => ({ type: 'mrkdwn', text: cut(text, max) });

export const section = (text: string): Block => ({ type: 'section', text: mrkdwn(text, 2900) });
export const context = (text: string): Block => ({ type: 'context', elements: [mrkdwn(text, 2900)] });
/** Text that must appear exactly as written, for example a cover letter. Long text takes up to three blocks. */
export const verbatim = (text: string): Block[] =>
  (text.slice(0, 8700).match(/[\s\S]{1,2900}/g) ?? ['(empty)']).map((part) => ({ type: 'section', expand: true, text: { type: 'plain_text', text: part } }));
/** Labeled values in two columns, at most ten. */
export const fields = (pairs: [string, string][]): Block => ({
  type: 'section',
  fields: pairs.slice(0, 10).map(([label, value]) => mrkdwn(`*${label}*\n${value}`, 1900)),
});

export type Color = 'gray' | 'purple' | 'blue' | 'green' | 'yellow' | 'orange' | 'red';
export type Tag = [text: string, color: Color];
const richText = (elements: Block[]): Block => ({ type: 'rich_text', elements: [{ type: 'rich_text_section', elements }] });
const tag = ([text, color]: Tag): Block => ({ type: 'tag', text: cut(text, 60), color });
/** Colored labels in one row. */
export const tags = (items: Tag[]): Block => richText(items.flatMap((item, i) => [...(i > 0 ? [{ type: 'text', text: '  ' }] : []), tag(item)]));

export const URGENCY_TAGS: Record<Urgency, Tag> = { now: ['Needs you now', 'red'], decide: ['Your decision', 'orange'], info: ['No action needed', 'gray'] };
/** The top of every message: what it wants in large type, then how urgent that is and the facts as labels. */
export const opening = (ask: Ask, facts: Tag[], label: Tag = URGENCY_TAGS[ask.urgency]): Block[] => [heading(headlineOf(ask)), tags([label, ...facts])];
/** Stands in for the buttons while a tap is being handled, so that nothing can be tapped twice. */
export const busyLine = (what: string): Block => context(`⏳ ${what}`);
/** What Chris did last, and what came of it. */
export const resultLine = (result: string | null): Block[] => (result ? [context(`↪️ ${result}`)] : []);

/** One message, and what did not fit into it, as messages for its thread. */
export interface Pages {
  main: Block[];
  more: Block[][];
}

/** Slack refuses messages with more than about 13,000 characters of blocks, a limit it does not document. */
const MESSAGE_BUDGET = 12_000;
const size = (blocks: Block[]) => JSON.stringify(blocks).length;

/** Puts as many folds between `top` and `bottom` as fit, in order, and the others into the thread. */
export function paginate(top: Block[], folds: Block[], bottom: Block[]): Pages {
  const pages: Block[][] = [[]];
  for (const block of folds) {
    const page = pages.at(-1)!;
    const fixed = pages.length === 1 ? size(top) + size(bottom) + 300 : 0;
    if (fixed + size([...page, block]) > MESSAGE_BUDGET) pages.push([block]);
    else page.push(block);
  }
  const [first, ...more] = pages;
  const titles = more.flat().map((b) => b.title.text);
  return { main: [...top, ...first, ...(titles.length > 0 ? [context(`More details in the thread: ${titles.join(', ')}`)] : []), ...bottom], more };
}

/**
 * A part of the card that opens and closes, with what matters as labels in its title. Slack allows ten blocks in it.
 * Emoji only work in the rich title: the plain one, which is the fallback, shows their names instead.
 */
export const fold = (emoji: string, title: string, labels: Tag[], blocks: Block[], open = false): Block => ({
  type: 'container',
  title: plain(title, 150),
  rich_text_title: richText([{ type: 'emoji', name: emoji }, { type: 'text', text: ` ${title}`, style: { bold: true } }, ...labels.flatMap((l) => [{ type: 'text', text: '  ' }, tag(l)])]),
  width: 'full',
  is_collapsible: true,
  default_collapsed: !open,
  child_blocks: blocks.slice(0, 10),
});

/** A cell is plain text, where emoji do not work, a colored label, or one of the special cells below. Long text is cut, because Slack limits the text of all tables together. */
export type Cell = string | Tag | { block: Block; length: number };
const rawText = (text: string) => ({ type: 'raw_text', text: cut(text || '-', 220) });
export const linkCell = (text: string, url: string): Cell => ({ block: richText([{ type: 'link', url, text: cut(text, 120) }]), length: Math.min(text.length, 120) });
/** A time of day in Chris's own time zone. */
export const timeCell = (d: Date): Cell => ({
  block: richText([{ type: 'date', timestamp: Math.floor(d.getTime() / 1000), format: '{time}', fallback: d.toISOString() }]), length: 24,
});
/** Shows `text` and sorts by `value`. */
export const numberCell = (value: number, text: string): Cell => ({ block: { type: 'raw_number', value, text }, length: text.length });
/** Only for sortable tables. */
/** Separates a row's value from the name of its button's action. */
export const ROW_VALUE = '~';
/**
 * A button in a row of a sortable table. Its action ID names the row, because Slack wants action IDs unique within a block,
 * and a table that sorts and pages its rows sent the value of another row when they were all the same (development note 15).
 * Never a link button: tapping one in a table made the Slack app crash (2026-12-18), so a link in a table is a `linkCell`.
 */
export const buttonCell = (action_id: string, text: string, value: string): Cell => ({
  block: { type: 'action_cell', element: button(`${action_id}${ROW_VALUE}${value}`, text, value), fallback: rawText('-') }, length: text.length,
});
/** Matches the buttons of `buttonCell` with this action, in every row. */
export const rowAction = (action_id: string): RegExp => new RegExp(`^${action_id}${ROW_VALUE}`);
const cell = (c: Cell): Block => (typeof c === 'string' ? rawText(c) : Array.isArray(c) ? richText([tag(c)]) : c.block);
const cellLength = (c: Cell): number => (typeof c === 'string' ? Math.min(c.length || 1, 220) : Array.isArray(c) ? c[0].length : c.length);

export const table = (rows: Cell[][]): Block => ({
  type: 'table',
  column_settings: rows[0].map(() => ({ is_wrapped: true })),
  rows: rows.slice(0, 40).map((row) => row.map(cell)),
});

/** Slack allows 20,000 characters in all tables of a page; this leaves room for the others. */
const SORTABLE_TABLE_CHARACTERS = 12_000;

/** A table that Chris can sort, filter and page through in Slack. It takes as many rows as fit. Not allowed inside a fold. */
export function sortableTable(block_id: string, caption: string, header: string[], rows: Cell[][], page_size = 10, characters = SORTABLE_TABLE_CHARACTERS): Block {
  let left = characters;
  const fitting = rows.slice(0, 200).filter((row) => (left -= row.reduce((sum, c) => sum + cellLength(c), 0)) > 0);
  return { type: 'data_table', block_id, caption, page_size, rows: [header.map(rawText), ...fitting.map((row) => row.map(cell))] };
}

/** Labeled values in a grid, three in a row at most. */
export const tiles = (label: string, rows: [name: string, ...Tag][][]): Block => ({
  type: 'layout', label, grid_lines: 'rows',
  rows: rows.map((row) => ({ items: row.map(([name, text, color]) => ({ block: richText([{ type: 'text', text: `${name}\n`, style: { bold: true } }, tag([text, color])]) })) })),
  fallback: [fields(rows.flat().map(([name, text]) => [name, text]))],
});

/** Two blocks next to each other, the first one wider; below each other on a phone. Old Slack clients see only the second. */
export const beside = (label: string, wide: Block, other: Block): Block => ({
  type: 'layout', label, rows: [{ items: [{ block: wide, width: 'wide' }, { block: other }] }], fallback: [other],
});

/** Slack allows twelve series, twenty categories, and twenty characters in each name. */
export const barChart = (title: string, categories: string[], series: { name: string; values: number[] }[]): Block => ({
  type: 'data_visualization', title: cut(title, 50),
  chart: { type: 'bar', series: series.map(({ name, values }) => ({ name, data: categories.map((label, i) => ({ label, value: values[i] })) })), axis_config: { categories } },
});

export const heading = (text: string): Block => ({ type: 'header', text: plain(text, 150) });
/** Works on the Home tab, not in messages. */
export const alert = (level: 'info' | 'warning' | 'error', text: string): Block => ({ type: 'alert', level, text: mrkdwn(text, 200) });

export const button = (action_id: string, text: string, value: string, style?: 'primary' | 'danger'): Block => ({
  type: 'button', action_id, text: plain(text), value, ...(style ? { style } : {}),
});
export const link = (text: string, url: string): Block => ({ type: 'button', action_id: 'open_link', text: plain(text), url });
/** One box to tick, for a row of buttons. Slack sends its action on every change, with `selected_options` empty when it is not ticked. */
export function checkbox(action_id: string, text: string, ticked: boolean): Block {
  const option = { text: plain(text), value: 'on' };
  return { type: 'checkboxes', action_id, options: [option], ...(ticked ? { initial_options: [option] } : {}) };
}
export const actions = (block_id: string, elements: Block[]): Block => ({ type: 'actions', block_id: block_id.slice(0, 255), elements });
export const divider: Block = { type: 'divider' };

export interface Option {
  value: string;
  text: string;
}
const option = (o: Option) => ({ text: plain(o.text), value: o.value });

/** Inputs all use the action ID "value", so a form is read by block ID alone. */
const input = (block_id: string, label: string, element: Block, hint?: string, optional = true): Block => ({
  type: 'input', block_id, optional, label: plain(label, 2000), ...(hint ? { hint: plain(hint, 2000) } : {}), element: { action_id: 'value', ...element },
});

/** The longest text Slack puts into an input. */
export const MAX_INPUT = 3000;

interface TextOptions {
  multiline?: boolean;
  hint?: string;
  optional?: boolean;
}
export const textInput = (id: string, label: string, initial = '', { multiline = false, hint, optional = true }: TextOptions = {}): Block =>
  input(id, label, { type: 'plain_text_input', multiline, ...(initial ? { initial_value: initial.slice(0, MAX_INPUT) } : {}) }, hint, optional);

export const numberInput = (id: string, label: string, initial: number | null, { decimals = false, hint }: { decimals?: boolean; hint?: string } = {}): Block =>
  input(id, label, { type: 'number_input', is_decimal_allowed: decimals, min_value: '0', ...(initial === null ? {} : { initial_value: String(initial) }) }, hint);

function choice(type: 'radio_buttons' | 'static_select', id: string, label: string, options: Option[], initial: string | null, hint?: string): Block {
  const chosen = options.find((o) => o.value === initial);
  return input(id, label, { type, options: options.slice(0, 100).map(option), ...(chosen ? { initial_option: option(chosen) } : {}) }, hint);
}

export const select = (id: string, label: string, options: Option[], initial: string | null): Block => choice('static_select', id, label, options, initial);

/** Radio buttons for a few options, a menu for more. */
export const chooseOne = (id: string, label: string, options: Option[], initial: string | null, hint?: string): Block =>
  choice(options.length <= 5 ? 'radio_buttons' : 'static_select', id, label, options, initial, hint);

/** Checkboxes up to Slack's limit of ten, a menu for more. */
export function chooseMany(id: string, label: string, options: Option[], initial: string[], hint?: string): Block {
  const chosen = options.filter((o) => initial.includes(o.value)).map(option);
  const type = options.length <= 10 ? 'checkboxes' : 'multi_static_select';
  return input(id, label, { type, options: options.slice(0, 100).map(option), ...(chosen.length > 0 ? { initial_options: chosen } : {}) }, hint);
}

/** What Slack sends for the inputs of a message or a modal. */
export type FormState = Record<
  string,
  Record<string, { value?: string | null; selected_option?: { value: string } | null; selected_options?: { value: string }[] }>
>;

/** One input as text, undefined when Slack did not send it. */
export function readOne(state: FormState, id: string): string | undefined {
  const v = state[id]?.value;
  return v && (v.selected_option?.value ?? v.value ?? '').trim();
}

export const readMany = (state: FormState, id: string): string[] | undefined => state[id]?.value?.selected_options?.map((o) => o.value);

export function modal(callback_id: string, title: string, metadata: string, blocks: Block[], submit = 'Save'): Block {
  return { type: 'modal', callback_id, private_metadata: metadata, title: plain(title, 24), submit: plain(submit), close: plain('Cancel'), blocks };
}
