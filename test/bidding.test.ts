// TST-012: a boost is worth its place, never more than the maximum, and leaves room over the bid it beats.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { suggestBid } from '../src/policy/bidding.ts';
import { settings } from './fixtures.ts';

const rules = settings.boost.bidding;
const bid = (current_top_bids: number[], max: number) => {
  const best = suggestBid({ available: true, current_top_bids, min_boost_connects: 6 }, max, rules);
  return best && [best.connects, best.place];
};

test('a bid takes the cheapest place, and a higher one only while that adds little (SUB-029)', () => {
  const cases: [number[], number, [number, number] | null][] = [
    [[500, 10], 600, [13, 2]],
    [[500, 10], 100, [13, 2]],
    [[65, 6], 200, [8, 2]],
    [[150, 93, 91, 90], 200, [99, 2]],
    [[50, 30, 25, 20], 200, [33, 2]],
    [[34, 33, 32, 31], 200, [35, 1]],
    [[257, 256, 255, 250], 300, [275, 1]],
    [[257, 256, 255, 250], 255, [255, 4]],
    [[257, 256, 255, 250], 200, null],
    [[120, 60, 20, 15], 200, [23, 3]],
  ];
  for (const [bids, max, expected] of cases) assert.deepEqual(bid(bids, max), expected, `${bids} max ${max}`);
});

test('no bid ever goes over the maximum', () => {
  for (let max = 0; max < 120; max++) for (const bids of [[], [9], [80, 40, 20, 10], [100, 99, 98, 97]]) assert.ok((bid(bids, max)?.[0] ?? 0)! <= max);
});

test('without the bids, the price that Upwork names counts', () => {
  assert.deepEqual(suggestBid({ available: true, recommended_connects: 30 }, 80, rules), { connects: 30, place: null });
  assert.equal(suggestBid({ available: true, recommended_connects: 81 }, 80, rules), null);
});
