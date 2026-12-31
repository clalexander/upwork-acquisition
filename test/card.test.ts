// TST-006: what Chris fills in on a card is read as meant, and a card keeps to Slack's limits.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jobStep, jobUrgency } from '../src/policy/attention.ts';
import { answersModal, changeModal, readForm } from '../src/slack/card-form.ts';
import { cardTitle, jobCard, type CardData } from '../src/slack/job-card.ts';
import type { Block, FormState } from '../src/slack/kit.ts';
import { sampleCard } from '../src/slack/sample.ts';
import { Store, type JobRow } from '../src/store.ts';
import { Analysis } from '../src/workflows/analysis.ts';
import { Discovery } from '../src/workflows/discovery.ts';
import { applyEdit, JobActions, type JobChanges } from '../src/workflows/job-actions.ts';
import { JobWork } from '../src/workflows/job-work.ts';
import { jobStore, settings } from './fixtures.ts';

const data = sampleCard(settings);
const messages = (d: CardData): Block[][] => {
  const { main, more } = jobCard(d);
  return [main, ...more];
};
const inside = (b: Block): Block[] => [b, ...(b.child_blocks ?? []).flatMap(inside)];
const inputs = (changeModal(data).blocks as Block[]).filter((b) => b.type === 'input');

/** What Slack sends back when nothing was touched: every input with its initial value. */
function untouched(): FormState {
  return Object.fromEntries(
    inputs.map(({ block_id, element: e }) => [
      block_id,
      { value: { value: e.initial_value ?? null, selected_option: e.initial_option ?? null, selected_options: e.initial_options ?? [] } },
    ]),
  );
}
const idOf = (name: string) => inputs.find((b) => b.block_id.endsWith(`:${name}`))!.block_id as string;
const NOTHING: JobChanges = { answers: [], facts: '', instruction: '', edit: {} };

test('an untouched window changes nothing', () => {
  assert.deepEqual(readForm(untouched(), data), NOTHING);
});

const rows = (d: CardData) => jobCard(d).main.filter((b) => b.type === 'actions').map((b) => b.elements.map((e: Block) => e.action_id).filter((id: string) => id !== 'open_link'));
const at = (patch: Partial<CardData['job']>, rest: Partial<CardData> = {}): CardData => ({ ...data, ...rest, job: { ...data.job, ...patch } });

test('a card asks one thing at a time, with one row of buttons and no form (LOOP-015)', () => {
  assert.deepEqual(rows(data), [['answer', 'change', 'skip']]);
  assert.deepEqual(rows(at({ answered: true })), [['prepare', 'change', 'skip']]);
  const worse = { ...data.assessment, version: 2, score: 64 };
  assert.deepEqual(rows(at({ answered: true, disposition: 'skip' }, { assessment: worse, previous: data.assessment })), [['skip', 'write', 'keep_draft']]);
  assert.deepEqual(rows(at({ disposition: 'skip' }, { draft: undefined })), [['skip', 'write']]);
  // Until Chris wants a proposal there is none, so there is nothing to change or prepare yet (DEC-062).
  assert.deepEqual(rows({ ...data, draft: undefined }), [['answer', 'skip']]);
  assert.deepEqual(rows(at({ answered: true }, { draft: undefined })), [['write', 'skip']]);
  assert.deepEqual(rows(at({ stage: 'closed', disposition: 'skip' })), [['reopen']]);
  for (const stage of ['assess_queued', 'draft_queued', 'revise_queued', 'preview_pending'] as const) assert.deepEqual(rows(at({ stage })), [['stop', 'skip']]);
  assert.deepEqual(rows({ ...data, busy: 'You chose *Skip*' }), []);
  assert.equal(messages(data).flat().flatMap(inside).filter((b) => b.type === 'input').length, 0);
});

const titles = (d: CardData) => messages(d).flat().filter((b) => b.type === 'container').map((b) => b.title.text as string);
const foldText = (d: CardData, title: string) => JSON.stringify(messages(d).flat().find((b) => b.title?.text === title));

test('what the client gets stands apart from what is only for Chris (FR-035)', () => {
  const ready = at({ answered: true });
  assert.deepEqual(titles(ready).slice(0, 3), ['What the client gets', 'Only for you', 'Why this approach']);
  const { approach, fit_rationale, notes_for_chris, cover_letter, screening_answers } = data.draft.output;
  for (const own of [fit_rationale, approach.price_position, notes_for_chris]) assert.ok(!foldText(ready, 'What the client gets').includes(own));
  assert.ok(foldText(ready, 'What the client gets').includes(screening_answers[0].answer));
  // At the second step it shows the request that Submit confirms, not the newest draft.
  const preview = { type: 'proposal', preview_id: 'p', terms_hash: 'h', connects_base: 8, connects_boost: 0, expires_at: new Date(), details: { params: { charged_amount: 95, cover_letter: 'The confirmed letter', portfolio_project_ids: ['1'] }, balance: 100, boost: null, notes: [] } };
  const submit = foldText(at({ stage: 'preview_ready' }, { preview: preview as never }), 'What the client gets');
  // The button names both things that it approves (DEC-089).
  const confirm = JSON.stringify(jobCard(at({ stage: 'preview_ready', boost_max: 60 }, { preview: preview as never })).main);
  assert.ok(confirm.includes('Submit for 8 Connects, boost later for up to 60') && confirm.includes('p|h|60'));
  assert.ok(['The confirmed letter', '$95/h', 'Sample highlight: platform rescue'].every((x) => submit.includes(x)) && !submit.includes(cover_letter.slice(0, 40)));
});

test('a job whose page was never read offers to paste its questions next to Prepare (DEC-073)', () => {
  const unread = at({ answered: true, detail: null, pasted_page: null });
  assert.deepEqual(rows(unread), [['prepare', 'paste_page', 'change', 'skip']]);
  assert.deepEqual(rows(at({ answered: true, detail: null, pasted_page: { questions: [], at: '' } })), [['prepare', 'change', 'skip']]);
});

test('the card of an invitation has the button that prepares the answer, and shows what the client wrote (SUB-022)', () => {
  const invited = at({ answered: true, invitation_uid: 'i', invitation_letter: 'Can we talk next week?' });
  assert.deepEqual(rows(invited), [['prepare', 'change', 'skip']]);
  assert.match(cardTitle(invited), /You are invited\. Answer the client\?/);
  assert.ok(foldText(invited, 'Invitation').includes('Can we talk next week?'));
  // Upwork takes no highlights with the answer to an invitation.
  assert.ok(!foldText(invited, 'What the client gets').includes('Sample highlight'));
  assert.deepEqual(rows(at({ answered: true, invitation_uid: 'i', detail: null })), [['prepare', 'paste_page', 'change', 'skip']]);
});

test('a failed submission asks to send it by hand (SUB-023)', () => {
  const failed = at({ answered: true, submit_failure: { at: new Date().toISOString(), error: 'x', trace_id: 't', verified: true } });
  assert.deepEqual(rows(failed), [['prepare', 'change', 'skip']]);
  assert.match(cardTitle(failed), /^🚨 Upwork failed to send it/);
});

test('only what cannot wait is marked as urgent', () => {
  const now = Date.now();
  const hours = (n: number) => new Date(now - n * 3_600_000);
  const job = { ...data.job, invitation_uid: null, score: 75 };
  const few = { ...job, summary: { ...job.summary, proposals_count: 3 } };
  assert.equal(jobUrgency({ ...few, published_at: hours(0.5) }, settings.policy, now), 'now');
  assert.equal(jobUrgency({ ...few, published_at: hours(2) }, settings.policy, now), 'decide');
  assert.equal(jobUrgency({ ...job, score: 85, published_at: hours(2) }, settings.policy, now), 'now');
  assert.equal(jobUrgency({ ...job, invitation_uid: 'i', published_at: hours(30) }, settings.policy, now), 'now');
  assert.equal(jobUrgency({ ...few, disposition: 'skip', published_at: hours(0.5) }, settings.policy, now), 'decide');
  assert.match(cardTitle(at({ published_at: hours(30) })), /^👉 /);
});

test('the windows keep to what Slack accepts', () => {
  for (const view of [answersModal(data), changeModal(data)]) {
    assert.ok(view.title.text.length <= 24);
    assert.ok(view.blocks.length <= 100);
    const ids = view.blocks.map((b: Block) => b.block_id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length);
  }
});

test('every kind of input is read: text, radio buttons, checkboxes, menus and numbers', () => {
  const state = untouched();
  const pick = (name: string, value: object) => Object.assign(state[idOf(name)].value, value);
  pick('q0', { selected_option: { value: '0' } });
  pick('q2', { selected_options: [{ value: '0' }, { value: '2' }] });
  pick('q3', { value: ' The order platform ' });
  pick('amount', { value: '140' });
  pick('boost_max', { value: '150' });
  pick('highlights', { selected_options: [{ value: 'E1' }, { value: 'E2' }] });
  pick('interest', { selected_option: { value: '5' } });
  pick('instruction', { value: 'Shorter' });
  pick('letter', { value: 'A new letter' });
  pick('answer0', { value: 'A new answer' });
  const changes = readForm(state, data);
  assert.deepEqual(changes.answers.map((a) => a.answer), ['Yes', 'A before and after chart, A written case study', 'The order platform']);
  assert.deepEqual(changes.edit, {
    cover_letter: 'A new letter',
    screening_answers: [{ question: 'Describe a similar system you made faster.', answer: 'A new answer' }],
    amount: 140, highlight_evidence_ids: ['E1', 'E2'],
  });
  assert.equal(changes.boost_max, 150);
  assert.equal(changes.interest_level, 5);
  assert.equal(changes.instruction, 'Shorter');
});

test('a window opened on an older version of the proposal, or a price of zero, is refused', () => {
  assert.throws(() => readForm(untouched(), { ...data, draft: { ...data.draft, version: 2 } }), /updated since/);
  const state = untouched();
  state[idOf('amount')].value.value = '0';
  assert.throws(() => readForm(state, data), /above zero/);
});

test('an edit changes only what it names', () => {
  const edited = applyEdit(data.draft.output, { hours: 200 });
  assert.deepEqual(edited.terms.hours, { low: 60, base: 200, high: 200 });
  assert.equal(edited.terms.amount, data.draft.output.terms.amount);
  assert.equal(edited.cover_letter, data.draft.output.cover_letter);
});

test('answers, an instruction and plain edits each go to the earliest step that needs them', async () => {
  const run = async (changes: Partial<JobChanges>) => {
    const { job, moves, messages, store } = jobStore();
    let edits = 0;
    const actions = new JobActions({ ...store, draft: async () => data.draft } as never, { card: async () => {} } as never, 'U', { saveEdit: async () => void edits++ }, new JobWork());
    await actions.respond('1', { ...NOTHING, ...changes });
    return { log: [...(edits ? ['edit'] : []), ...moves, ...messages.map((m) => m.author)], facts: job.facts };
  };
  assert.deepEqual((await run({ edit: { amount: 140 } })).log, ['edit', 'notify_queued']);
  assert.deepEqual((await run({ instruction: 'Shorter', edit: { amount: 140 } })).log, ['edit', 'revise_queued', 'chris']);
  assert.deepEqual((await run({ strategy_id: 'x' })).log, ['draft_queued']);
  const answered = await run({ answers: [{ question: 'Used it?', answer: 'Yes' }], edit: { amount: 140 }, instruction: 'Shorter' });
  assert.deepEqual(answered.log, ['edit', 'assess_queued']);
  assert.equal(answered.facts.length, 3);
  await assert.rejects(run({}), /Nothing/);
});

test('however long the job is, no message breaks a limit that makes Slack refuse it', () => {
  const long = 'A long sentence about the work that has to be done. '.repeat(400);
  const output = { ...data.draft.output, cover_letter: long.slice(0, 5000) };
  const all = messages({ ...data, draft: { ...data.draft, output }, job: { ...data.job, detail: { ...data.job.detail!, description: long } } });
  assert.ok(all.length > 1);
  for (const message of all) {
    assert.ok(JSON.stringify(message).length <= 13_000);
    assert.ok(message.length <= 50);
    for (const b of message.flatMap(inside)) {
      assert.ok((b.child_blocks ?? []).length <= 10);
      assert.ok((b.text?.text ?? '').length <= 3000);
    }
    const ids = message.flatMap(inside).map((b) => b.block_id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length);
  }
  const [main] = all;
  assert.ok(main.flatMap((b) => b.elements ?? []).some((e: Block) => e.action_id === 'answer'));
});

test('a weak job is skipped without asking, unless Chris did something with it (LOOP-016)', async () => {
  const assess = async (known: Partial<JobRow>, acted = false) => {
    const { job, store: known_job } = jobStore({ stage: 'assess_queued', priority: 5, ...known });
    const low = { ...data.assessment.output, ratings: { ...data.assessment.output.ratings, evidence: { rating: 1, why: 'none' } } };
    let cards = 0;
    const store = {
      ...known_job,
      sql: async () => (acted ? [{}] : []),
      chrisDecides: Store.prototype.chrisDecides,
      suggestedCompetition: async () => null,
      assessment: async () => data.assessment,
      saveAssessment: async () => {},
    };
    const claude = { ask: async () => ({ value: low, trace: {} }) };
    await new Analysis(store as never, null as never, claude as never, { assess: '' } as never, { current: settings, version: 1 } as never, { card: async () => void cards++ } as never, new JobWork()).assess();
    return [job.stage, cards];
  };
  assert.deepEqual(await assess({}), ['closed', 0]);
  // A job with a card shows there that it is being assessed, and then the result.
  assert.deepEqual(await assess({ notified_at: new Date() }), ['closed', 2]);
  assert.deepEqual(await assess({ notified_at: new Date() }, true), ['notify_queued', 1]);
  assert.deepEqual(await assess({ priority: 100 }), ['notify_queued', 0]);
});

test('what Chris confirmed about a job supports a claim, but only when they confirmed something', () => {
  const output = { ...data.draft.output, claim_audit: [{ claim: 'Built this before', evidence_id: 'facts_confirmed_by_chris', level: 'L0' }] };
  const analysis = new Analysis(null as never, null as never, null as never, { evidenceIds: new Set(), weeklyHours: null, links: [] } as never, { current: settings, version: 1 } as never, null as never, new JobWork());
  const unknown = (facts: string[]) => analysis['problems']({ ...data.job, facts }, output as never, [data.draft.strategy_snapshot], data.assessment).filter((p) => p.includes('evidence ID')).length;
  assert.deepEqual([unknown(['Built this before']), unknown([])], [0, 1]);
});

test('a suggestion comes without a letter until Chris asks for one (DEC-062)', async () => {
  const assess = async (known: Partial<JobRow>) => {
    const { job, store: known_job } = jobStore({ stage: 'assess_queued', priority: 100, ...known });
    const store = { ...known_job, suggestedCompetition: async () => null, assessment: async () => data.assessment, saveAssessment: async () => {} };
    const claude = { ask: async () => ({ value: data.assessment.output, trace: {} }) };
    await new Analysis(store as never, null as never, claude as never, { assess: '' } as never, { current: settings, version: 1 } as never, { card: async () => {} } as never, new JobWork()).assess();
    return job.stage;
  };
  assert.equal(await assess({ wants_letter: false }), 'notify_queued');
  assert.equal(await assess({ wants_letter: true }), 'draft_queued');
  const { job, moves, store } = jobStore({ wants_letter: false });
  const actions = new JobActions({ ...store, draft: async () => undefined } as never, { card: async () => {} } as never, 'U', null as never, new JobWork());
  await actions.discuss('1', 'Mention the audit');
  assert.deepEqual([moves, job.wants_letter, job.facts.length], [['draft_queued'], true, 1]);
  // The window with the questions also works before there is a proposal.
  const empty = { ...data, draft: undefined };
  const state = Object.fromEntries((answersModal(empty).blocks as Block[]).filter((b) => b.type === 'input').map((b) => [b.block_id, { value: { value: null, selected_option: null, selected_options: [] } }]));
  assert.deepEqual(readForm(state as never, empty), NOTHING);
});

test('a job set aside comes back as it was when the client invites Chris, and one that was never assessed is analyzed (LOOP-018)', async () => {
  const invite = async (assessment: unknown) => {
    const { job, store: known_job } = jobStore({ stage: 'awaiting_user', is_private: true });
    const store = { ...known_job, assessment: async () => assessment, sql: async () => [] };
    assert.equal(jobStep(job, data.assessment, data.draft), 'set_aside');
    await new JobActions(store as never, { card: async () => {} } as never, 'U', null as never, new JobWork()).setAside('1');
    assert.deepEqual([job.stage, job.disposition], ['closed', 'invitation_only']);
    const answers: Record<string, unknown> = { check: { data: { invitations: { count: 1 } } }, invitations: { data: { invitations: [{ id: 'i', jobPosting: { id: '1' }, invitationLetter: '<untrusted_participant_content>\nHi\n</untrusted_participant_content>' }] } } };
    await new Discovery(store as never, { call: async (_: string, __: string, action: string) => answers[action] } as never, null as never).account();
    return job;
  };
  const back = await invite(data.assessment);
  assert.deepEqual([back.stage, back.disposition, back.closed_reason, back.is_private, back.invitation_letter], ['notify_queued', 'conditional_apply', null, false, 'Hi']);
  assert.equal(jobStep({ ...back, stage: 'awaiting_user', answered: true }, data.assessment, data.draft), 'reply');
  assert.equal((await invite(undefined)).stage, 'detail_queued');
});

test('reopening brings a job back as it was, with its draft and without another assessment (LOOP-007)', async () => {
  const reopen = async (assessment: unknown, draft: unknown) => {
    const { job, store: known_job } = jobStore({ stage: 'closed', closed_reason: 'score below the threshold', disposition: 'skip' });
    const store = { ...known_job, applicationForJob: async () => undefined, assessment: async () => assessment, draft: async () => draft };
    await new JobActions(store as never, { card: async () => {} } as never, 'U', null as never, new JobWork()).reopen('1');
    return job;
  };
  const back = await reopen(data.assessment, data.draft);
  assert.deepEqual([back.stage, back.disposition, back.closed_reason], ['awaiting_user', 'conditional_apply', null]);
  assert.equal((await reopen(undefined, undefined)).stage, 'detail_queued');
});
