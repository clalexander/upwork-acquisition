import { createServer } from 'node:http';
import { nearLimit } from './claude/budget.ts';
import { ClaudeGateway } from './claude/gateway.ts';
import { IssueLog } from './claude/issues.ts';
import { connect, getValue, log, migrate, setValue } from './db.ts';
import { fingerprint, PolicyLibrary } from './policy/library.ts';
import { pagesRefusedSince, refusalText } from './report.ts';
import { forgetUpworkData } from './retention.ts';
import { isQuiet, localTime, minutesBetween, SettingsStore } from './settings.ts';
import { SlackInterface } from './slack/app.ts';
import { Store } from './store.ts';
import { SubmissionService } from './submission.ts';
import { errorText } from './text.ts';
import { UpworkError, UpworkGateway } from './upwork/gateway.ts';
import { LaneGate } from './upwork/lanes.ts';
import { jobPages } from './upwork/quota.ts';
import { Analysis } from './workflows/analysis.ts';
import { Commands } from './workflows/commands.ts';
import { Conversations } from './workflows/conversations.ts';
import { Discovery } from './workflows/discovery.ts';
import { JobActions } from './workflows/job-actions.ts';
import { JobWork } from './workflows/job-work.ts';
import { Proposals } from './workflows/proposals.ts';
import { Review } from './workflows/review.ts';
import { pausedNow, Runner, type Source } from './workflows/runner.ts';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const config = {
  databaseUrl: env('DATABASE_URL'),
  orgUid: env('UPWORK_ORG_UID'),
  slack: { botToken: env('SLACK_BOT_TOKEN'), appToken: env('SLACK_APP_TOKEN'), userId: env('SLACK_USER_ID') },
  // Without a key everything but the Claude steps runs, and those wait.
  anthropicKey: process.env.ANTHROPIC_API_KEY || undefined,
  privateDir: process.env.PRIVATE_DIR ?? 'private',
  dataDir: process.env.DATA_DIR ?? 'data',
  port: Number(process.env.PORT ?? 8080),
};

const sql = connect(config.databaseUrl);
await migrate(sql);
const settings = new SettingsStore(sql);
await settings.load(config.privateDir);
const policy = new PolicyLibrary(config.privateDir);
policy.reload();

const store = new Store(sql);
const upwork = new UpworkGateway(sql, new LaneGate(() => settings.current.upwork), config.orgUid, config.dataDir, () => settings.current);
await upwork.restore();
const claude = new ClaudeGateway(sql, settings, new IssueLog(sql), config.anthropicKey);
const slack = new SlackInterface(config.slack, sql);
const discovery = new Discovery(store, upwork, settings);
const work = new JobWork();
const analysis = new Analysis(store, upwork, claude, policy, settings, slack, work);
const review = new Review(store, settings, slack);
await review.load();
const jobs = new JobActions(store, slack, config.slack.userId, analysis, work);
const submission = new SubmissionService({
  userId: config.slack.userId,
  store,
  upwork,
  settings: () => settings.current,
  highlights: (ids) => policy.highlights(ids),
  issues: claude.issues,
});
const proposals = new Proposals(store, upwork, claude, policy, settings, slack, submission);
const conversations = new Conversations(store, upwork, claude, policy, settings, slack);
const commands = new Commands({ store, settings, policy, claude, upwork, discovery, proposals, conversations, jobs, notifier: slack });

// A crash may have interrupted an action. Never assume it went through: the proposal sync finds real submissions.
await sql`update preview set status = 'failed' where status = 'confirming'`;
await sql`
  update job set stage = 'awaiting_user' where stage = 'preview_pending'
    or (stage = 'preview_ready' and not exists (select 1 from preview p where p.job_id = job.id and p.status = 'ready'))`;
await sql`
  update client_message set status = 'waiting', held = true, reply = null, reply_type = null,
    result = '⚠️ I was restarted while I was sending your answer. Look on Upwork whether it arrived before you send it again.'
  where status = 'sending'`;
const interrupted = await sql<{ thread_ts: string | null }[]>`
  update command set status = 'failed', reply = 'interrupted by a restart', finished_at = now() where status = 'running' returning thread_ts`;

await slack.start({ store, policy, settings, claude, proposals, conversations, jobs, commands, submission, review });
for (const { thread_ts } of interrupted) await slack.say('⚠️ I was restarted while I worked on your message. Please send it again if it is not done.', thread_ts);
// The service only starts with files that it could read.
await slack.resolve('private_files');
if (!claude.configured) {
  await slack.alert('claude:not_configured', 'Started without an Anthropic API key. Jobs and proposals are collected, but nothing is judged or drafted until `ANTHROPIC_API_KEY` is set in `.env`.');
}

const runner = new Runner(sql);

async function readFailed(source: Source, error: unknown, lastSuccess: Date | null, minutes: number): Promise<void> {
  const text = errorText(error).slice(0, 500);
  if (error instanceof UpworkError && error.type === 'auth') await slack.alert('upwork_auth', text, { urgency: 'now' });
  else if (error instanceof UpworkError && error.type === 'restricted') {
    await slack.alert('upwork_restricted', `Upwork restricts your account, so I cannot read ${source} at the moment. I try again every hour. The account health hub on Upwork shows why, and what to do.\n_${text}_`, { urgency: 'now' });
  }
  else if (lastSuccess && Date.now() - lastSuccess.getTime() > (minutes + 30) * 60_000) {
    await slack.alert(`stalled:${source}`, `Reading ${source} from Upwork has failed since ${lastSuccess.toISOString()}: ${text}`);
  }
}

function poll(source: Source, tick: () => Promise<void>): Promise<void> {
  const minutes = () => minutesBetween(settings.current, source);
  const read = async () => {
    await tick();
    await slack.resolve('upwork_auth');
    await slack.resolve(`stalled:${source}`);
    // Only a search that works again proves that the restriction is over.
    if (source === 'market') await slack.resolve('upwork_restricted');
  };
  return runner.poll(source, minutes, read, (error, lastSuccess, wait) => readFailed(source, error, lastSuccess, wait));
}

/** A summary that could not be sent in time, such as while the computer was off, is dropped. The next one covers it. */
const SUMMARY_LATE_HOURS = 3;

/** The summaries of the day, and a spend warning when it is needed. */
async function housekeeping(): Promise<boolean> {
  const now = localTime(settings.current.timezone);
  const hours = [...settings.current.slack.summary_hours].sort((a, b) => a - b);
  const due = hours.filter((h) => h <= now.hour).at(-1);
  const name = `${now.date} ${due}`;
  if (due !== undefined && now.hour - due < SUMMARY_LATE_HOURS && (await getValue<string>(sql, 'last_summary')) !== name) {
    await setValue(sql, 'last_summary', name);
    const first = due === hours[0];
    // The first one covers the night as well. The later ones are only sent when there is something to say.
    await slack.summary(first ? 24 : due - hours[hours.indexOf(due) - 1], first);
  }
  // Once a day, what Upwork does not allow to be kept any longer goes (DEC-071).
  if ((await getValue<string>(sql, 'last_forgotten')) !== now.date) {
    await setValue(sql, 'last_forgotten', now.date);
    log('upwork_data_forgotten', await forgetUpworkData(sql));
  }
  const spending = await claude.spending();
  // From the limit on, the steps that have to wait say so themselves.
  if (nearLimit(spending) && spending.today < spending.today_limit) {
    await slack.alert('claude:budget', `Claude has cost $${spending.today.toFixed(2)} today; background work stops at $${spending.today_limit.toFixed(2)}, so that the month stays within $${spending.month_budget}.`, { urgency: 'info' });
  }
  return false;
}

/** How many of Chris's messages are handled at the same time. Those about the same job still go one after the other. */
const MESSAGES_AT_ONCE = 4;

const SWEEP_MS = 60_000;
let sweptAt = 0;

/** Keeps the open messages in Slack true. */
async function sweep(): Promise<boolean> {
  if (Date.now() - sweptAt < SWEEP_MS) return false;
  sweptAt = Date.now();
  // A temporary threshold ends by day, so that Chris hears of it (FR-052).
  const ended = !isQuiet(settings.current) && (await settings.expireTemporaryThreshold());
  if (ended) await slack.temporaryThresholdEnded().catch((error) => log('threshold_ended_failed', { error: errorText(error) }));
  // New settings reach the jobs, whether they came from the file, from Slack, by running out, or while the service was stopped.
  if ((await getValue<number>(sql, 'reevaluated_settings_version')) !== settings.version) {
    await reevaluate().catch((error) => log('settings_reevaluate_failed', { error: errorText(error) }));
  }
  await slack.sweep();
  // Fresh scores first, so that the review shows the best job (FR-051).
  await analysis.restack();
  await review.tick().catch((error) => log('review_failed', { error: errorText(error) }));
  await analysis.watch();
  await analysis.keepWarm();
  await watchJobPages();
  return false;
}

/** Tells Chris while Upwork refuses job pages, once, and closes the message when it opens them again (FR-046). */
async function watchJobPages(): Promise<void> {
  const pages = await jobPages(sql);
  const since = pagesRefusedSince(pages);
  if (since) await slack.alert('job_pages_refused', refusalText(since, pages), { urgency: 'info' });
  else await slack.resolve('job_pages_refused');
}

const HOME_REFRESH_MS = 5 * 60_000;
let homeWrittenAt = 0;

/** Keeps the Home tab current, so an old time on it shows that the service has stopped. */
async function home(): Promise<boolean> {
  if (Date.now() - homeWrittenAt < HOME_REFRESH_MS) return false;
  homeWrittenAt = Date.now();
  await slack.publishHome();
  return false;
}

/** Applies new settings to the jobs that are open or were skipped recently, and tells Chris what changed. */
async function reevaluate(): Promise<void> {
  const { opened, changed, skipped } = await analysis.reevaluate();
  await setValue(sql, 'reevaluated_settings_version', settings.version);
  log('settings_reevaluated', { settings_version: settings.version, opened, changed, skipped });
  if (opened + changed + skipped > 0) {
    await slack.say(`New settings: ${opened} skipped jobs are assessed again, ${changed} open cards have a new score, and ${skipped} open jobs are skipped now.`);
  }
}

let appliedFiles = fingerprint(config.privateDir);
let filesCheckedAt = Date.now();

/** Applies changed files of the private repository within half a minute, without a restart. */
async function privateFiles(): Promise<boolean> {
  if (Date.now() - filesCheckedAt < 30_000) return false;
  filesCheckedAt = Date.now();
  const files = fingerprint(config.privateDir);
  if (files === appliedFiles) return false;
  appliedFiles = files;
  try {
    policy.reload();
    // The sweep takes new settings to the jobs within a minute.
    await settings.load(config.privateDir);
    log('private_files_applied', { settings_version: settings.version, strategies: policy.strategies.length, strategy_problem: policy.strategyProblem });
    await slack.resolve('private_files');
    if (!policy.strategyProblem) await slack.resolve('strategies');
    else await slack.alert('strategies', `The strategy files have a problem, so the last good ones stay in use: ${policy.strategyProblem}`);
  } catch (error) {
    log('private_files_failed', { error: errorText(error) });
    await slack.alert('private_files', `A change to a policy or settings file could not be applied, so I go on with the last good version. Nothing for you to do here; it gets fixed in a development session.\n${errorText(error).slice(0, 500)}`, { urgency: 'info' });
  }
  return false;
}

const server = createServer(async (_, res) => {
  try {
    const sources = await sql`select source, last_success_at, last_error from source_state`;
    const feed = sources.find((s) => s.source === 'feed');
    const limit = 3 * minutesBetween(settings.current, 'feed', new Date(), 'night') * 60_000;
    const paused = await pausedNow(sql);
    const healthy = paused.includes('discovery') || Boolean(feed?.last_success_at && Date.now() - feed.last_success_at.getTime() < limit);
    res.writeHead(healthy ? 200 : 503, { 'content-type': 'application/json' }).end(JSON.stringify({ healthy, paused, sources }));
  } catch {
    res.writeHead(503).end();
  }
}).listen(config.port);

const running = Promise.all([
  // Discovery: brings jobs in.
  poll('market', () => discovery.market()),
  poll('feed', () => discovery.feed()),
  poll('search', () => discovery.search()),
  poll('account', () => discovery.account()),
  // Analysis: works on whatever is stored, wherever it came from.
  ...(['screen', 'triage', 'notify'] as const).map((name) => runner.work('analysis', name, analysis[name])),
  // New jobs go one after the other, which is cheaper. The other places only take what Chris waits for, several jobs at the same time.
  ...Object.entries({ detail: 2, assess: 3, draft: 3, revise: 3 } as const).flatMap(([name, places]) =>
    Array.from({ length: places }, (_, place) => runner.work('analysis', name, () => analysis[name as 'detail' | 'assess' | 'draft' | 'revise'](place > 0)))),
  // Proposals: follows what was submitted.
  poll('proposals', proposals.sync),
  runner.work('proposals', 'watch', proposals.watch),
  runner.work('proposals', 'advise', proposals.advise),
  runner.work('proposals', 'tell_boosts', proposals.tellBoosts),
  // Messages: brings clients who wait for an answer to Chris.
  poll('messages', conversations.read),
  runner.work('messages', 'tell', conversations.tell),
  runner.work('messages', 'judge', conversations.judge),
  runner.work('messages', 'answer_alone', conversations.answerAlone),
  // Chris's messages, which no pause stops.
  ...Array.from({ length: MESSAGES_AT_ONCE }, () => runner.work(null, 'command', commands.step)),
  runner.work(null, 'housekeeping', housekeeping),
  runner.work(null, 'sweep', sweep),
  runner.work(null, 'home', home),
  runner.work(null, 'private_files', privateFiles),
]);

async function shutdown(): Promise<void> {
  if (runner.stopping) return;
  runner.stopping = true;
  log('stopping');
  // Steps are safe to repeat, so a slow one may be cut off.
  await Promise.race([running, new Promise((r) => setTimeout(r, 8000))]);
  server.close();
  await slack.stop().catch(() => {});
  await upwork.close().catch(() => {});
  await sql.end({ timeout: 2 });
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
log('started', { settings_version: settings.version, strategies: policy.strategies.length, strategy_problem: policy.strategyProblem, claude: claude.configured });

