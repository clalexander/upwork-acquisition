import bolt from '@slack/bolt';
import type { ClaudeGateway } from '../claude/gateway.ts';
import { errorText, getValue, log, setValue, type Sql } from '../db.ts';
import { EDITABLE, type Notifier, type Pipeline } from '../pipeline.ts';
import type { PolicyLibrary } from '../policy/library.ts';
import { SettingsStore } from '../settings.ts';
import { REQUESTED_PRIORITY, type DraftRow, type JobRow, type Store } from '../store.ts';
import type { ConfirmResult, PrepareResult, SubmissionService } from '../submission.ts';
import {
  detailsModal, draftModal, draftNotes, draftText, escape, factModal, jobCard, previewBlocks, section, settingsModal, skipModal, strategyBlocks,
  termsModal, type Block, type CardData,
} from './blocks.ts';

const ALERT_REPEAT_MS = 6 * 3_600_000;
const HELP = '`/upwork` status, pause, resume, settings, reload, strategies, digest, exclude <keyword>, reopen <job id>';

export interface SlackConfig {
  botToken: string;
  appToken: string;
  userId: string;
}

export interface SlackServices {
  store: Store;
  policy: PolicyLibrary;
  settings: SettingsStore;
  claude: ClaudeGateway;
  pipeline: Pipeline;
  submission: SubmissionService;
}

/** Everything Chris sees and does. Only Chris's user ID can act; all other events are ignored. */
export class SlackInterface implements Notifier {
  private readonly app: InstanceType<typeof bolt.App>;
  private readonly userId: string;
  private readonly sql: Sql;
  private channel = '';
  private services!: SlackServices;

  constructor(config: SlackConfig, sql: Sql) {
    this.app = new bolt.App({ token: config.botToken, appToken: config.appToken, socketMode: true });
    this.userId = config.userId;
    this.sql = sql;
  }

  async start(services: SlackServices): Promise<void> {
    this.services = services;
    this.register();
    await this.app.start();
    const { channel } = await this.app.client.conversations.open({ users: this.userId });
    this.channel = channel!.id!;
  }

  async stop(): Promise<void> {
    await this.app.stop();
  }

  async send(text: string, blocks?: Block[], thread?: string): Promise<{ channel: string; ts: string }> {
    const sent = await this.app.client.chat.postMessage({
      channel: this.channel,
      text,
      ...(blocks ? { blocks: blocks as never } : {}),
      ...(thread ? { thread_ts: thread } : {}),
      unfurl_links: false,
    });
    return { channel: sent.channel!, ts: sent.ts! };
  }

  async alert(key: string, text: string): Promise<void> {
    const name = `alert:${key}`;
    const last = await getValue<number>(this.sql, name);
    if (last && Date.now() - last < ALERT_REPEAT_MS) return;
    await setValue(this.sql, name, Date.now());
    await this.send(`:rotating_light: ${text}`);
  }

  async note(jobId: string, text: string): Promise<void> {
    const job = await this.services.store.job(jobId);
    await this.send(text, undefined, job?.slack_ts ?? undefined);
  }

  private async cardData(job: JobRow): Promise<CardData> {
    const { store, policy, settings } = this.services;
    const [assessment, draft, balance] = await Promise.all([store.assessment(job.id), store.draft(job.id), store.connectsBalance()]);
    return { job, assessment, draft, balance, strategies: policy.strategies, settings: settings.current };
  }

  async card(jobId: string): Promise<void> {
    const { store } = this.services;
    const job = (await store.job(jobId))!;
    const data = await this.cardData(job);
    const blocks = jobCard(data);
    const text = `${job.title} (${job.score ?? 'not scored'})`;
    let thread = job.slack_ts;
    if (thread) {
      await this.app.client.chat.update({ channel: job.slack_channel!, ts: thread, text, blocks: blocks as never });
    } else {
      const sent = await this.send(text, blocks);
      thread = sent.ts;
      await store.patch(jobId, { slack_channel: sent.channel, slack_ts: sent.ts });
    }
    const posted = await getValue<number>(this.sql, `draft_posted:${jobId}`);
    if (data.draft && job.stage !== 'closed' && posted !== data.draft.version) {
      await this.app.client.chat.postMessage({ channel: this.channel, thread_ts: thread, text: draftText(data.draft), mrkdwn: false, unfurl_links: false });
      await this.send(draftNotes(data.draft), undefined, thread);
      await setValue(this.sql, `draft_posted:${jobId}`, data.draft.version);
    }
  }

  private register(): void {
    // One gate for every event: anyone else is ignored and logged (SR-005).
    this.app.use(async ({ body, context, next }) => {
      const b = body as Record<string, any>;
      const actor = b.user?.id ?? b.user_id ?? b.event?.user ?? context.userId;
      if (actor === this.userId) await next();
      else if (b.type !== 'event_callback') log('slack_actor_rejected', { actor, type: b.type });
    });
    this.app.error(async (error) => log('slack_error', { error: errorText(error) }));
    this.registerButtons();
    this.registerModals();

    const { store } = this.services;
    this.app.message(async ({ message }) => {
      const m = message as Record<string, any>;
      if (m.subtype || !m.thread_ts || !m.text) return;
      const job = await store.jobByThread(m.thread_ts);
      if (!job) return;
      await store.sql`insert into thread_message (job_id, author, text) values (${job.id}, 'chris', ${m.text})`;
      await store.recordAction(this.userId, 'thread_reply', job.id);
      await this.requeue(job.id, 'revise_queued', {}, null);
    });

    this.app.command('/upwork', async ({ ack, command, respond }) => {
      await ack();
      const [name = '', ...rest] = command.text.trim().split(/\s+/);
      try {
        await respond({ text: await this.command(name, rest.join(' '), command.trigger_id), response_type: 'ephemeral' });
      } catch (error) {
        await respond({ text: `:warning: ${errorText(error)}`, response_type: 'ephemeral' });
      }
    });

    this.app.event('app_home_opened', async () => {
      await this.app.client.views.publish({
        user_id: this.userId,
        view: {
          type: 'home',
          blocks: [
            section(await this.status()),
            { type: 'actions', elements: [{ type: 'button', action_id: 'open_settings', text: { type: 'plain_text', text: 'Settings' }, value: 'settings' }] },
            section(HELP),
          ] as never,
        },
      });
    });
  }

  private registerButtons(): void {
    const { store, submission, settings, policy } = this.services;
    /** `run` gets the button value, or "<job id>|<choice>" for a menu. */
    const on = (id: string, run: (value: string, triggerId: string) => Promise<unknown>) =>
      this.app.action(id, async ({ ack, body, action }) => {
        await ack();
        const a = action as Record<string, any>;
        const job = /^choose:(.+)$/.exec(a.block_id ?? '')?.[1];
        try {
          await run(a.type === 'static_select' ? `${job}|${a.selected_option.value}` : a.value, (body as Record<string, any>).trigger_id);
        } catch (error) {
          log('slack_action_failed', { action: id, error: errorText(error) });
          await this.send(`:warning: That did not work: ${escape(errorText(error)).slice(0, 500)}`);
        }
      });
    const open = (trigger_id: string, view: Block) => this.app.client.views.open({ trigger_id, view: view as never });

    on('details', async (id, trigger) => open(trigger, detailsModal(await this.cardData((await store.job(id))!))));
    on('edit_terms', async (id, trigger) => open(trigger, termsModal((await store.draft(id))!)));
    on('edit_draft', async (id, trigger) => open(trigger, draftModal((await store.draft(id))!)));
    on('provide_fact', async (id, trigger) => open(trigger, factModal(id)));
    on('skip', async (id, trigger) => open(trigger, skipModal((await store.job(id))!)));
    on('open_settings', async (_, trigger) => open(trigger, settingsModal(settings.toYaml())));
    on('reopen', (id) => this.reopen(id));
    on('prepare', async (id) => {
      await this.note(id, 'Preparing the official preview on Upwork…');
      await this.showPreview(id, await submission.prepare(this.userId, id));
    });
    on('confirm', async (value) => {
      const [previewId, hash] = value.split('|');
      const preview = await store.preview(previewId);
      await this.showConfirmation(preview?.job_id ?? '', await submission.confirm(this.userId, previewId, hash));
    });
    on('cancel_preview', async (id) => {
      await submission.cancel(this.userId, id);
      await this.note(id, 'Preview cancelled. Nothing was sent.');
    });
    on('switch_strategy', async (value) => {
      const [id, strategyId] = value.split('|');
      await store.recordAction(this.userId, 'switch_strategy', id, { strategy_id: strategyId });
      await this.requeue(id, 'draft_queued', { fixed_strategy_id: strategyId }, 'Redrafting with that strategy…');
    });
    on('interest', async (value) => {
      const [id, level] = value.split('|');
      await store.recordAction(this.userId, 'set_interest', id, { level });
      await store.patch(id, { interest_level: Number(level) });
      await submission.cancel(this.userId, id);
      await this.card(id);
    });
    const settle = (accepted: boolean) => async (id: string) => {
      policy.settle(id, accepted);
      await store.recordAction(this.userId, accepted ? 'accept_strategy_draft' : 'reject_strategy_draft', null, { strategy_id: id });
      const state = policy.strategyProblem ? `The active set is not complete yet: ${policy.strategyProblem}` : `${policy.strategies.length} strategies are active.`;
      await this.send(`${accepted ? ':white_check_mark: Accepted' : ':x: Rejected'}: ${id}. ${state}`);
    };
    on('accept_strategy', settle(true));
    on('reject_strategy', settle(false));
  }

  private registerModals(): void {
    const { store, pipeline, settings, submission } = this.services;
    type Values = Record<string, { value: { value?: string | null; selected_option?: { value: string } | null } }>;
    /** `run` returns field errors to show in the modal, or nothing when the change was saved. */
    const on = (id: string, run: (jobId: string, read: (block: string) => string) => Promise<Record<string, string> | void>) =>
      this.app.view(id, async ({ ack, view }) => {
        const values = view.state.values as unknown as Values;
        const read = (block: string) => (values[block]?.value.selected_option?.value ?? values[block]?.value.value ?? '').trim();
        let errors: Record<string, string> | void;
        try {
          errors = await run(view.private_metadata, read);
        } catch (error) {
          errors = { [view.blocks[0].block_id!]: errorText(error).slice(0, 300) };
        }
        if (errors) await ack({ response_action: 'errors', errors });
        else await ack();
      });

    const saveEdit = async (jobId: string, type: string, change: (output: DraftRow['output']) => DraftRow['output']) => {
      const [job, draft, assessment] = await Promise.all([store.job(jobId), store.draft(jobId), store.assessment(jobId)]);
      if (!job || !draft || !assessment || !EDITABLE.includes(job.stage)) throw new Error('This job is being worked on. Try again in a moment.');
      const { boost_connects, ...output } = change(draft.output);
      const strategy = draft.strategy_snapshot;
      const problems = pipeline.problems(output, [strategy], assessment);
      await store.recordAction(this.userId, type, jobId);
      await pipeline.saveDraft(job, 'chris', strategy, draft.strategy_chosen_by, pipeline.strategiesFor(job, assessment), output, boost_connects, problems, null);
      await store.advance(jobId, EDITABLE, 'notify_queued');
    };

    on('edit_terms', async (jobId, read) => {
      const number = (block: string) => Number(read(block).replace(/[$,]/g, ''));
      const errors: Record<string, string> = {};
      if (!(number('amount') > 0)) errors.amount = 'Enter an amount above zero.';
      if (!(number('hours') > 0)) errors.hours = 'Enter the expected hours.';
      if (read('boost') !== '' && !(Number.isInteger(number('boost')) && number('boost') >= 0)) errors.boost = 'Enter a whole number, or leave it empty.';
      const milestones = read('milestones').split('\n').filter(Boolean).map((line) => {
        const [amount, ...description] = line.split('|');
        return { amount: Number(amount.replace(/[$,\s]/g, '')), description: description.join('|').trim().slice(0, 200) };
      });
      if (milestones.some((m) => !(m.amount > 0) || !m.description)) errors.milestones = 'Use one "amount | description" per line.';
      if (Object.keys(errors).length > 0) return errors;
      await saveEdit(jobId, 'edit_terms', (output) => ({
        ...output,
        boost_connects: read('boost') === '' ? null : number('boost'),
        terms: {
          ...output.terms,
          amount: number('amount'),
          hours: { ...output.terms.hours, base: number('hours') },
          duration: read('duration') as DraftRow['output']['terms']['duration'],
          milestones,
        },
      }));
    });

    on('edit_draft', async (jobId, read) => {
      if (!read('letter')) return { letter: 'The cover letter cannot be empty.' };
      await saveEdit(jobId, 'edit_draft', (output) => ({
        ...output,
        cover_letter: read('letter'),
        screening_answers: output.screening_answers.map((a, i) => ({ ...a, answer: read(`answer_${i}`) })),
      }));
    });

    on('provide_fact', async (jobId, read) => {
      const job = (await store.job(jobId))!;
      await store.recordAction(this.userId, 'provide_fact', jobId, { fact: read('fact') });
      await this.requeue(jobId, 'assess_queued', { facts: [...job.facts, read('fact')], priority: REQUESTED_PRIORITY }, 'Reassessing with that fact…');
    });

    on('skip', async (jobId, read) => {
      const job = (await store.job(jobId))!;
      const reason = read('reason');
      if (read('exclude') === 'a_keyword' && !read('keyword')) return { keyword: 'Enter the keyword to exclude.' };
      await submission.cancel(this.userId, jobId);
      await store.recordAction(this.userId, 'skip', jobId, { reason });
      await store.exclude('job', jobId, reason);
      if (read('exclude') === 'this_client' && job.client_id) await store.exclude('client', job.client_id, reason);
      if (read('exclude') === 'a_keyword') await store.exclude('keyword', read('keyword'), reason);
      await store.advance(jobId, [...EDITABLE, 'draft_queued', 'assess_queued', 'revise_queued', 'notify_queued'], 'closed', {
        closed_reason: `you skipped it${reason ? `: ${reason}` : ''}`,
      });
      void this.card(jobId).catch((error) => log('card_failed', { error: errorText(error) }));
    });

    on('settings', async (_, read) => {
      await settings.save(SettingsStore.fromYaml(read('yaml')), 'chris', 'Edited in Slack');
      // Slack needs its answer within three seconds, so the re-evaluation reports afterwards.
      void pipeline
        .reevaluate()
        .then(({ opened, closed }) => this.send(`Settings saved (version ${settings.version}). ${opened} jobs opened and ${closed} closed by the change.`))
        .catch((error) => log('reevaluate_failed', { error: errorText(error) }));
    });
  }

  /** Sends a job back to an earlier step, cancelling any open preview first (LOOP-010). */
  private async requeue(jobId: string, to: 'draft_queued' | 'assess_queued' | 'revise_queued', patch: Partial<JobRow>, message: string | null): Promise<void> {
    const { store } = this.services;
    await store.cancelPreviews(jobId);
    const moved = await store.advance(jobId, EDITABLE, to, patch);
    if (!moved) await this.note(jobId, 'This job is not open for changes right now. If it is still being drafted, try again in a minute; if it is closed, reopen it first.');
    else if (message) await this.note(jobId, message);
  }

  private async reopen(jobId: string): Promise<void> {
    const { store } = this.services;
    const job = await store.job(jobId);
    if (!job) throw new Error('No job with that ID is stored.');
    await store.recordAction(this.userId, 'reopen', jobId);
    await this.sql`delete from exclusion where type = 'job' and value = ${jobId}`;
    const moved = await store.advance(jobId, 'closed', 'detail_queued', { priority: REQUESTED_PRIORITY, closed_reason: null });
    await this.note(jobId, moved ? 'Reopened. Checking the listing again…' : 'This job is already open.');
  }

  private async showPreview(jobId: string, result: PrepareResult): Promise<void> {
    const { store, settings } = this.services;
    const job = (await store.job(jobId))!;
    if (result.type === 'ready') {
      await this.send('Upwork preview ready', previewBlocks(result, settings.current), job.slack_ts ?? undefined);
    } else if (result.type === 'questions') {
      const facts = [...job.facts, `The client's formal screening questions, which the draft must answer: ${JSON.stringify(result.questions)}`];
      await this.requeue(jobId, 'draft_queued', { facts }, `Upwork asks ${result.questions.length} screening questions. Drafting the answers now; tap Prepare again when the new draft appears.`);
    } else if (result.type === 'unavailable') {
      await store.advance(jobId, 'awaiting_user', 'closed', { closed_reason: result.reason });
      await this.note(jobId, result.reason);
      await this.card(jobId);
    } else {
      await this.note(jobId, `:warning: ${escape(result.reason)}`);
    }
  }

  private async showConfirmation(jobId: string, result: ConfirmResult): Promise<void> {
    if (result.type === 'blocked') {
      await this.note(jobId, `:warning: ${escape(result.reason)}`);
      return;
    }
    const bid = result.proposal?.terms?.connectsBid;
    await this.note(
      jobId,
      result.proposal
        ? `:white_check_mark: Submitted, and Upwork lists the proposal.${bid ? ` Connects bid stored by Upwork: ${JSON.stringify(bid.rawValue ?? bid)}.` : ''}`
        : ':white_check_mark: Upwork accepted the submission, but the proposal is not listed yet. The hourly sync will confirm it.',
    );
    await this.card(jobId);
  }

  private async command(name: string, argument: string, triggerId: string): Promise<string> {
    const { store, policy, settings } = this.services;
    switch (name) {
      case '':
      case 'status':
        return this.status();
      case 'pause':
      case 'resume':
        await setValue(this.sql, 'paused', name === 'pause');
        return name === 'pause' ? 'Paused. Your own actions still work.' : 'Resumed.';
      case 'settings':
        await this.app.client.views.open({ trigger_id: triggerId, view: settingsModal(settings.toYaml()) as never });
        return 'Opening settings.';
      case 'reload':
        policy.reload();
        return policy.strategyProblem ?? `Policy reloaded. Active strategies: ${policy.strategies.map((s) => s.name).join(', ')}`;
      case 'strategies': {
        const proposed = await this.raiseStrategies();
        return `Active: ${policy.strategies.map((s) => `${s.name}${s.default ? ' (default)' : ''}`).join(', ') || 'none'}. Proposed: ${proposed}.`;
      }
      case 'digest':
        return this.digest();
      case 'exclude':
        if (!argument) return 'Add the keyword to exclude.';
        await store.exclude('keyword', argument, 'from /upwork exclude');
        return `New jobs containing "${argument}" will be skipped.`;
      case 'reopen':
        await this.reopen(argument);
        return 'Done.';
      default:
        return HELP;
    }
  }

  /** Sends each proposed strategy as its own message for Chris to accept or reject. */
  async raiseStrategies(): Promise<number> {
    const proposed = this.services.policy.proposed();
    for (const strategy of proposed) await this.send(`Proposed strategy: ${strategy.name}`, strategyBlocks(strategy));
    return proposed.length;
  }

  async status(): Promise<string> {
    const { store, claude, settings } = this.services;
    const stages = await this.sql`select stage, count(*)::int as n from job where stage <> 'closed' group by stage order by stage`;
    const sources = await this.sql`select source, last_success_at, last_error from source_state order by source`;
    const paused = await getValue<boolean>(this.sql, 'paused');
    const when = (at: Date | null) => (at ? `<!date^${Math.floor(at.getTime() / 1000)}^{time}|ok>` : 'never');
    return [
      paused ? ':double_vertical_bar: *Paused*' : ':satellite_antenna: *Running*',
      `*Jobs:* ${stages.map((s) => `${s.stage.replaceAll('_', ' ')} ${s.n}`).join(', ') || 'none open'}`,
      `*Connects:* ${(await store.connectsBalance()) ?? 'unknown'}   *Claude today:* $${(await claude.spentToday()).toFixed(2)} of $${settings.current.claude.daily_cap_usd}`,
      `*Sources:* ${sources.map((s) => `${s.source} ${when(s.last_success_at)}${s.last_error ? ' :warning:' : ''}`).join(', ') || 'not started'}`,
    ].join('\n');
  }

  async digest(): Promise<string> {
    const [funnel] = await this.sql`
      select count(*)::int as found,
        count(*) filter (where exists (select 1 from assessment a where a.job_id = job.id))::int as assessed,
        count(*) filter (where notified_at is not null)::int as notified,
        (percentile_cont(0.5) within group (order by extract(epoch from notified_at - first_seen_at) / 60) filter (where notified_at is not null))::float8 as minutes
      from job where first_seen_at > now() - interval '24 hours'`;
    const skips = await this.sql`
      select closed_reason, count(*)::int as n from job where stage = 'closed' and updated_at > now() - interval '24 hours'
      group by closed_reason order by n desc limit 6`;
    const changes = await this.sql`
      select job_title, status, client_viewed from application where updated_at > now() - interval '24 hours' order by updated_at desc limit 10`;
    const [calls] = await this.sql`
      select count(*)::int as total, count(*) filter (where status = 'throttled')::int as throttled from upwork_call where started_at > now() - interval '24 hours'`;
    return [
      '*Last 24 hours*',
      `Found ${funnel.found}, assessed ${funnel.assessed}, sent to you ${funnel.notified}${funnel.minutes === null ? '' : `, typically ${Math.round(funnel.minutes)} min after discovery`}`,
      `Closed: ${skips.map((s) => `${escape(s.closed_reason ?? 'other')} (${s.n})`).join(', ') || 'none'}`,
      `Proposals changed: ${changes.map((c) => `${escape(c.job_title)} (${c.status}${c.client_viewed ? ', viewed' : ''})`).join('; ') || 'none'}`,
      `Upwork calls: ${calls.total}, throttled ${calls.throttled}`,
      await this.status(),
    ].join('\n');
  }
}
