// TST-004: background work always leaves room for Chris's own actions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LaneGate, type Lane } from '../src/upwork/lanes.ts';
import { callGroup } from '../src/upwork/quota.ts';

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
