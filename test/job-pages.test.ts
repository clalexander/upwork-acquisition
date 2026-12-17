// TST-008: a limit on opening job pages at Upwork never loses a job.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JobRow } from '../src/store.ts';
import { parseResult, statedWait, UpworkError } from '../src/upwork/gateway.ts';
import { Analysis } from '../src/workflows/analysis.ts';
import { JobWork } from '../src/workflows/job-work.ts';

const refusal = {
  content: [{ text: JSON.stringify({ error_code: 'PERMISSION', status: 'error', reason: "This job can't be opened right now. It may be private or invite-only, or jobs are being opened too quickly." }) }],
};

const typeOf = (opensJob: boolean) => {
  try {
    parseResult(refusal, opensJob);
  } catch (error) {
    return (error as UpworkError).type;
  }
};

test('a refused job page is a limit, and any other missing permission is a real refusal', () => {
  assert.equal(typeOf(true), 'throttled');
  assert.equal(typeOf(false), 'rejected');
});

test('a restricted account is neither a limit nor a refusal, and a stated wait is taken as it stands', () => {
  const answer = { isError: true, content: [{ text: 'Your access to search is restricted. Visit your account health hub.' }] };
  assert.throws(() => parseResult(answer), (error: UpworkError) => error.type === 'restricted' && error.retryAfterMs === 3_600_000);
  assert.deepEqual(['{"retry_after_seconds": 90}', 'Try again in 5 minutes.', 'Try again in 2 hours', 'Too many requests'].map(statedWait), [90_000, 300_000, 7_200_000, 0]);
});

async function detail(job: Partial<JobRow>, cooldown: number) {
  const seen = { calls: 0, stage: 'detail_queued', deferred: 0, alerts: 0 };
  const row = { id: '1', url: '', title: '', stage: 'detail_queued', detail: null, detail_at: null, priority: 5, ...job };
  const store = {
    waiting: async () => [row],
    job: async () => row,
    advance: async (_id: string, _from: string, to: string) => void (seen.stage = to),
    defer: async (_job: JobRow, minutes: number) => void (seen.deferred = minutes),
  };
  const upwork = {
    gate: { cooldownLeft: () => cooldown },
    call: async () => {
      seen.calls++;
      throw new UpworkError('throttled', 'refused', 120_000);
    },
  };
  const notifier = { alert: async () => void seen.alerts++ };
  await new Analysis(store as never, upwork as never, null as never, null as never, null as never, notifier as never, new JobWork()).detail();
  return seen;
}

test('while Upwork refuses, a job with its whole text goes on and other jobs wait without counting a failure', async () => {
  assert.deepEqual(await detail({ sources: ['feed', 'market:software'] }, 0), { calls: 1, stage: 'assess_queued', deferred: 0, alerts: 0 });
  assert.deepEqual(await detail({ sources: ['market:software'] }, 60_000), { calls: 0, stage: 'assess_queued', deferred: 0, alerts: 0 });
  assert.deepEqual(await detail({ sources: ['feed'] }, 0), { calls: 1, stage: 'detail_queued', deferred: 2, alerts: 0 });
  assert.equal((await detail({ sources: ['feed'] }, 5 * 3_600_000)).deferred, 10, 'a search may bring the text meanwhile');
  assert.deepEqual(await detail({ sources: ['requested'], priority: 100 }, 180_000), { calls: 0, stage: 'detail_queued', deferred: 3, alerts: 1 });
});
