// FR-052: Chris sets a temporary match threshold for every day in Slack, which ends by itself, and changes the standard ones of weekdays and weekends.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SettingsStore } from '../src/settings.ts';
import { parseThreshold, readSettings, readTemporary } from '../src/slack/threshold.ts';

/** The example settings, with stored values and settings versions as the database keeps them. */
async function store(values: Record<string, unknown> = {}) {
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
  const inForce = () => [settings.current.policy.apply_threshold, settings.current.weekend.apply_threshold];
  return { settings, versions, inForce };
}

// Tuesday, 10 am in New York.
const TUESDAY = new Date('2026-12-22T15:00:00Z');
const DAY = 86_400_000;
const STANDARD = { weekday: 70, weekend: 75 };

test('a temporary threshold holds on every day of the week, and then the standard ones come back (FR-052, DEC-084)', async () => {
  const { settings, versions, inForce } = await store();
  assert.deepEqual(settings.thresholds(), { standard: STANDARD, temporary: null });

  const until = new Date(TUESDAY.getTime() + 5 * DAY);
  assert.deepEqual(await settings.setTemporaryThreshold(85, 5, TUESDAY), { standard: STANDARD, temporary: { value: 85, until } });
  assert.deepEqual(inForce(), [85, 85], 'every step reads it from the settings in force');
  assert.equal(versions.at(-1)?.changed_by, 'slack');

  assert.equal(await settings.expireTemporaryThreshold(until.getTime() - 1), false);
  assert.equal(await settings.expireTemporaryThreshold(until.getTime()), true);
  assert.deepEqual(inForce(), [70, 75]);
  assert.equal(versions.at(-1)?.changed_by, 'expiry');

  await settings.setTemporaryThreshold(60, 5, TUESDAY);
  assert.deepEqual(await settings.setTemporaryThreshold(null), { standard: STANDARD, temporary: null }, 'Chris can end it early');
  assert.deepEqual(inForce(), [70, 75]);
});

test('a temporary threshold holds for the days of the settings unless Chris names others, and ends in the morning rather than at night (FR-052)', async () => {
  const { settings } = await store();
  const until = async (days: number | null, from: Date) => (await settings.setTemporaryThreshold(66, days, from)).temporary?.until;
  assert.deepEqual(await until(null, TUESDAY), new Date(TUESDAY.getTime() + 3 * DAY));
  // 11 pm in New York, in the quiet hours: it ends at 7 am, when they do.
  assert.deepEqual(await until(1, new Date('2026-12-23T04:00:00Z')), new Date('2026-12-24T12:00:00Z'));
});

test('standard thresholds change one by one and stay, also below a temporary one, until the file has a new one (FR-052, DEC-084)', async () => {
  const values = {};
  const { settings, inForce } = await store(values);
  await settings.setStandardThresholds({ weekend: 80 });
  assert.deepEqual(inForce(), [70, 80]);

  await settings.setTemporaryThreshold(90, 2, TUESDAY);
  assert.deepEqual((await settings.setStandardThresholds({ weekday: 72, weekend: null })).standard, { weekday: 72, weekend: 80 });
  assert.deepEqual(inForce(), [90, 90], 'the temporary one goes on');
  await settings.expireTemporaryThreshold(TUESDAY.getTime() + 2 * DAY);
  assert.deepEqual(inForce(), [72, 80]);

  const restarted = await store(values);
  assert.deepEqual(restarted.inForce(), [72, 80], 'they outlast a restart');
  const changed_file = await store({ threshold_changes: { standard: { weekday: { value: 72, base: 68 }, weekend: { value: 80, base: 75 } }, temporary: null } });
  assert.deepEqual(changed_file.inForce(), [70, 80], 'the file had 68 when Chris set 72, and its 70 is newer');
});

test('a wrong number changes nothing, and the windows show it next to its input (FR-052)', async () => {
  const { settings, inForce } = await store();
  await assert.rejects(settings.setTemporaryThreshold(101, 2), /1 to 100/);
  await assert.rejects(settings.setTemporaryThreshold(80, 31), /1 to 30/);
  await assert.rejects(settings.setStandardThresholds({ weekday: 72, weekend: 0 }), /1 to 100/);
  assert.deepEqual(inForce(), [70, 75]);

  const form = (inputs: Record<string, string>) => Object.fromEntries(Object.entries(inputs).map(([id, value]) => [id, { value: { value } }]));
  const wrong = (result: ReturnType<typeof readTemporary> | ReturnType<typeof readSettings>) => (result.type === 'invalid' ? Object.keys(result.errors) : []);
  assert.deepEqual(readTemporary(form({ value: '85', days: '10' })), { type: 'valid', input: { value: 85, days: 10 } });
  assert.deepEqual(wrong(readTemporary(form({ value: '', days: '45' }))), ['value', 'days']);
  assert.deepEqual(readTemporary({ ...form({ value: '85', days: '3' }), end: { value: { selected_options: [{ value: 'now' }] } } }), { type: 'valid', input: { value: null, days: null } });
  assert.deepEqual(readSettings(form({ weekday: '72', weekend: '80' })), { type: 'valid', input: { weekday: 72, weekend: 80 } });
  assert.deepEqual(wrong(readSettings(form({ weekday: '72', weekend: '800' }))), ['weekend']);
});

test('/upwork threshold tells a temporary threshold from a standard one', () => {
  assert.deepEqual(parseThreshold(''), { type: 'show' });
  assert.deepEqual(parseThreshold('85'), { type: 'temporary', value: 85, days: null });
  assert.deepEqual(parseThreshold('85 for 10 days'), { type: 'temporary', value: 85, days: 10 });
  assert.deepEqual(parseThreshold('reset'), { type: 'temporary', value: null, days: null });
  assert.deepEqual(parseThreshold('weekend 78'), { type: 'standard', values: { weekend: 78 } });
  assert.deepEqual(parseThreshold('72 on weekdays'), { type: 'standard', values: { weekday: 72 } });
  for (const unclear of ['higher', 'wekend 80', 'weekend', 'weekend 80 for 5 days', 'weekend reset', 'weekday weekend 80', '72 5 3', 'reset 72']) {
    assert.throws(() => parseThreshold(unclear), /for a temporary threshold/, unclear);
  }
});
