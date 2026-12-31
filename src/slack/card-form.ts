import { DURATIONS, type Question } from '../claude/schemas.ts';
import type { Evidence } from '../policy/library.ts';
import type { LiveBoost } from '../policy/bidding.ts';
import type { Strategy } from '../policy/strategy.ts';
import type { AssessmentRow, DraftRow, JobRow } from '../store.ts';
import { cut } from '../text.ts';
import type { DraftEdit, JobChanges } from '../workflows/job-actions.ts';
import {
  chooseMany, chooseOne, context, escape, heading, MAX_INPUT, modal, numberInput, readMany, readOne, select, textInput, words, type Block, type FormState, type Option,
} from './kit.ts';

const INTEREST = ['1, barely', '2', '3, normal', '4', '5, very much'];
const MAX_HIGHLIGHTS = 4;

export interface FormData {
  job: JobRow;
  assessment: AssessmentRow;
  /** None until Chris has asked for a proposal. */
  draft: DraftRow | undefined;
  strategies: Strategy[];
  evidence: Evidence[];
}
type DraftData = FormData & { draft: DraftRow };

/** Versions are part of every block ID: a new draft starts with fresh inputs, and an old form is never misread. */
const formId = ({ assessment, draft }: FormData, name: string) => `f:${assessment.version}.${draft?.version ?? 0}:${name}`;

const questionsOf = ({ assessment }: FormData): Question[] => [...assessment.output.conditions, ...assessment.output.ai_gaps].slice(0, 8);
const optionsOf = (q: Question): string[] => (q.type === 'yes_no' ? ['Yes', 'No'] : q.type === 'text' ? [] : q.options);

/** A choice without options would be refused by Slack, so it becomes a text box. */
function questionInput(id: string, q: Question): Block {
  const options = optionsOf(q).map((text, i) => ({ text, value: String(i) }));
  const hint = q.why || undefined;
  if (options.length === 0) return textInput(id, q.question, '', { multiline: true, hint });
  return q.type === 'choose_many' ? chooseMany(id, q.question, options, [], hint) : chooseOne(id, q.question, options, null, hint);
}

function answerTo(state: FormState, id: string, q: Question): string {
  const options = optionsOf(q);
  if (options.length === 0) return readOne(state, id) ?? '';
  const picked = q.type === 'choose_many' ? (readMany(state, id) ?? []) : [readOne(state, id) ?? ''];
  return picked.filter(Boolean).map((i) => options[Number(i)]).join(', ');
}

/** Evidence that can be attached as an Upwork highlight, the chosen ones first. */
function highlights({ evidence, draft }: DraftData): Option[] {
  const chosen = draft.output.highlight_evidence_ids;
  return evidence
    .filter((e) => e.portfolio_project_id ?? e.work_history_id ?? e.certificate_id)
    .sort((a, b) => Number(chosen.includes(b.id)) - Number(chosen.includes(a.id)))
    .map((e) => ({ value: e.id, text: e.title }));
}

const milestoneText = (draft: DraftRow) => draft.output.terms.milestones.map((m) => `${m.amount} | ${m.description}`).join('\n');

const questionInputs = (data: FormData): Block[] => questionsOf(data).map((q, i) => questionInput(formId(data, `q${i}`), q));

/** The questions that come before the proposal. Sent empty, it is written without the answers, or goes on as it is. */
export const answersModal = (data: FormData): Block =>
  modal('answer', 'Questions for you', data.job.id, [
    context(`*${escape(cut(data.job.title, 150))}*\nWith answers I assess the job again and then write the proposal, which takes a few minutes. Leave everything empty to ${data.draft ? 'go on with the proposal as it is' : 'have it written without them'}.`),
    ...questionInputs(data),
    textInput(formId(data, 'facts'), 'Anything else I should know', '', { multiline: true }),
  ], 'Continue');

/** Everything about a proposal that can be changed, in one window. */
export function changeModal(data: DraftData): Block {
  const { job, draft, strategies } = data;
  const id = (name: string) => formId(data, name);
  const { terms, cover_letter, screening_answers } = draft.output;
  const hourly = terms.contract_type === 'hourly';
  const questions = questionInputs(data);
  const attachable = highlights(data);
  return modal('change', 'Change the proposal', job.id, [
    textInput(id('instruction'), 'What should be different? Or what do you want to ask?', '', { multiline: true, hint: 'In your own words; I rewrite the draft. For small changes, edit the fields below instead.' }),
    heading('Letter and answers'),
    ...(cover_letter.length > MAX_INPUT
      ? [context('The letter is too long for this window. Say above what should change.')]
      : [textInput(id('letter'), 'Cover letter', cover_letter, { multiline: true })]),
    ...screening_answers.flatMap((a, i) => (a.answer.length > MAX_INPUT ? [] : [textInput(id(`answer${i}`), a.question, a.answer, { multiline: true })])),
    heading('Terms'),
    numberInput(id('amount'), hourly ? 'Hourly rate (USD)' : 'Total price (USD)', terms.amount, { decimals: true }),
    numberInput(id('hours'), 'Realistic total hours', terms.hours.base),
    select(id('duration'), 'Duration', DURATIONS.map((value) => ({ value, text: words(value) })), terms.duration),
    ...(hourly ? [] : [textInput(id('milestones'), 'Milestones, one per line: amount | description', milestoneText(draft), { multiline: true })]),
    // Upwork boosts no answer to an invitation.
    ...(job.invitation_uid ? [] : [
      heading('Boost'),
      numberInput(id('boost_max'), 'Most Connects for the automatic boost', job.boost_max, { hint: 'I boost once the client opens or answers proposals. 0 means no boost. Empty goes by the match, as the card shows.' }),
    ]),
    heading('Approach'),
    ...(strategies.length > 0
      ? [select(id('strategy'), 'Strategy', strategies.map((s) => ({ value: s.id, text: draft.applicable_strategy_ids.includes(s.id) ? s.name : `${s.name} (not matched)` })), draft.strategy_id)]
      : []),
    ...(attachable.length > 0 ? [chooseMany(id('highlights'), `Highlights to attach, at most ${MAX_HIGHLIGHTS}`, attachable, draft.output.highlight_evidence_ids)] : []),
    select(id('interest'), 'How much do you want this job?', INTEREST.map((text, i) => ({ value: String(i + 1), text })), String(job.interest_level)),
    heading('Facts'),
    textInput(id('facts'), 'What should I know about you or the job?', '', { multiline: true, hint: 'Facts and answers start a new assessment and a new draft.' }),
    ...questions,
  ]);
}

/** The most for the automatic boost alone, which changes nothing else about the proposal. */
export const boostMaxModal = (job: JobRow, current: number): Block =>
  modal('change_boost', 'Boost maximum', job.id, [
    context(`*${escape(cut(job.title, 150))}*\nWhat it is worth to you to be seen in a boosted place. I bid what the live bids call for, never more than this, once the client opens or answers proposals. 0 means no boost.`),
    numberInput('max', 'Most Connects', current),
  ]);

/** Works out a bid from the bids that Chris sees on Upwork, when Upwork does not show them to the service. */
export const workOutBidModal = (job: JobRow, max: number | null): Block =>
  modal('work_out_bid', 'Work out a bid', job.id, [
    context('Upwork shows the top bids where you boost a proposal. Nothing is sent or spent by this.'),
    textInput('bids', 'The top bids you see', '', { optional: false, hint: 'Up to four numbers, such as 65, 6. Write 0 when there are none.' }),
    numberInput('max', 'Most Connects', max),
  ], 'Work it out');

export function readConnects(state: FormState): number {
  const max = Number(readOne(state, 'max') || NaN);
  if (!Number.isInteger(max) || max < 0) throw new Error('Enter a whole number of Connects.');
  return max;
}

export function readBids(state: FormState): LiveBoost {
  const bids = (readOne(state, 'bids') ?? '').match(/\d+/g)?.map(Number);
  if (!bids || bids.length > 4) throw new Error('Enter up to four numbers, or 0 when there are no bids.');
  return { available: true, current_top_bids: bids.filter((b) => b > 0) };
}

/** Where Chris pastes the client's questions when Upwork does not open the job page for the service (DEC-073). */
export const pastePageModal = (job: JobRow): Block =>
  modal('paste_page', "The client's questions", job.id, [
    context(`Upwork did not open <${job.url}|this job> for me. Its questions stand on the job page under the description, and under *Apply now*.`),
    textInput('questions', 'Questions, one per line', '', { multiline: true, optional: false, hint: 'Write "none" when the job asks no questions. Numbers and bullets are fine.' }),
  ], 'Prepare');

const EXCLUDE = ['nothing_else', 'this_client', 'a_keyword'];
export const skipModal = (job: JobRow): Block =>
  modal('skip', 'Skip this job', job.id, [
    textInput('reason', 'Why? (helps tune the strategy)'),
    select('exclude', 'Also never show again', EXCLUDE.filter((x) => x !== 'this_client' || job.client_id).map((value) => ({ value, text: words(value) })), 'nothing_else'),
    textInput('keyword', 'Keyword'),
  ], 'Skip');

function readMilestones(text: string): NonNullable<DraftEdit['milestones']> {
  const milestones = text.split('\n').filter((line) => line.trim()).map((line) => {
    const [amount, ...description] = line.split('|');
    return { amount: Number(amount.replace(/[$,\s]/g, '')), description: cut(description.join('|').trim(), 200) };
  });
  if (milestones.some((m) => !(m.amount > 0) || !m.description)) throw new Error('Write one milestone per line, as "amount | description".');
  return milestones;
}

function aboveZero(text: string, name: string): number {
  if (!(Number(text) > 0)) throw new Error(`The ${name} must be above zero.`);
  return Number(text);
}

const sameSet = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();

/** Only what Slack sent and what differs from the stored draft. An input that was not sent counts as unchanged. */
function readEdit(state: FormState, data: DraftData): DraftEdit {
  const { draft } = data;
  const { terms, highlight_evidence_ids, cover_letter, screening_answers } = draft.output;
  const read = (name: string) => readOne(state, formId(data, name));
  const edit: DraftEdit = {};

  const letter = read('letter');
  if (letter === '') throw new Error('The cover letter must not be empty.');
  if (letter !== undefined && letter !== cover_letter.trim()) edit.cover_letter = letter;
  const answers = screening_answers.map((a, i) => ({ ...a, answer: read(`answer${i}`) || a.answer }));
  if (answers.some((a, i) => a.answer !== screening_answers[i].answer.trim())) edit.screening_answers = answers;

  const amount = read('amount');
  if (amount !== undefined && Number(amount) !== terms.amount) edit.amount = aboveZero(amount, 'price');
  const hours = read('hours');
  if (hours !== undefined && Number(hours) !== terms.hours.base) edit.hours = aboveZero(hours, 'number of hours');
  const duration = DURATIONS.find((d) => d === read('duration'));
  if (duration && duration !== terms.duration) edit.duration = duration;
  const milestones = read('milestones');
  if (milestones !== undefined && milestones !== milestoneText(draft).trim()) edit.milestones = readMilestones(milestones);

  const chosen = readMany(state, formId(data, 'highlights'));
  if (chosen && chosen.length > MAX_HIGHLIGHTS) throw new Error(`Upwork takes at most ${MAX_HIGHLIGHTS} highlights.`);
  const attached = highlights(data).map((h) => h.value).filter((h) => highlight_evidence_ids.includes(h));
  if (chosen && !sameSet(chosen, attached)) edit.highlight_evidence_ids = chosen;
  return edit;
}

/** What Chris answered and changed. Throws when something cannot be saved as written. */
export function readForm(state: FormState, data: FormData): JobChanges {
  const { job, draft } = data;
  const read = (name: string) => readOne(state, formId(data, name));
  if (!Object.keys(state).some((key) => key.startsWith(formId(data, '')))) {
    throw new Error('The proposal has been updated since you opened this window. Close it and open it again from the card.');
  }
  const strategy = read('strategy');
  const interest = Number(read('interest') || job.interest_level);
  const most = read('boost_max');
  const boostMax = most === undefined ? job.boost_max : most === '' ? null : Number(most);
  return {
    answers: questionsOf(data).map((q, i) => ({ question: q.question, answer: answerTo(state, formId(data, `q${i}`), q) })).filter((a) => a.answer),
    facts: read('facts') ?? '',
    instruction: read('instruction') ?? '',
    edit: draft ? readEdit(state, { ...data, draft }) : {},
    ...(strategy && strategy !== draft?.strategy_id ? { strategy_id: strategy } : {}),
    ...(interest !== job.interest_level ? { interest_level: interest } : {}),
    ...(boostMax !== job.boost_max ? { boost_max: boostMax } : {}),
  };
}
