import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreBands } from '../src/slack/stack.ts';
import { sampleCard } from '../src/slack/sample.ts';
import { isNewSuggestion, type JobRow, type Stage } from '../src/store.ts';
import { Review, type StackView } from '../src/workflows/review.ts';
import { settings } from './fixtures.ts';

/** Stored values, such as what is paused, and suggested jobs with the rules of the real store about the stack. */
function world(timeoutMinutes = 30) {
  const values: Record<string, unknown> = {};
  const sql = Object.assign(
    async (strings: TemplateStringsArray, ...args: unknown[]) => {
      const text = strings.join('?');
      if (text.includes('select value from app_value')) return String(args[0]) in values ? [{ value: values[String(args[0])] }] : [];
      if (text.includes('insert into app_value')) values[String(args[0])] = args[1];
      return [];
    },
    { json: (value: unknown) => value },
  );
  const jobs = new Map<string, JobRow>();
  const add = (id: string, score: number) => jobs.set(id, { ...sampleCard(settings).job, id, score, stage: 'notify_queued', priority: 5, notified_at: null, retry_at: null });
  const store = {
    sql,
    stack: async () => [...jobs.values()].filter((j) => j.stage === 'notify_queued' && isNewSuggestion(j)).sort((a, b) => b.score! - a.score!),
    assessment: async () => undefined,
    advance: async (id: string, from: Stage, to: Stage, patch: Partial<JobRow>) => {
      const job = jobs.get(id);
      if (job?.stage !== from) return false;
      Object.assign(job, patch, { stage: to });
      return true;
    },
  };
  const seen = { shown: [] as string[], cards: [] as string[], messages: [] as { fresh: boolean; status: string; jobs: number }[] };
  const notifier = {
    ready: async (id: string) => void seen.shown.push(id),
    card: async (id: string) => void seen.cards.push(id),
    stack: async ({ session, jobs: stack }: StackView, fresh: boolean) => void seen.messages.push({ fresh, status: session.status, jobs: stack.length }),
  };
  const current = { ...settings, slack: { quiet_start_hour: 0, quiet_end_hour: 0, summary_hours: [8], review_timeout_minutes: timeoutMinutes } };
  const review = new Review(store as never, { current, version: 1 } as never, notifier as never);
  return { review, add, values, seen, last: () => seen.messages.at(-1) };
}

test('a review shows one suggested job at a time, best match first, with the next one on its card (FR-051)', async () => {
  const { review, add, seen, last } = world();
  for (const [id, score] of [['a', 75], ['b', 90], ['c', 80]] as const) add(id, score);
  await review.tick();
  assert.deepEqual(last(), { fresh: true, status: 'offered', jobs: 3 });

  await review.start();
  assert.deepEqual(seen.shown, ['b']);
  assert.equal((await review.peek('b'))?.next?.id, 'c');
  assert.equal(await review.peek('c'), null, 'only the card being reviewed shows the next job');

  await review.decided('b');
  assert.deepEqual(seen.shown, ['b', 'c'], 'a decision brings the next job');
  assert.ok(seen.cards.includes('b') && (await review.peek('b')) === null, 'the card before no longer shows the next job');

  await review.setAdvance(false);
  await review.decided('c');
  assert.deepEqual(seen.shown, ['b', 'c'], 'without the tick, a decision leaves Chris on the card');
  await review.next('c');
  assert.deepEqual(seen.shown, ['b', 'c', 'a']);
  assert.equal((await review.peek('a'))?.next, null);

  await review.next('a');
  assert.deepEqual(last(), { fresh: false, status: 'ended', jobs: 0 });
  add('d', 72);
  await review.tick();
  assert.deepEqual(last(), { fresh: true, status: 'offered', jobs: 1 }, 'a new job after the end starts a new review');
});

test('a review ends without an answer from Chris or with a pause, and only new jobs start the next one (FR-051)', async () => {
  const { review, add, values, seen, last } = world(0.0005);
  add('a', 80);
  add('b', 75);
  await review.tick();
  await review.start();
  await new Promise((resolve) => setTimeout(resolve, 60));
  await review.tick();
  assert.equal(last()?.status, 'ended');
  assert.equal(seen.cards.at(-1), 'a', 'the card loses the next job');
  await review.tick();
  assert.equal(seen.messages.filter((m) => m.fresh).length, 1, 'the same jobs start no new review');

  values.paused_workflows = ['suggestions'];
  add('c', 85);
  await review.tick();
  assert.equal(seen.messages.filter((m) => m.fresh).length, 1, 'nothing is offered while suggestions are paused');
  assert.match((await review.start()) ?? '', /paused/);
});

test('the spread of matches comes in bands of five, gaps included', () => {
  assert.deepEqual(scoreBands([86, 71, 72.6, 84]), [{ from: 85, n: 1 }, { from: 80, n: 1 }, { from: 75, n: 0 }, { from: 70, n: 2 }]);
  assert.deepEqual(scoreBands([]), []);
});
