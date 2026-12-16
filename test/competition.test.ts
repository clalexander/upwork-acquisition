// TST-009: the competition curve, and what Chris says while a job is being worked on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heldRating, proposalsOnArrival, rateCompetition } from '../src/policy/competition.ts';
import { sampleCard } from '../src/slack/sample.ts';
import { mergeSummary, type JobRow, type Stage } from '../src/store.ts';
import { JobActions } from '../src/workflows/job-actions.ts';
import { settings } from './fixtures.ts';

const rules = settings.policy.competition;
const now = Date.parse('2026-01-10T12:00:00Z');
const sample = sampleCard(settings).job;

/** A job of this age in hours whose number of proposals was read `counted` hours ago. */
function seen(age: number, proposals_count: number | null, { counted = 0, ...more }: Partial<JobRow> & { counted?: number } = {}) {
  const at = (hours: number) => new Date(now - hours * 3_600_000);
  return { ...sample, published_at: at(age), last_seen_at: at(counted), summary: { ...sample.summary, proposals_count, proposals_tier: null }, ...more };
}
const rate = (...args: Parameters<typeof seen>) => rateCompetition(seen(...args), rules, now).rating;

test('competition falls in a smooth curve over proposals and age', () => {
  for (const age of [0.1, 1, 10]) {
    const ratings = [0, 10, 40, 100, 300, 1000].map((n) => rate(age, n));
    for (const [i, r] of ratings.entries()) assert.ok(r >= 0 && r <= 5 && (i === 0 || r < ratings[i - 1]), `${age} h: ${ratings}`);
  }
  const older = [1, 6, 24, 48].map((age) => rate(age, 20));
  assert.deepEqual(older, [...older].sort((a, b) => b - a));
  assert.ok(Math.abs(rate(0, rules.half_at_proposals * 20) - 0) < 0.5, 'hopeless crowds rate near zero');
});

test('a new job is rated for the crowd that is still to come, so a burst of proposals costs little', () => {
  const first = seen(0.04, 0);
  assert.ok(proposalsOnArrival(first, rules, now) >= 10, '"0 proposals" after two minutes says nothing');
  assert.ok(rate(0.04, 0) < 5);
  assert.ok(rate(0.04, 0) - rate(0.2, 40) < 2, 'forty proposals within minutes');
  assert.ok(proposalsOnArrival(seen(12, 0), rules, now) < 10, 'none after half a day is a quiet job');
  const stale = proposalsOnArrival(seen(0.5, 0, { counted: 0.46 }), rules, now);
  assert.ok(stale > proposalsOnArrival(seen(0.5, 0), rules, now), 'an old count is not taken for the current one');
});

test('unknown numbers and invitations are rated without a guess against the job', () => {
  assert.ok(rate(1, null) > 3);
  assert.ok(rateCompetition({ ...seen(1, null), published_at: null }, rules, now).rating > 3);
  assert.equal(rate(20, 500, { invitation_uid: 'x' }), 5);
  const range = { ...seen(5, null), summary: { ...sample.summary, proposals_count: null, proposals_tier: '20_to_50' as const } };
  assert.match(rateCompetition(range, rules, now).why, /At least 20 proposals/);
});

test('more proposals since the card never lower the rating that a job was suggested with', () => {
  const later = rateCompetition(seen(0.5, 70), rules, now);
  assert.equal(heldRating(later, 4.6).rating, 4.6);
  assert.equal(heldRating(later, 4.6).proposals, 70);
  assert.equal(heldRating(later, 1).rating, later.rating);
  assert.equal(heldRating(later, null).rating, later.rating);
});

test('a range from the feed replaces a count only when it shows that the count is old', () => {
  const merged = (count: number | null, tier: '5_to_10' | '15_to_20' | '20_to_50') =>
    mergeSummary({ ...sample.summary, proposals_count: count, proposals_tier: null }, { ...sample.summary, proposals_count: null, proposals_tier: tier });
  assert.deepEqual([merged(0, '15_to_20').proposals_count, merged(0, '15_to_20').proposals_tier], [null, '15_to_20']);
  assert.deepEqual([merged(55, '20_to_50').proposals_count, merged(55, '20_to_50').proposals_tier], [55, '50_plus']);
  assert.equal(merged(null, '5_to_10').proposals_tier, '5_to_10');
});

test('what Chris says while a job is being worked on is taken in, not refused (LOOP-019)', async () => {
  const run = async (stage: Stage, act: (jobs: JobActions) => Promise<string>) => {
    const job = { ...sample, stage, facts: [] as string[] };
    const store = {
      job: async () => job,
      draft: async () => undefined,
      recordAction: async () => {},
      cancelPreviews: async () => {},
      patch: async (_: string, patch: Partial<JobRow>) => void Object.assign(job, patch),
      advance: async (_: string, from: Stage | Stage[], to: Stage, patch: Partial<JobRow>) => {
        if (![from].flat().includes(job.stage)) return false;
        Object.assign(job, patch, { stage: to });
        return true;
      },
    };
    await act(new JobActions(store as never, { card: async () => {} } as never, 'U', null as never));
    return [job.stage, job.facts.length];
  };
  const fact = (jobs: JobActions) => jobs.addFact('1', 'The client asks five questions');
  const wish = (jobs: JobActions) => jobs.discuss('1', 'Mention the closest project');
  assert.deepEqual(await run('detail_queued', fact), ['detail_queued', 1]);
  for (const stage of ['assess_queued', 'draft_queued', 'notify_queued', 'awaiting_user'] as const) assert.deepEqual(await run(stage, fact), ['assess_queued', 1], stage);
  assert.deepEqual(await run('assess_queued', wish), ['assess_queued', 1]);
  assert.deepEqual(await run('draft_queued', wish), ['draft_queued', 1]);
});
