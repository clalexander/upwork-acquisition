import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pausedText } from '../src/report.ts';
import { linkCell, numberCell, sortableTable } from '../src/slack/kit.ts';
import { pauseLevel, type Pausable } from '../src/workflows/runner.ts';

test('the job list on the Home tab stays inside the limits above which Slack refuses the page', () => {
  const title = 'A job title that is as long as Upwork allows, or close to it, which happens more often than one would think';
  const rows = Array.from({ length: 300 }, (_, i) => [linkCell(title, 'https://example.com'), numberCell(i, '$60 to $100 /h'), 'commercial rated below the minimum']);
  const table = sortableTable('jobs', 'Jobs', ['Job', 'Pay', 'Why'], rows);
  const characters = JSON.stringify(table.rows).match(/"text":"[^"]*"/g)!.reduce((sum, t) => sum + t.length - '"text":""'.length, 0);
  assert.ok(table.rows.length > 50 && table.rows.length <= 201, `${table.rows.length} rows`);
  assert.ok(characters < 20_000, `${characters} characters`);
});

test('a pause of new job suggestions alone is told apart from a pause of everything (FR-050)', () => {
  assert.deepEqual(
    [[], ['suggestions'], ['discovery', 'analysis', 'proposals', 'messages'], ['discovery']].map((p) => [pauseLevel(p as Pausable[]), pausedText(p as Pausable[])]),
    [['none', null], ['suggestions', 'new job suggestions'], ['everything', 'everything'], ['partly', 'finding jobs']],
  );
});
