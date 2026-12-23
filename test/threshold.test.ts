// FR-052: Chris sets the match threshold of weekdays or weekends in Slack for some days, and it goes back by itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SettingsStore, type WeekPart } from '../src/settings.ts';
import { parseThreshold } from '../src/slack/threshold.ts';

/** The example settings, with stored values and settings versions as the database keeps them. */
async function store() {
  const values: Record<string, unknown> = {};
  const versions: { values: unknown; changed_by: string }[] = [];
  const sql = Object.assign(
    async (strings: TemplateStringsArray, ...args: unknown[]) => {
      const text = strings.join('?');
      if (text.includes('select value from app_value')) return String(args[0]) in values ? [{ value: values[String(args[0])] }] : [];
      if (text.includes('insert into app_value')) values[String(args[0])] = args[1];
      if (text.includes('from settings_version')) return versions.length > 0 ? [{ id: versions.length, values: versions.at(-1)!.values }] : [];
      if (text.includes('insert into settings_version')) {
        versions.push({ values: args[0], changed_by: String(args[1]) });
        return [{ id: versions.length }];
      }
      return [];
    },
    { json: (value: unknown) => structuredClone(value) },
  );
  const settings = new SettingsStore(sql as never);
  await settings.load(fileURLToPath(new URL('../examples/private', import.meta.url)));
  return { settings, versions };
}

// Tuesday, 10 am in New York.
const TUESDAY = new Date('2026-12-22T15:00:00Z');
const DAY = 86_400_000;
const WEEKDAY = { value: 70, base: 70, until: null };
const WEEKEND = { value: 75, base: 75, until: null };

test('a threshold from Slack holds for its days and then goes back, and the other one stays as it is (FR-052, DEC-083)', async () => {
  const { settings, versions } = await store();
  assert.deepEqual(settings.thresholds(), { weekday: WEEKDAY, weekend: WEEKEND });

  const until = new Date(TUESDAY.getTime() + 2 * DAY);
  assert.deepEqual(await settings.setThreshold(['weekday'], 85, 2, TUESDAY), { weekday: { value: 85, base: 70, until }, weekend: WEEKEND });
  assert.deepEqual([settings.current.policy.apply_threshold, settings.current.weekend.apply_threshold], [85, 75], 'every step reads them from the settings in force');
  assert.equal(versions.at(-1)?.changed_by, 'slack');
  await settings.setThreshold(['weekend'], 60, 14, TUESDAY);
  assert.deepEqual([settings.current.policy.apply_threshold, settings.current.weekend.apply_threshold], [85, 60]);

  assert.deepEqual(await settings.expireThresholds(TUESDAY.getTime() + DAY), []);
  assert.deepEqual(await settings.expireThresholds(until.getTime()), ['weekday']);
  assert.deepEqual([settings.current.policy.apply_threshold, settings.current.weekend.apply_threshold], [70, 60]);
  assert.equal(versions.at(-1)?.changed_by, 'expiry');
});

test('the days count from when a threshold first applies, and at night it goes back in the morning (FR-052)', async () => {
  const { settings } = await store();
  const until = async (part: WeekPart, days: number | null, from: Date) => (await settings.setThreshold([part], 66, days, from))[part].until;
  assert.deepEqual(await until('weekday', null, TUESDAY), new Date(TUESDAY.getTime() + 3 * DAY), 'the days of the settings');
  // 11 pm in New York, in the quiet hours: it goes back at 7 am, when they end.
  assert.deepEqual(await until('weekday', 1, new Date('2026-12-23T04:00:00Z')), new Date('2026-12-24T12:00:00Z'));
  // Set on a Tuesday, three days for the weekend start on Saturday and end on Tuesday morning.
  assert.deepEqual(await until('weekend', 3, TUESDAY), new Date('2026-12-29T12:00:00Z'));
  assert.deepEqual(await until('weekend', 1, new Date('2026-12-26T15:00:00Z')), new Date('2026-12-27T15:00:00Z'), 'on a Saturday they start at once');
  assert.deepEqual(await until('weekday', 1, new Date('2026-12-26T15:00:00Z')), new Date('2026-12-29T12:00:00Z'), 'and those for weekdays on Monday');
});

test('the threshold of the settings, or reset, ends it at once, and a wrong number changes nothing (FR-052)', async () => {
  const { settings } = await store();
  await settings.setThreshold(['weekday', 'weekend'], 80, 2, TUESDAY);
  await assert.rejects(settings.setThreshold(['weekday'], 101, 2, TUESDAY), /1 to 100/);
  await assert.rejects(settings.setThreshold(['weekend'], 74, 31, TUESDAY), /1 to 30/);
  assert.deepEqual([settings.thresholds().weekday.value, settings.thresholds().weekend.value], [80, 80]);
  const { weekday, weekend } = await settings.setThreshold(['weekday'], 70, 99, TUESDAY);
  assert.deepEqual([weekday, weekend.value], [WEEKDAY, 80]);
  assert.deepEqual(await settings.setThreshold(['weekday', 'weekend'], null), { weekday: WEEKDAY, weekend: WEEKEND });
});

test('/upwork threshold reads which threshold, its number and its days', () => {
  assert.equal(parseThreshold('', 'weekday'), null);
  assert.deepEqual(parseThreshold('72', 'weekday'), { parts: ['weekday'], value: 72, days: null });
  assert.deepEqual(parseThreshold('72 5', 'weekend'), { parts: ['weekend'], value: 72, days: 5 }, 'the one of today');
  assert.deepEqual(parseThreshold('weekend 78 for 5 days', 'weekday'), { parts: ['weekend'], value: 78, days: 5 });
  assert.deepEqual(parseThreshold('78 on weekends', 'weekday'), { parts: ['weekend'], value: 78, days: null });
  assert.deepEqual(parseThreshold('weekday reset', 'weekend'), { parts: ['weekday'], value: null, days: null });
  assert.deepEqual(parseThreshold('reset', 'weekend'), { parts: ['weekday', 'weekend'], value: null, days: null });
  for (const unclear of ['higher', 'wekend 80', 'weekend', '72 5 3', 'reset 72']) assert.throws(() => parseThreshold(unclear, 'weekday'), /Write for example/);
});
