// The Claude budget: a month never costs more than it may, and a busy day still has room.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { daysLeftInMonth, nearLimit, todaysLimit } from '../src/claude/budget.ts';

test('a day may use twice an even share of what is left', () => {
  assert.equal(todaysLimit(60, 0, 30), 4);
  assert.equal(todaysLimit(60, 45, 10), 3);
  assert.equal(todaysLimit(60, 50, 1), 10, 'the last day gets the rest, not twice the rest');
  assert.equal(todaysLimit(60, 61, 5), 0);
});

test('a month in which every day reaches its limit stays within the budget', () => {
  let spent = 0;
  for (let left = 31; left > 0; left--) spent += todaysLimit(60, spent, left);
  assert.ok(spent <= 60.000001 && spent > 59, String(spent));
});

test('days left count today, also in February and December', () => {
  assert.equal(daysLeftInMonth('2026-12-15'), 17);
  assert.equal(daysLeftInMonth('2026-12-31'), 1);
  assert.equal(daysLeftInMonth('2028-02-28'), 2);
});

test('the warning comes before work stops', () => {
  const spending = { today_limit: 5, month: 20, month_budget: 60 };
  assert.ok(nearLimit({ ...spending, today: 4 }));
  assert.ok(!nearLimit({ ...spending, today: 3.9 }));
});
