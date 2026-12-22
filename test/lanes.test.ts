// TST-004: background work always leaves room for Chris's own actions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LaneGate, type Lane } from '../src/upwork/lanes.ts';
import type { Settings } from '../src/settings.ts';
import { callGroup, hourWeights, paceWait, pacedShare } from '../src/upwork/quota.ts';
import { settings } from './fixtures.ts';

const HOUR = 3_600_000;

const limits = { max_calls_per_minute: 6, background_calls_per_minute: 4, detail_calls_per_minute: 1 };

function setup() {
  const clock = { now: 1_000_000 };
  const gate = new LaneGate(() => limits, () => clock.now);
  /** Calls as often as the gate allows, without moving the clock. */
  const drain = (lane: Lane) => {
    let calls = 0;
    while (gate.delay(lane) === 0) {
      gate.record(lane);
      calls++;
    }
    return calls;
  };
  return { clock, gate, drain };
}

test('background lanes together stop below the limit, so interactive calls still go at once', () => {
  const { gate, drain } = setup();
  assert.equal(drain('detail'), 1);
  assert.equal(drain('discovery'), 3);
  assert.ok(gate.delay('account') > 0);
  assert.equal(drain('interactive'), 2);
});

test('an interactive action pauses every background lane, for at most three minutes', async () => {
  const { clock, gate } = setup();
  await gate.interactive(async () => {
    for (const lane of ['discovery', 'detail', 'account'] as const) assert.ok(gate.delay(lane) > 0, lane);
    assert.equal(gate.delay('interactive'), 0);
    clock.now += 3 * 60_000;
    assert.equal(gate.delay('discovery'), 0);
  });
  assert.equal(gate.delay('discovery'), 0);
});

test('background lanes resume when an interactive action fails', async () => {
  const { gate } = setup();
  await assert.rejects(gate.interactive(async () => Promise.reject(new Error('refused'))));
  assert.equal(gate.delay('discovery'), 0);
});

test('a throttled lane backs off alone, for longer each time, until a call succeeds', () => {
  const { clock, gate } = setup();
  assert.equal(gate.throttled('detail'), 60_000);
  assert.ok(gate.delay('detail') > 0);
  assert.equal(gate.delay('interactive'), 0);
  assert.equal(gate.delay('discovery'), 0);
  assert.equal(gate.throttled('detail'), 120_000);
  assert.equal(gate.throttled('discovery', 600_000), 600_000);
  assert.equal(gate.throttled('detail'), 3_600_000);
  clock.now += 3_600_000;
  assert.equal(gate.delay('detail'), 0);
  gate.succeeded('detail');
  assert.equal(gate.throttled('detail'), 60_000);
});

test('refused job pages stay closed across a restart, but not beyond the daily reset of Upwork (OR-010)', () => {
  const { clock, gate } = setup();
  gate.restore('detail', 4, clock.now - 1_800_000);
  assert.equal(gate.cooldownLeft('detail'), 2 * 3_600_000 - 1_800_000);
  clock.now = 23.5 * 3_600_000;
  assert.equal(gate.throttled('detail'), 1_800_000);
});

test('each call counts towards the daily limit that Upwork applies to it', () => {
  assert.deepEqual(
    [['find_jobs', 'smart_search'], ['find_jobs', 'get'], ['list_freelancer_proposals', 'get'], ['get_freelancer_dashboard', 'check'], ['manage_proposals', 'create']].map(([tool, action]) => callGroup(tool, action)),
    ['search', 'job_page', 'read', 'read', null],
  );
});

test('looks at proposals keep to a pace that lasts until midnight UTC, with more by day than at night (DEC-081)', () => {
  // 7 pm to 7 pm in New York in winter, a day from 7 am to 8 pm: hour 0 by day, hours 1 to 11 at night, 12 to 23 by day.
  const s = { ...settings, upwork: { night_pace: 0.5 } } as Settings;
  const midnight = Date.parse('2026-12-22T00:00:00Z');
  const weights = hourWeights(s, midnight + 5 * HOUR);
  assert.deepEqual(weights, [1, ...Array(11).fill(0.5), ...Array(12).fill(1)]);
  // 18.5 weighted hours share 370 reads: 20 for a day hour, 10 for a night hour.
  assert.equal(pacedShare(370, weights, midnight), 0);
  assert.equal(pacedShare(370, weights, midnight + 2 * HOUR), 30);
  assert.equal(pacedShare(370, weights, midnight + 12.5 * HOUR), 140);
  assert.ok(370 - pacedShare(370, weights, midnight + 24 * HOUR - 1) < 0.001, 'the whole share by the reset');
  assert.equal(paceWait(370, weights, 29, midnight + 2 * HOUR), 0);
  assert.equal(paceWait(370, weights, 30, midnight + 2 * HOUR), 1000, 'one more look is due right after');
  assert.equal(paceWait(370, weights, 40, midnight + 2 * HOUR), HOUR + 1000);
  assert.equal(paceWait(370, weights, 370, midnight + 2 * HOUR), 22 * HOUR, 'a used-up share waits for the reset');
});
