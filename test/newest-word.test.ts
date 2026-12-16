// TST-010: Chris's newest word wins, whatever the service is doing for a job at that moment.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SupersededError, type AskOptions } from '../src/claude/gateway.ts';
import { sampleCard } from '../src/slack/sample.ts';
import type { JobRow, Stage } from '../src/store.ts';
import { Analysis } from '../src/workflows/analysis.ts';
import { JobActions } from '../src/workflows/job-actions.ts';
import { JobWork } from '../src/workflows/job-work.ts';
import { jobStore, settings } from './fixtures.ts';

const { assessment, draft } = sampleCard(settings);

/** A job on which a step waits for Claude until the test lets it answer, or Chris stops it. */
function atWork(stage: Stage, more: Partial<JobRow> = {}) {
  const known = jobStore({ stage, priority: 100, ...more });
  const saved: string[] = [];
  const asked: string[] = [];
  let answer = () => {};
  const store = {
    ...known.store,
    assessment: async () => assessment,
    draft: async () => draft,
    saveDraft: async () => void saved.push('draft'),
    connectsBalance: async () => 100,
    patch: async () => {},
  };
  const claude = {
    issues: { messages: async () => [], record: async () => {} },
    ask: (step: string, _job: string, _schema: unknown, _policy: string, content: string, { signal }: AskOptions) =>
      new Promise((done, stopped) => {
        asked.push(content);
        signal!.addEventListener('abort', () => stopped(new SupersededError(step)));
        answer = () => done({ value: { type: 'answer', message: 'Here is why.', draft: null, standing_requests: [] }, trace: {} });
      }),
  };
  const notifier = { card: async () => {}, note: async () => {}, alert: async () => {} };
  const policy = { strategies: [], evidenceIds: new Set(), links: [], weeklyHours: null, write: '', assess: '' };
  const running = new JobWork();
  const analysis = new Analysis(store as never, null as never, claude as never, policy as never, { current: settings, version: 1 } as never, notifier as never, running);
  const actions = new JobActions(store as never, notifier as never, 'U', { saveEdit: async () => {} }, running);
  const settled = () => new Promise((r) => setImmediate(r));
  return { ...known, analysis, actions, saved, asked, settled, answer: () => answer() };
}

test('a second message stops the answer to the first, and both are then answered together', async () => {
  const t = atWork('awaiting_user');
  await t.actions.discuss('1', 'Make it shorter');
  const first = t.analysis.revise();
  await t.settled();
  assert.match(await t.actions.discuss('1', 'No, keep the length'), /^I stopped/);
  assert.equal(await first, true);
  assert.equal(t.job.stage, 'revise_queued');
  assert.deepEqual(t.messages.map((m) => m.author), ['chris', 'chris']);
  const second = t.analysis.revise();
  await t.settled();
  assert.match(t.asked[1], /Make it shorter[\s\S]*No, keep the length/);
  t.answer();
  await second;
  assert.deepEqual([t.job.stage, t.messages.length], ['awaiting_user', 3]);
});

test('another action on a job that is being worked on takes the place of that work', async () => {
  const cases: [string, (jobs: JobActions) => Promise<unknown>, Stage][] = [
    ['a new draft', (jobs) => jobs.redraft('1', 'other'), 'draft_queued'],
    ['a new fact', (jobs) => jobs.addFact('1', 'The client wants two people'), 'assess_queued'],
    ['skip', (jobs) => jobs.skip('1', 'not now'), 'closed'],
    ['stop', (jobs) => jobs.stop('1'), 'awaiting_user'],
  ];
  for (const [name, act, stage] of cases) {
    const t = atWork('revise_queued', { notified_at: new Date() });
    const work = t.analysis.revise();
    await t.settled();
    await act(t.actions);
    t.answer();
    assert.equal(await work, true);
    assert.deepEqual([t.job.stage, t.job.attempts, t.saved], [stage, 0, []], name);
  }
});

test('an answer that comes too late does not count, even when the request could not be stopped', async () => {
  const t = atWork('revise_queued', { notified_at: new Date() });
  const work = t.analysis.revise();
  await t.settled();
  t.job.turn++;
  t.answer();
  await work;
  assert.deepEqual([t.job.stage, t.messages], ['revise_queued', []]);
});

test('one job is never worked on twice at the same time', async () => {
  const t = atWork('revise_queued');
  const work = t.analysis.revise();
  await t.settled();
  assert.equal(await t.analysis.revise(true), false);
  t.answer();
  await work;
  assert.equal(t.asked.length, 1);
});

test('nothing can be changed while Upwork is being told to submit', async () => {
  const t = atWork('preview_ready');
  const actions = new JobActions({ ...t.store, isSubmitting: async () => true, draft: async () => draft } as never, null as never, 'U', null as never, new JobWork());
  await assert.rejects(actions.discuss('1', 'Wait'), /being submitted right now/);
  assert.equal(t.job.stage, 'preview_ready');
});
