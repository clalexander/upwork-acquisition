import { DURATIONS, type Question } from '../claude/schemas.ts';
import type { Evidence } from '../policy/library.ts';
import { BOOST_TIMINGS, type BoostTiming, type Strategy } from '../policy/strategy.ts';
import type { AssessmentRow, DraftRow, JobRow } from '../store.ts';
import type { DraftEdit, JobChanges } from '../workflows/job-actions.ts';
import {
  actions, button, chooseMany, chooseOne, cut, fold, numberInput, readMany, readOne, select, textInput, words, type Block, type FormState, type Option,
} from './kit.ts';

export const TIMING_LABELS: Record<BoostTiming, string> = {
  never: 'No boost',
  when_eligible: 'Boost when submitting',
  when_client_active: 'Boost when the client is active',
};
const BY_STRATEGY = 'strategy';
const INTEREST = ['1, barely', '2', '3, normal', '4', '5, very much'];
const MAX_HIGHLIGHTS = 4;

export interface FormData {
  job: JobRow;
  assessment: AssessmentRow;
  draft: DraftRow;
  strategies: Strategy[];
  evidence: Evidence[];
}

/** Versions are part of every block ID: a new draft starts with fresh inputs, and an old form is never misread. */
const formId = ({ assessment, draft }: FormData, name: string) => `f:${assessment.version}.${draft.version}:${name}`;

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
function highlights({ evidence, draft }: FormData): Option[] {
  const chosen = draft.output.highlight_evidence_ids;
  return evidence
    .filter((e) => e.portfolio_project_id ?? e.work_history_id ?? e.certificate_id)
    .sort((a, b) => Number(chosen.includes(b.id)) - Number(chosen.includes(a.id)))
    .map((e) => ({ value: e.id, text: e.title }));
}

const milestoneText = (draft: DraftRow) => draft.output.terms.milestones.map((m) => `${m.amount} | ${m.description}`).join('\n');

/** The parts of the card that Chris fills in. Each save button sends all of them. */
export function formBlocks(data: FormData): Block[] {
  const { job, draft, strategies } = data;
  const id = (name: string) => formId(data, name);
  const save = (place: string, text: string) => actions(`save:${place}:${job.id}`, [button('save_card', text, job.id, 'primary')]);
  const { terms, boost_connects } = draft.output;
  const hourly = terms.contract_type === 'hourly';
  const questions = questionsOf(data);
  const attachable = highlights(data);
  return [
    fold(
      'raised_hand',
      questions.length > 0 ? 'Questions for you' : 'Add a fact',
      questions.length > 0 ? [[String(questions.length), 'orange']] : [],
      [
        ...questions.map((q, i) => questionInput(id(`q${i}`), q)),
        textInput(id('facts'), questions.length > 0 ? 'Anything else the assessment should know' : 'What should the assessment know?', '', {
          multiline: true, hint: 'Answers start a new assessment and a new draft.',
        }),
        save('answers', 'Send answers'),
      ],
      questions.length > 0,
    ),
    fold('dollar', 'Change the terms', [], [
      numberInput(id('amount'), hourly ? 'Hourly rate (USD)' : 'Total price (USD)', terms.amount, { decimals: true }),
      numberInput(id('hours'), 'Realistic total hours', terms.hours.base),
      select(id('duration'), 'Duration', DURATIONS.map((value) => ({ value, text: words(value) })), terms.duration),
      ...(hourly ? [] : [textInput(id('milestones'), 'Milestones, one per line: amount | description', milestoneText(draft), { multiline: true })]),
      chooseOne(
        id('timing'),
        'Boost',
        [
          { value: BY_STRATEGY, text: `As the strategy says: ${TIMING_LABELS[draft.strategy_snapshot.bidding.boost].toLowerCase()}` },
          ...BOOST_TIMINGS.map((value) => ({ value, text: TIMING_LABELS[value] })),
        ],
        job.boost_timing ?? BY_STRATEGY,
      ),
      numberInput(id('boost'), 'Boost Connects', boost_connects, { hint: 'Empty uses the live bids, within the limit.' }),
      save('terms', 'Save terms'),
    ]),
    fold('pencil2', 'Change the approach', [], [
      ...(strategies.length > 0
        ? [select(id('strategy'), 'Strategy', strategies.map((s) => ({ value: s.id, text: draft.applicable_strategy_ids.includes(s.id) ? s.name : `${s.name} (not matched)` })), draft.strategy_id)]
        : []),
      ...(attachable.length > 0 ? [chooseMany(id('highlights'), `Highlights to attach, at most ${MAX_HIGHLIGHTS}`, attachable, draft.output.highlight_evidence_ids)] : []),
      select(id('interest'), 'How much do you want this job?', INTEREST.map((text, i) => ({ value: String(i + 1), text })), String(job.interest_level)),
      textInput(id('instruction'), 'What should change in the draft, or what do you want to ask?', '', { multiline: true, hint: 'A reply in the thread does the same.' }),
      save('approach', 'Save changes'),
    ]),
  ];
}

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
function readEdit(state: FormState, data: FormData): DraftEdit {
  const { draft } = data;
  const { terms, boost_connects, highlight_evidence_ids } = draft.output;
  const read = (name: string) => readOne(state, formId(data, name));
  const edit: DraftEdit = {};

  const amount = read('amount');
  if (amount !== undefined && Number(amount) !== terms.amount) edit.amount = aboveZero(amount, 'price');
  const hours = read('hours');
  if (hours !== undefined && Number(hours) !== terms.hours.base) edit.hours = aboveZero(hours, 'number of hours');
  const duration = DURATIONS.find((d) => d === read('duration'));
  if (duration && duration !== terms.duration) edit.duration = duration;
  const milestones = read('milestones');
  if (milestones !== undefined && milestones !== milestoneText(draft).trim()) edit.milestones = readMilestones(milestones);
  const boost = read('boost');
  if (boost !== undefined && (boost ? Number(boost) : null) !== boost_connects) edit.boost_connects = boost ? Number(boost) : null;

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
    throw new Error('This card has been updated since. Use the newest version of it.');
  }
  const strategy = read('strategy');
  const interest = Number(read('interest') || job.interest_level);
  const choice = read('timing');
  const timing = choice ? (BOOST_TIMINGS.find((t) => t === choice) ?? null) : job.boost_timing;
  return {
    answers: questionsOf(data).map((q, i) => ({ question: q.question, answer: answerTo(state, formId(data, `q${i}`), q) })).filter((a) => a.answer),
    facts: read('facts') ?? '',
    instruction: read('instruction') ?? '',
    edit: readEdit(state, data),
    ...(strategy && strategy !== draft.strategy_id ? { strategy_id: strategy } : {}),
    ...(interest !== job.interest_level ? { interest_level: interest } : {}),
    ...(timing !== job.boost_timing ? { boost_timing: timing } : {}),
  };
}
