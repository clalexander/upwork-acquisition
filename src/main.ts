import { createServer } from 'node:http';
import { ClaudeGateway } from './claude/gateway.ts';
import { connect, errorText, getValue, log, migrate, setValue } from './db.ts';
import { Pipeline } from './pipeline.ts';
import { PolicyLibrary } from './policy/library.ts';
import { Pollers } from './pollers.ts';
import { isDay, localTime, SettingsStore } from './settings.ts';
import { SlackInterface } from './slack/app.ts';
import { Store } from './store.ts';
import { SubmissionService } from './submission.ts';
import { UpworkError, UpworkGateway } from './upwork/gateway.ts';
import { LaneGate } from './upwork/lanes.ts';

const RETRY_MINUTES = 5;

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const config = {
  databaseUrl: env('DATABASE_URL'),
  orgUid: env('UPWORK_ORG_UID'),
  slack: { botToken: env('SLACK_BOT_TOKEN'), appToken: env('SLACK_APP_TOKEN'), userId: env('SLACK_USER_ID') },
  privateDir: process.env.PRIVATE_DIR ?? 'private',
  dataDir: process.env.DATA_DIR ?? 'data',
  port: Number(process.env.PORT ?? 8080),
};
env('ANTHROPIC_API_KEY');

const sql = connect(config.databaseUrl);
await migrate(sql);
const settings = new SettingsStore(sql);
await settings.load(config.privateDir);
const policy = new PolicyLibrary(config.privateDir);
policy.reload();

const store = new Store(sql);
const upwork = new UpworkGateway(sql, new LaneGate(() => settings.current.upwork), config.orgUid, config.dataDir);
const claude = new ClaudeGateway(sql, settings);
const slack = new SlackInterface(config.slack, sql);
const pipeline = new Pipeline(store, upwork, claude, policy, settings, slack);
const pollers = new Pollers(store, upwork, settings);
const submission = new SubmissionService({
  userId: config.slack.userId,
  store,
  upwork,
  settings: () => settings.current,
  highlights: (ids) => policy.highlights(ids),
});

// A crash may have interrupted an action. Never assume it went through: the proposal sync finds real submissions.
await sql`update preview set status = 'failed' where status = 'confirming'`;
await sql`
  update job set stage = 'awaiting_user' where stage = 'preview_pending'
    or (stage = 'preview_ready' and not exists (select 1 from preview p where p.job_id = job.id and p.status = 'ready'))`;

await slack.start({ store, policy, settings, claude, pipeline, submission });
if (policy.strategies.length === 0 && !(await getValue<boolean>(sql, 'strategies_raised')) && (await slack.raiseStrategies()) > 0) {
  await setValue(sql, 'strategies_raised', true);
}

let stopping = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const active = async () => !stopping && !(await getValue<boolean>(sql, 'paused'));

/** Runs one pipeline step for as long as it finds work, then checks again every few seconds. */
async function work(name: string, step: () => Promise<boolean>): Promise<void> {
  while (!stopping) {
    try {
      if ((await active()) && (await step())) continue;
    } catch (error) {
      log('worker_error', { name, error: errorText(error) });
    }
    await sleep(3000);
  }
}

/** Runs a poller on its day or night cadence. Wall-clock based, so it catches up after sleep or a restart. */
async function poll(source: string, cadence: () => { day: number; night: number }, tick: () => Promise<void>): Promise<void> {
  await sql`insert into source_state (source) values (${source}) on conflict do nothing`;
  while (!stopping) {
    const [state] = await sql`select last_run_at, last_success_at, last_error from source_state where source = ${source}`;
    const minutes = isDay(settings.current) ? cadence().day : cadence().night;
    const wait = state.last_error ? Math.min(minutes, RETRY_MINUTES) : minutes;
    const due = !state.last_run_at || Date.now() - state.last_run_at.getTime() >= wait * 60_000;
    if (due && (await active())) {
      await sql`update source_state set last_run_at = now() where source = ${source}`;
      try {
        await tick();
        await sql`update source_state set last_success_at = now(), last_error = null where source = ${source}`;
      } catch (error) {
        const text = errorText(error).slice(0, 500);
        log('poll_failed', { source, error: text });
        await sql`update source_state set last_error = ${text} where source = ${source}`;
        const lastSuccess: Date | null = state.last_success_at;
        if (error instanceof UpworkError && error.type === 'auth') await slack.alert('upwork_auth', text).catch(() => {});
        else if (lastSuccess && Date.now() - lastSuccess.getTime() > (minutes + 30) * 60_000) {
          await slack.alert(`stalled:${source}`, `Reading ${source} from Upwork has failed since ${lastSuccess.toISOString()}: ${text}`).catch(() => {});
        }
      }
    }
    await sleep(5000);
  }
}

/** The daily digest, and a spend warning when it is needed. */
async function housekeeping(): Promise<void> {
  while (!stopping) {
    try {
      const now = localTime(settings.current.timezone);
      if (now.hour >= settings.current.slack.digest_hour && (await getValue<string>(sql, 'digest_date')) !== now.date) {
        await setValue(sql, 'digest_date', now.date);
        await slack.send(await slack.digest());
      }
      const spent = await claude.spentToday();
      if (spent >= settings.current.claude.alert_usd) {
        await slack.alert(`spend:${now.date}`, `Claude has cost $${spent.toFixed(2)} today; work stops at $${settings.current.claude.daily_cap_usd}.`);
      }
    } catch (error) {
      log('housekeeping_error', { error: errorText(error) });
    }
    await sleep(60_000);
  }
}

const server = createServer(async (_, res) => {
  try {
    const sources = await sql`select source, last_success_at, last_error from source_state`;
    const feed = sources.find((s) => s.source === 'feed');
    const limit = 3 * settings.current.schedule.feed_minutes.night * 60_000;
    const healthy = !(await active()) || Boolean(feed?.last_success_at && Date.now() - feed.last_success_at.getTime() < limit);
    res.writeHead(healthy ? 200 : 503, { 'content-type': 'application/json' }).end(JSON.stringify({ healthy, sources }));
  } catch {
    res.writeHead(503).end();
  }
}).listen(config.port);

async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  log('stopping');
  // Steps are safe to repeat, so a slow one may be cut off.
  await Promise.race([running, sleep(8000)]);
  server.close();
  await slack.stop().catch(() => {});
  await upwork.close().catch(() => {});
  await sql.end({ timeout: 2 });
  process.exit(0);
}

const schedule = () => settings.current.schedule;

/** Known applications come first, so the first feed never offers a job that already has a proposal. */
async function discover(): Promise<void> {
  while (!stopping && !(await getValue<boolean>(sql, 'proposals_synced'))) await sleep(2000);
  await Promise.all([
    poll('feed', () => schedule().feed_minutes, () => pollers.feed()),
    poll('search', () => schedule().search_minutes, () => pollers.search()),
  ]);
}

const running = Promise.all([
  poll('proposals', () => schedule().proposals_minutes, () => pollers.proposals()),
  poll('account', () => schedule().account_minutes, () => pollers.account()),
  discover(),
  ...(['screen', 'triage', 'detail', 'assess', 'draft', 'revise', 'notify'] as const).map((name) => work(name, pipeline[name])),
  housekeeping(),
]);
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
log('started', { settings_version: settings.version, strategies: policy.strategies.length, strategy_problem: policy.strategyProblem });
