// TST-005: client activity is noticed once, and a boost is offered only while it can help.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boostMaximum } from '../src/policy/money.ts';
import { activeSince, boostClosed, boostRefusal, boostState, boostWaits, clientIsActive, detectEvents, nextLook, taskEnded } from '../src/policy/proposals.ts';
import { createdAt, type ProposalState } from '../src/upwork/parse.ts';
import { placeNews } from '../src/policy/attention.ts';
import { jobIdIn } from '../src/workflows/job-actions.ts';
import { settings } from './fixtures.ts';

const NOW = Date.parse('2026-01-10T12:00:00Z');
const HOUR = 3_600_000;
const state = (patch: Partial<ProposalState> = {}): ProposalState => ({
  status: 'Submitted', viewed: false, proposals_total: 30, proposals_opened: 0, shortlisted: 0, messaged: 0,
  invites_sent: 0, interviewing: 0, offered: 0, hired: 0, job_open: true, computed_at: null, ...patch,
});
const types = (a: ProposalState | null, b: ProposalState) => detectEvents(a, b).map((e) => e.type);

test('only changes since the last look are events, and the first look is a baseline (MON-001)', () => {
  assert.deepEqual(types(null, state({ proposals_opened: 5 })), []);
  assert.deepEqual(types(state({ proposals_opened: 5 }), state({ proposals_opened: 5, proposals_total: 40 })), []);
  assert.deepEqual(types(state(), state({ proposals_opened: 4, messaged: 1 })), ['client_reading', 'client_messaging']);
  assert.deepEqual(types(state({ proposals_opened: null }), state({ proposals_opened: 4 })), []);
  assert.deepEqual(types(state(), state({ viewed: true, status: 'Declined', job_open: false })), ['proposal_viewed', 'job_closed', 'status_changed']);
});

test('only reading and messaging mean an active client (MON-002)', () => {
  for (const patch of [{ proposals_opened: 1 }, { messaged: 1 }]) assert.equal(clientIsActive(detectEvents(state(), state(patch))), true);
  for (const patch of [{ shortlisted: 10 }, { invites_sent: 30 }, { interviewing: 2 }, { hired: 1 }, { proposals_total: 90 }]) {
    assert.equal(clientIsActive(detectEvents(state(), state(patch))), false);
  }
});

test('no boost without client activity that was seen, and seen recently (MON-010)', () => {
  const look = (hours: number, patch: Partial<ProposalState> = {}) => ({ state: state(patch), observed_at: new Date(NOW - hours * HOUR) });
  const waits = (...looks: ReturnType<typeof look>[]) => boostWaits({ active_since: activeSince(looks) }, 24, NOW);
  assert.match(waits()!, /not seen this client/);
  assert.match(waits(look(1, { proposals_opened: 9 }))!, /not seen this client/, 'what happened before the first look has no time');
  assert.match(waits(look(1, { shortlisted: 10 }), look(2))!, /not seen this client/);
  assert.equal(waits(look(1, { proposals_opened: 9 }), look(2)), null);
  assert.equal(waits(look(1, { messaged: 1 }), look(20, { messaged: 1 }), look(21)), null);
  assert.match(waits(look(1, { proposals_opened: 9 }), look(29, { proposals_opened: 9 }), look(30))!, /last 24 hours/);
  assert.match(waits(look(1, { proposals_opened: 9 }), look(30))!, /last 24 hours/, 'a long gap between looks is not fresh activity');
});

test('a boost is closed once it cannot help any more (MON-003)', () => {
  const p = { boosted: false, posted_at: new Date(NOW - 24 * HOUR), refusal: null, balance: 500, active_since: new Date(NOW - HOUR) };
  assert.equal(boostClosed(p, state(), NOW), null);
  assert.ok(boostClosed({ ...p, boosted: true }, state(), NOW));
  assert.ok(boostClosed({ ...p, posted_at: new Date(NOW - 169 * HOUR) }, state(), NOW));
  for (const patch of [{ viewed: true }, { hired: 1 }, { job_open: false }, { status: 'Declined' }]) assert.ok(boostClosed(p, state(patch), NOW));
});

test("Upwork's refusals are read, and a price out of reach stops the suggestion (MON-007)", () => {
  const priced = boostRefusal('Boosting is not available for this job, so boost_connects was not submitted. The 4 paid slots on this job are held by bids of [61 60 58 55] connects, so taking one needs at least 56. You can bid 250 at most.', NOW)!;
  assert.deepEqual([priced.needed, priced.affordable], [56, 250]);
  assert.equal(boostRefusal('Boosting is not available for this job.', NOW)!.needed, null);
  assert.equal(boostRefusal('The proposal was not found.', NOW), null);

  const p = { boosted: false, posted_at: new Date(NOW - 24 * HOUR), refusal: priced, balance: 250, active_since: new Date(NOW - HOUR) };
  assert.equal(boostState(p, state(), 80, 24, NOW).too_dear, null);
  assert.match(boostState(p, state(), 40, 24, NOW).too_dear!, /limit for this job is 40/);
  assert.match(boostState({ ...p, balance: 50 }, state(), 80, 24, NOW).too_dear!, /you have 50/);
  assert.equal(boostState({ ...p, refusal: { ...priced, needed: null } }, state(), 80, 24, NOW).closed, 'Upwork does not offer a boost for this job');
});

test('the same news never comes twice, and an answered boost is not suggested again (MON-008)', () => {
  const now = (purpose: 'boost' | 'wait' | 'stop_following', status: 'open' | 'done') => ({ purpose, status });
  assert.equal(placeNews(undefined, 'boost'), 'new');
  assert.equal(placeNews(now('boost', 'open'), 'boost'), 'update');
  assert.equal(placeNews(now('boost', 'done'), 'boost'), 'none');
  assert.equal(placeNews({ ...now('boost', 'done'), content: { lapsed: true } }, 'boost'), 'new');
  assert.equal(placeNews(now('boost', 'open'), 'wait'), 'reply');
  assert.equal(placeNews(now('boost', 'open'), 'answer_offer'), 'new');
  assert.equal(placeNews(now('stop_following', 'done'), 'stop_following'), 'none');
});

test('a task about a proposal ends when Upwork shows nothing to act on (MON-011)', () => {
  const at = (label: string, status: string) => ({ status: label, payload: { status: { status, status_label: label } } });
  const [inContact, offer, declined] = [at('Invitation accepted', 'Activated'), at('Some label', 'Offered'), at('Declined by client', 'Declined')];
  assert.ok(taskEnded('answer_offer', inContact), 'a client who only wrote is followed in the conversation');
  assert.equal(taskEnded('answer_offer', offer), null);
  assert.ok(taskEnded('answer_offer', declined));
  for (const purpose of ['prepare_for_call', 'consider_withdrawing'] as const) {
    assert.deepEqual([inContact, offer, declined].map((a) => taskEnded(purpose, a) !== null), [false, false, true]);
  }
  for (const purpose of ['boost', 'wait', 'stop_following'] as const) assert.equal(taskEnded(purpose, declined), null);
});

test('the number of a job says when it was posted', () => {
  const posted = Date.parse('2026-01-09T08:00:00Z');
  const id = String((BigInt(posted) - 1288834974657n) << 22n);
  assert.equal(createdAt(id)?.getTime(), posted);
  assert.equal(createdAt('sample'), null);
});

test('fresh proposals are read hourly, less often when many share the looks, older ones rarely (MON-004, DEC-081)', () => {
  const monitor = { fresh_days: 7, fresh_minutes: 60, older_minutes: 720, max_age_days: 30, looks_per_day: 400 };
  const minutes = (submitted: number, fresh = 5) => Math.round((nextLook(new Date(NOW - submitted), monitor, fresh, NOW).getTime() - NOW) / 60_000);
  assert.equal(minutes(HOUR), 60);
  assert.equal(minutes(8 * 24 * HOUR), 720);
  assert.equal(minutes(HOUR, 25), 90);
});

test("Chris's maximum for a boost wins over the strategy, and an unscored job gets the lowest limit", () => {
  const never = { boost: 'never', share_of_ceiling: 0 } as const;
  const job = { score: 90, interest_level: 3, boost_max: null, auto_boost: null, invitation_uid: null };
  const later = { boost: 'when_client_active', share_of_ceiling: 1 } as const;
  assert.equal(boostMaximum(job, never, 500, 0, settings), 0);
  assert.equal(boostMaximum(job, later, 500, 0, settings), 80);
  assert.equal(boostMaximum({ ...job, boost_max: 150 }, never, 500, 0, settings), 150);
  assert.equal(boostMaximum({ ...job, boost_max: 0 }, later, 500, 0, settings), 0);
  assert.equal(boostMaximum({ ...job, score: null }, later, 500, 0, settings), 20);
  assert.equal(boostMaximum(job, later, 100, 0, settings), 0);
  assert.equal(boostMaximum({ ...job, invitation_uid: 'i' }, later, 500, 0, settings), 0);
});

test('the job number is found in any form Chris may paste', () => {
  for (const text of ['https://www.upwork.com/jobs/~021234567890123456789?x=1', '<https://www.upwork.com/jobs/Some-Title_~021234567890123456789/>', '1234567890123456789']) {
    assert.equal(jobIdIn(text), '1234567890123456789');
  }
  assert.equal(jobIdIn('the Shopify one'), null);
});
