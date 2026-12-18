// DEC-074: after 30 days a job keeps the service's own words about it, never Upwork's.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownSummary } from '../src/retention.ts';

test("a forgotten job is described by the assessment, or by the quick screen, and keeps nothing of Upwork's text", () => {
  const assessed = ownSummary({ id: '5', outcome: 'A booking app for a dental practice.', problem: 'Calls take too long.', requirements: [{ requirement: 'React Native' }], screen: null });
  assert.deepEqual([assessed.title, assessed.description, assessed.skills, assessed.budget_max, assessed.client.country], ['A booking app for a dental practice.', 'A booking app for a dental practice. Calls take too long.', ['React Native'], null, null]);
  const screened = ownSummary({ id: '6', outcome: null, problem: null, requirements: null, screen: 'A logo design, not software.' });
  assert.deepEqual([screened.title, screened.description, screened.skills], ['Job 6', 'A logo design, not software.', []]);
});
