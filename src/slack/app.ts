import bolt from '@slack/bolt';
import type { ClaudeGateway } from '../claude/gateway.ts';
import { errorText, getValue, log, setValue, type Sql } from '../db.ts';
import type { PolicyLibrary } from '../policy/library.ts';
import { digestText, funnel, jobsWaiting, listJobs, newestProposals, periods, serviceState, statusText, type JobList } from '../report.ts';
import type { Settings, SettingsStore } from '../settings.ts';
import type { JobRow, Store } from '../store.ts';
import type { ConfirmResult, PrepareResult, SubmissionService } from '../submission.ts';
import type { Commands } from '../workflows/commands.ts';
import type { JobActions } from '../workflows/job-actions.ts';
import type { Notifier, ProposalNotice } from '../workflows/notifier.ts';
import type { Proposals } from '../workflows/proposals.ts';
import { readNow, setPaused, WORKFLOWS, type Workflow } from '../workflows/runner.ts';
import { bidsLine, boostPreviewBlocks, draftModal, previewBlocks, proposalBlocks, skipModal } from './blocks.ts';
import { readForm } from './card-form.ts';
import { homeBlocks } from './home.ts';
import { cardTitle, draftText, jobCard, type CardData } from './job-card.ts';
import { escape, readOne, section, type Block, type FormState } from './kit.ts';
import { isSample, sampleCard } from './sample.ts';

const ALERT_REPEAT_MS = 6 * 3_600_000;
const HELP = [
  'Write to me in plain words, for example: "analyze <job link>", "how are my proposals doing?", "skip the Shopify job, too small", "boost the AWS one with 40".',
  'Reply in a job\'s thread to ask about it or to change its draft.',
  'Tell me when a result is wrong, and I keep it with everything needed to fix it.',
  '`/upwork` status, digest, analyze <job link>, proposals, exclude <keyword>, pause or resume [discovery, analysis, proposals]',
].join('\n');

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
  proposals: Proposals;
  jobs: JobActions;
  commands: Commands;
  submission: SubmissionService;
}

/** Everything Chris sees and does. Only Chris's user ID can act; all other events are ignored. */
export class SlackInterface implements Notifier {
  private readonly app: InstanceType<typeof bolt.App>;
  private readonly userId: string;
  private readonly sql: Sql;
  private channel = '';
  private homeList: JobList = 'newest';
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
    await this.open();
    await this.leaveOldChannel();
  }

  /** Finds the conversation with Chris, which is all that sending needs. */
  async open(): Promise<void> {
    const { channel } = await this.app.client.conversations.open({ users: this.userId });
    this.channel = channel!.id!;
  }

  /** After a move to another workspace the old messages are out of reach, so undecided jobs get a new card in this one. */
  private async leaveOldChannel(): Promise<void> {
    const moved = await this.sql<{ id: string }[]>`
      update job set slack_channel = null, slack_ts = null,
        stage = case when stage in ('awaiting_user', 'preview_ready') then 'notify_queued' else stage end
      where slack_channel <> ${this.channel} returning id`;
    for (const { id } of moved) await this.services.store.cancelPreviews(id);
    if (moved.length > 0) log('slack_channel_changed', { jobs: moved.length });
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

  async say(text: string, thread?: string | null): Promise<void> {
    await this.send(text.slice(0, 3900), undefined, thread ?? undefined);
  }

  async proposals(title: string, notices: ProposalNotice[]): Promise<void> {
    // Slack allows 50 blocks in one message.
    for (let i = 0; i < notices.length; i += 15) await this.send(title, proposalBlocks(title, notices.slice(i, i + 15)));
  }

  private async cardData(job: JobRow): Promise<CardData> {
    const { store, policy, settings } = this.services;
    const [assessment, draft, balance, application, preview] = await Promise.all([
      store.assessment(job.id), store.draft(job.id), store.connectsBalance(), store.applicationForJob(job.id), store.lastBids(job.id),
    ]);
    const [look] = application ? await store.proposalStates(application.proposal_id, 1) : [];
    const bids = bidsLine((preview?.boost ?? null) as Parameters<typeof bidsLine>[0]);
    return {
      job, assessment, draft, balance, application,
      state: look?.state ?? null,
      bids: preview && bids ? { text: bids, at: preview.at } : null,
      strategies: policy.strategies, evidence: policy.evidence, settings: settings.current,
    };
  }

  async card(jobId: string): Promise<void> {
    const { store } = this.services;
    const job = (await store.job(jobId))!;
    const data = await this.cardData(job);
    const { main: blocks, more } = jobCard(data);
    const text = cardTitle(data);
    let thread = job.slack_ts;
    if (thread) {
      await this.app.client.chat.update({ channel: job.slack_channel!, ts: thread, text, blocks: blocks as never });
    } else {
      const sent = await this.send(text, blocks);
      thread = sent.ts;
      await store.patch(jobId, { slack_channel: sent.channel, slack_ts: sent.ts });
    }
    await this.threadPages(jobId, thread, more);
    const posted = await getValue<{ thread: string; version: number }>(this.sql, `draft_posted:${jobId}`);
    if (data.draft && job.stage !== 'closed' && !(posted?.thread === thread && posted.version === data.draft.version)) {
      await this.app.client.chat.postMessage({ channel: this.channel, thread_ts: thread, text: draftText(data.draft), mrkdwn: false, unfurl_links: false });
      await setValue(this.sql, `draft_posted:${jobId}`, { thread, version: data.draft.version });
    }
  }

  /** Keeps the parts of a card that did not fit into its message up to date in the thread. */
  private async threadPages(jobId: string, thread: string, pages: Block[][]): Promise<void> {
    const key = `card_pages:${jobId}`;
    const saved = await getValue<{ thread: string; ts: string[] }>(this.sql, key);
    const known = saved?.thread === thread ? saved.ts : [];
    const { chat } = this.app.client;
    const ts: string[] = [];
    for (const [i, blocks] of pages.entries()) {
      const text = 'More about this job';
      if (known[i]) await chat.update({ channel: this.channel, ts: known[i], text, blocks: blocks as never });
      ts.push(known[i] ?? (await this.send(text, blocks, thread)).ts);
    }
    for (const extra of known.slice(pages.length)) await chat.delete({ channel: this.channel, ts: extra });
    if (ts.length > 0 || known.length > 0) await setValue(this.sql, key, { thread, ts });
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

    const { store, commands } = this.services;
    this.app.message(async ({ message }) => {
      const m = message as Record<string, any>;
      if (m.subtype || m.bot_id || !m.text) return;
      const job = m.thread_ts ? await store.jobByThread(m.thread_ts) : undefined;
      await commands.receive(m.text, m.thread_ts ?? m.ts, job?.id ?? null);
    });

    this.app.command('/upwork', async ({ ack, command, respond }) => {
      await ack();
      const [name = '', ...rest] = command.text.trim().split(/\s+/);
      const argument = rest.join(' ');
      try {
        await respond({ text: await this.command(name.toLowerCase(), argument, command.text), response_type: 'ephemeral' });
      } catch (error) {
        await respond({ text: `:warning: ${errorText(error)}`, response_type: 'ephemeral' });
      }
    });

    this.app.event('app_home_opened', async ({ event }) => {
      if (event.tab === 'home') await this.publishHome();
    });
  }

  /** Writes the Home tab anew, with the list of jobs Chris last chose there. */
  async publishHome(): Promise<void> {
    const { store, claude, settings } = this.services;
    const list = this.homeList;
    const [state, last, steps, waiting, { jobs, total }, proposals] = await Promise.all([
      serviceState(store, claude, settings), funnel(this.sql), periods(this.sql), jobsWaiting(this.sql), listJobs(this.sql, list, 100), newestProposals(this.sql, 15),
    ]);
    const cards = await Promise.all(waiting.map(async (job) => ({ job, url: await this.cardUrl(job) })));
    const blocks = homeBlocks({ at: new Date(), timezone: settings.current.timezone, state, funnel: last, periods: steps, waiting: cards, list, jobs, total, proposals, titles: settings.current.search_titles.length, help: HELP });
    await this.app.client.views.publish({ user_id: this.userId, view: { type: 'home', blocks: blocks as never } });
  }

  /** The link to a job's card in this conversation. */
  private async cardUrl({ slack_channel, slack_ts, url }: JobRow): Promise<string> {
    if (!slack_channel || !slack_ts) return url;
    const { permalink } = await this.app.client.chat.getPermalink({ channel: slack_channel, message_ts: slack_ts });
    return permalink ?? url;
  }

  private registerButtons(): void {
    const { store, submission, jobs } = this.services;
    /** `run` gets the button's value and everything filled in on the message. Errors go to the message's thread. */
    const on = (id: string, run: (value: string, triggerId: string, state: FormState) => Promise<unknown>) =>
      this.app.action(id, async ({ ack, body, action }) => {
        await ack();
        const b = body as Record<string, any>;
        const a = action as Record<string, any>;
        const value: string = a.value ?? a.selected_option?.value;
        const state: FormState = b.state?.values ?? {};
        const thread = b.message?.thread_ts ?? b.message?.ts;
        try {
          if (isSample(value)) await this.say(this.sampleReply(id, state), thread);
          else await run(value, b.trigger_id, state);
        } catch (error) {
          log('slack_action_failed', { action: id, error: errorText(error) });
          await this.say(`:warning: That did not work: ${escape(errorText(error)).slice(0, 500)}`, thread);
        }
      });
    this.app.action('open_link', async ({ ack }) => ack());
    // Inputs on a card are read when a save button is tapped; Slack may still report each change.
    this.app.action('value', async ({ ack }) => ack());
    const open = (trigger_id: string, view: Block) => this.app.client.views.open({ trigger_id, view: view as never });

    on('save_card', async (id, _, state) => {
      const { assessment, draft, ...data } = await this.cardData((await store.job(id))!);
      if (!assessment || !draft) throw new Error('This job has no draft yet.');
      await this.note(id, await jobs.respond(id, readForm(state, { ...data, assessment, draft })));
    });
    on('edit_draft', async (id, trigger) => open(trigger, draftModal((await store.draft(id))!)));
    on('skip', async (id, trigger) => open(trigger, skipModal((await store.job(id))!)));
    on('reopen', async (id) => this.note(id, await jobs.analyze(id)));
    on('prepare', async (id) => {
      await this.note(id, 'Preparing the official preview on Upwork…');
      await this.showPreview(id, await submission.prepare(this.userId, id));
    });
    on('prepare_boost', async (value) => {
      const [proposalId, connects] = value.split('|');
      await this.showBoost(proposalId, await submission.prepareBoost(this.userId, proposalId, connects ? Number(connects) : null));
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

    /** A button on the Home tab: do it, then show the result there. */
    const onHome = (id: string, run: (value: string) => Promise<void> | void) =>
      on(id, async (value) => {
        await run(value);
        await this.publishHome();
      });
    onHome('home_refresh', () => {});
    onHome('home_check', async () => {
      for (const source of ['market', 'feed', 'search'] as const) await readNow(this.sql, source);
    });
    onHome('home_pause', () => setPaused(this.sql, 'all', true));
    onHome('home_resume', () => setPaused(this.sql, 'all', false));
    onHome('home_list', (list) => void (this.homeList = list as JobList));
    onHome('home_assess', async (id) => this.say(await jobs.analyze(id)));
  }

  private registerModals(): void {
    const { store, jobs } = this.services;
    /** `run` returns field errors to show in the modal, or nothing when the change was saved. */
    const on = (id: string, run: (jobId: string, read: (block: string) => string) => Promise<Record<string, string> | void>) =>
      this.app.view(id, async ({ ack, view }) => {
        const read = (block: string) => readOne(view.state.values as unknown as FormState, block) ?? '';
        let errors: Record<string, string> | void;
        try {
          errors = await run(view.private_metadata, read);
        } catch (error) {
          errors = { [view.blocks[0].block_id!]: errorText(error).slice(0, 300) };
        }
        if (errors) await ack({ response_action: 'errors', errors });
        else await ack();
      });

    on('edit_draft', async (jobId, read) => {
      const { output } = (await store.draft(jobId))!;
      await jobs.edit(jobId, {
        cover_letter: read('letter'),
        screening_answers: output.screening_answers.map((a, i) => ({ ...a, answer: read(`answer_${i}`) })),
      });
    });

    on('skip', async (jobId, read) => {
      if (read('exclude') === 'a_keyword' && !read('keyword')) return { keyword: 'Enter the keyword to exclude.' };
      await jobs.skip(jobId, read('reason'), {
        client: read('exclude') === 'this_client',
        ...(read('exclude') === 'a_keyword' ? { keyword: read('keyword') } : {}),
      });
      void this.card(jobId).catch((error) => log('card_failed', { error: errorText(error) }));
    });

  }

  /** A made-up job with every part of the card, to look at and to try the inputs on. */
  async postSample(settings: Settings): Promise<void> {
    const data = sampleCard(settings);
    const { main, more } = jobCard(data);
    const { ts } = await this.send(cardTitle(data), main);
    for (const page of more) await this.send('More about this job', page, ts);
  }

  private sampleReply(action: string, state: FormState): string {
    if (action !== 'save_card') return 'This is only a sample, so the button does nothing here.';
    return `This is only a sample. I read from the card:\n\`\`\`${escape(JSON.stringify(readForm(state, sampleCard(this.services.settings.current)), null, 1)).slice(0, 3000)}\`\`\``;
  }

  private async showPreview(jobId: string, result: PrepareResult): Promise<void> {
    const { store, settings, jobs } = this.services;
    const job = (await store.job(jobId))!;
    if (result.type === 'ready') {
      await this.send('Upwork preview ready', previewBlocks(result, settings.current), job.slack_ts ?? undefined);
    } else if (result.type === 'questions') {
      const facts = [...job.facts, `The client's formal screening questions, which the draft must answer: ${JSON.stringify(result.questions)}`];
      const done = `Upwork asks ${result.questions.length} screening questions. Drafting the answers now; tap Prepare again when the new draft appears.`;
      await this.note(jobId, await jobs.requeue(jobId, 'draft_queued', { facts }, done));
    } else if (result.type === 'unavailable') {
      await store.advance(jobId, 'awaiting_user', 'closed', { closed_reason: result.reason });
      await this.note(jobId, result.reason);
      await this.card(jobId);
    } else {
      await this.note(jobId, `:warning: ${escape(result.reason)}`);
    }
  }

  private async showBoost(proposalId: string, result: PrepareResult): Promise<void> {
    const { store, settings } = this.services;
    const application = await store.application(proposalId);
    const job = application && (await store.job(application.job_id));
    const thread = job?.slack_ts ?? undefined;
    if (result.type === 'ready') await this.send('Boost preview ready', boostPreviewBlocks(result, application?.job_title ?? '', settings.current), thread);
    else if (result.type !== 'questions') await this.say(`:warning: ${escape(result.reason)}`, thread);
  }

  private async showConfirmation(jobId: string, result: ConfirmResult): Promise<void> {
    if (result.type === 'blocked') {
      await this.note(jobId, `:warning: ${escape(result.reason)}`);
      return;
    }
    const bid = result.proposal?.terms?.connectsBid;
    await this.note(
      jobId,
      result.preview.type === 'boost'
        ? result.proposal
          ? `:white_check_mark: Boosted. Upwork lists a bid of ${JSON.stringify(bid?.rawValue ?? bid ?? 'unknown')} Connects.`
          : ':white_check_mark: Upwork accepted the boost, but does not list it yet. The next look at the proposal will confirm it.'
        : result.proposal
        ? `:white_check_mark: Submitted, and Upwork lists the proposal.${bid ? ` Connects bid stored by Upwork: ${JSON.stringify(bid.rawValue ?? bid)}.` : ''}`
        : ':white_check_mark: Upwork accepted the submission, but the proposal is not listed yet. The hourly sync will confirm it.',
    );
    await this.card(jobId);
  }

  private async command(name: string, argument: string, text: string): Promise<string> {
    const { store, jobs, proposals, commands } = this.services;
    switch (name) {
      case '':
      case 'status':
        return this.status();
      case 'pause':
      case 'resume':
        if (argument && !WORKFLOWS.includes(argument as Workflow)) return `Name one of: ${WORKFLOWS.join(', ')}, or nothing for all.`;
        await setPaused(this.sql, (argument as Workflow) || 'all', name === 'pause');
        return name === 'pause' ? 'Paused. Your own actions still work.' : 'Resumed.';
      case 'analyze':
        return jobs.analyze(argument);
      case 'proposals':
        return `${await proposals.requestReview()} proposals are being reviewed.`;
      case 'digest':
        return this.digest();
      case 'help':
        return HELP;
      case 'exclude':
        if (!argument) return 'Add the keyword to exclude.';
        await store.exclude('keyword', argument, 'from /upwork exclude');
        return `New jobs containing "${argument}" will be skipped.`;
      default:
        // Anything else is a message in plain words.
        await commands.receive(text, null, null);
        return 'On it.';
    }
  }

  status(): Promise<string> {
    const { store, claude, settings } = this.services;
    return statusText(store, claude, settings);
  }

  digest(): Promise<string> {
    const { store, claude, settings } = this.services;
    return digestText(store, claude, settings, escape);
  }
}
