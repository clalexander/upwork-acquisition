// TST-006: what Chris fills in on a card is read as meant, and a card keeps to Slack's limits.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readForm } from '../src/slack/card-form.ts';
import { jobCard, type CardData } from '../src/slack/job-card.ts';
import type { Block, FormState } from '../src/slack/kit.ts';
import { sampleCard } from '../src/slack/sample.ts';
import { applyEdit, JobActions, type JobChanges } from '../src/workflows/job-actions.ts';
import { settings } from './fixtures.ts';

const data = sampleCard(settings);
const messages = (d: CardData): Block[][] => {
  const { main, more } = jobCard(d);
  return [main, ...more];
};
const inside = (b: Block): Block[] => [b, ...(b.child_blocks ?? []).flatMap(inside)];
const inputs = messages(data).flat().flatMap(inside).filter((b) => b.type === 'input');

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

test('an untouched card changes nothing', () => {
  assert.deepEqual(readForm(untouched(), data), NOTHING);
});

test('every kind of input is read: text, radio buttons, checkboxes, menus and numbers', () => {
  const state = untouched();
  const pick = (name: string, value: object) => Object.assign(state[idOf(name)].value, value);
  pick('q0', { selected_option: { value: '0' } });
  pick('q2', { selected_options: [{ value: '0' }, { value: '2' }] });
  pick('q3', { value: ' The order platform ' });
  pick('amount', { value: '140' });
  pick('boost', { value: '25' });
  pick('timing', { selected_option: { value: 'when_client_active' } });
  pick('highlights', { selected_options: [{ value: 'E1' }, { value: 'E2' }] });
  pick('interest', { selected_option: { value: '5' } });
  pick('instruction', { value: 'Shorter' });
  const changes = readForm(state, data);
  assert.deepEqual(changes.answers.map((a) => a.answer), ['Yes', 'A before and after chart, A written case study', 'The order platform']);
  assert.deepEqual(changes.edit, { amount: 140, boost_connects: 25, highlight_evidence_ids: ['E1', 'E2'] });
  assert.equal(changes.boost_timing, 'when_client_active');
  assert.equal(changes.interest_level, 5);
  assert.equal(changes.instruction, 'Shorter');
});

test('a form from an older version of the card, or a price of zero, is refused', () => {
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
    const log: string[] = [];
    const job = { ...data.job };
    const store = {
      job: async () => job,
      draft: async () => data.draft,
      recordAction: async () => {},
      cancelPreviews: async () => {},
      patch: async () => void log.push('patch'),
      advance: async (_: string, __: unknown, to: typeof job.stage, patch: { facts?: string[] }) => {
        log.push(to);
        Object.assign(job, patch, { stage: to });
        return true;
      },
      sql: async () => void log.push('message'),
    };
    const drafts = { saveEdit: async () => void log.push('edit') };
    const actions = new JobActions(store as never, { card: async () => {} } as never, 'U', drafts);
    await actions.respond('sample', { ...NOTHING, ...changes });
    return { log, facts: job.facts };
  };
  assert.deepEqual((await run({ edit: { amount: 140 } })).log, ['edit', 'notify_queued']);
  assert.deepEqual((await run({ instruction: 'Shorter', edit: { amount: 140 } })).log, ['edit', 'revise_queued', 'message']);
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
  assert.ok(main.flatMap((b) => b.elements ?? []).some((e: Block) => e.action_id === 'prepare'));
});
