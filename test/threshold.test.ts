// FR-052: Chris sets the match threshold in Slack for some days, and it goes back by itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { policyAt, SettingsStore } from '../src/settings.ts';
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

test('a threshold from Slack holds for its days and then goes back to the one in the settings (FR-052)', async () => {
  const { settings, versions } = await store();
  assert.deepEqual(settings.threshold(), { value: 70, base: 70, until: null, weekend_extra: 5 });

  const set = await settings.setThreshold(74, 2, TUESDAY);
  assert.deepEqual(set, { value: 74, base: 70, until: new Date(TUESDAY.getTime() + 2 * DAY), weekend_extra: 5 });
  assert.equal(settings.current.policy.apply_threshold, 74, 'every step reads it from the settings in force');
  assert.equal(policyAt(settings.current, new Date('2026-12-26T15:00:00Z')).apply_threshold, 79, 'weekends add their points to it');
  assert.equal(versions.at(-1)?.changed_by, 'slack');

  assert.equal(await settings.expireThreshold(TUESDAY.getTime() + DAY), null);
  assert.deepEqual(await settings.expireThreshold(TUESDAY.getTime() + 2 * DAY), { value: 70, base: 70, until: null, weekend_extra: 5 });
  assert.equal(settings.current.policy.apply_threshold, 70);
  assert.equal(versions.at(-1)?.changed_by, 'expiry');
});

test('without days it holds for the days of the settings, and at night it goes back in the morning (FR-052)', async () => {
  const { settings } = await store();
  assert.equal((await settings.setThreshold(66, null, TUESDAY)).until?.getTime(), TUESDAY.getTime() + 3 * DAY);
  // 11 pm in New York, in the quiet hours: it goes back at 7 am, when they end.
  const late = new Date('2026-12-23T04:00:00Z');
  assert.deepEqual((await settings.setThreshold(66, 1, late)).until, new Date('2026-12-24T12:00:00Z'));
});

test('the threshold of the settings, or reset, ends it at once, and a wrong number changes nothing (FR-052)', async () => {
  const { settings } = await store();
  await settings.setThreshold(74, 2, TUESDAY);
  await assert.rejects(settings.setThreshold(101, 2, TUESDAY), /1 to 100/);
  await assert.rejects(settings.setThreshold(74, 31, TUESDAY), /1 to 30/);
  assert.equal(settings.threshold().value, 74);
  assert.equal((await settings.setThreshold(70, 99, TUESDAY)).until, null);
  await settings.setThreshold(74, 2, TUESDAY);
  assert.deepEqual(await settings.setThreshold(null), { value: 70, base: 70, until: null, weekend_extra: 5 });
});

test('/upwork threshold reads the threshold first, then the days', () => {
  assert.equal(parseThreshold(''), null);
  assert.deepEqual(parseThreshold('72'), { value: 72, days: null });
  assert.deepEqual(parseThreshold('72 for 5 days'), { value: 72, days: 5 });
  assert.deepEqual(parseThreshold('reset'), { value: null, days: null });
  assert.throws(() => parseThreshold('higher'), /number/);
});
