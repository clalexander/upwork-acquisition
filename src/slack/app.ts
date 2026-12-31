import bolt from '@slack/bolt';
import type { ClaudeGateway } from '../claude/gateway.ts';
import { getValue, log, setValue, type Sql } from '../db.ts';
import { isAutomatic } from '../client-messages.ts';
import { clientTask, clientTaskId, MessageLog, newsKey, roomKey, type MessageRow } from '../messages.ts';
import { jobUrgency, placeNews, PURPOSE_ASKS } from '../policy/attention.ts';
import { missingParts } from '../policy/draft-checks.ts';
import type { PolicyLibrary } from '../policy/library.ts';
import { placeName, suggestBid } from '../policy/bidding.ts';
import { taskEnded } from '../policy/proposals.ts';
import { funnel, listJobs, newestProposals, outstanding, periods, serviceState, statusText, summary, type JobList, type Outstanding } from '../report.ts';
import { isQuiet, type Settings, type SettingsStore, type Thresholds } from '../settings.ts';
import type { DraftRow, JobRow, PreviewRow, Store } from '../store.ts';
import type { SubmissionService } from '../submission.ts';
import { cut, errorText } from '../text.ts';
import type { Commands } from '../workflows/commands.ts';
import type { Conversations } from '../workflows/conversations.ts';
import type { JobActions, JobChanges } from '../workflows/job-actions.ts';
import type { Notifier, ProposalNews } from '../workflows/notifier.ts';
import type { Proposals } from '../workflows/proposals.ts';
import type { Review, StackView } from '../workflows/review.ts';
import { PAUSABLE, readNow, setPaused, setPauses, type Pausable } from '../workflows/runner.ts';
import { answersModal, boostMaxModal, changeModal, pastePageModal, readBids, readConnects, readForm, skipModal, workOutBidModal } from './card-form.ts';
import { clientMessageBlocks, clientMessageText, clientMessageTitle, REPLY_ACTIONS, replyModal } from './client-message.ts';
import { homeBlocks } from './home.ts';
import { boostOf, cardTitle, earlierDraft, jobCard, matchText, type CardData } from './job-card.ts';
import { escape, escapeText, readOne, ROW_VALUE, rowAction, slackTime, type Block, type FormState } from './kit.ts';
import { newsBlocks, newsText, newsTitle, reviewBlocks, waitsForChris, type NewsContent, type NewsData } from './news.ts';
import { Outbox } from './outbox.ts';
import { bidsLine } from './preview.ts';
import { isSample, sampleCard } from './sample.ts';
import { STACK_KEY, stackMessage } from './stack.ts';
import { parseThreshold, readSettings, readTemporary, settingsModal, temporaryModal, thresholdChanged, thresholdMessage, type FormResult } from './threshold.ts';
import { summaryBlocks, summaryTitle } from './summary.ts';

const HELP = [
  'Write to me in plain words, for example: "analyze <job link>", "how are my proposals doing?", "skip the Shopify job, too small", "boost the AWS one with 40".',
  'Reply in the thread of any message to ask about that job or proposal, or to change a draft.',
  'Tell me when a result is wrong, and I keep it with everything needed to fix it.',
  '`/upwork` status, summary, review, threshold [score] [days] or reset for a temporary one, threshold weekday or weekend [score] for a standard one, analyze <job link>, proposals, exclude <keyword>, pause or resume [suggestions, discovery, analysis, proposals, messages]',
].join('\n');

/** Raise it when the buttons or the layout of cards change, so that no card keeps old ones. */
const CARD_LOOK = 7;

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
  conversations: Conversations;
  jobs: JobActions;
  commands: Commands;
  submission: SubmissionService;
  review: Review;
}

/** What came of something Chris did: one sentence for the message, more for its thread. */
interface Outcome {
  result: string;
  /** Takes the place of the question at the top of a news message, which is then settled. */
  outcome?: string;
  detail?: string;
  /** The action did not work, so nothing was decided. */
  failed?: boolean;
}

/** How Chris settles news about a proposal, or takes that back: the words on the button, and what comes of it. */
const SETTLE_NEWS = {
  news_dismiss: { choice: 'Not now', result: 'You chose not to boost. I will not suggest it again for this proposal.', outcome: 'Not boosted' },
  news_done: { choice: 'Done', result: 'You marked this as done.', outcome: 'Done' },
  news_reopen: { choice: 'Not done yet', result: 'It is back on your list.' },
} satisfies Record<string, Outcome & { choice: string }>;

type AlertOptions = Parameters<Notifier['alert']>[2];
interface HeldAlert {
  text: string;
  about?: AlertOptions;
  /** When it came up, as an ISO time. */
  at: string;
}
/** At night Chris still hears about problems for this long after they did something here, because those may concern it. */
const AWAKE_MS = 30 * 60_000;

/** Everything Chris sees and does. Only Chris's user ID can act; all other events are ignored. */
export class SlackInterface implements Notifier {
  private readonly app: InstanceType<typeof bolt.App>;
  private readonly userId: string;
  private readonly sql: Sql;
  private readonly outbox: Outbox;
  /** Messages whose button is being handled. A second tap meanwhile does nothing. */
  private readonly handling = new Set<string>();
  /** What Chris chose last for a job, while that is being done. A newer choice takes its place. */
  private readonly busy = new Map<string, string>();
  /** Cards that say "Needs you now", to take that back when it is no longer true. */
  private readonly urgentCards = new Set<string>();
  /** Problems that came up at night, by their key. They are sent in the morning, unless they are over by then. */
  private heldAlerts: Record<string, HeldAlert> = {};
  private chrisActiveAt = 0;
  private homeList: JobList = 'newest';
  private services!: SlackServices;

  constructor(config: SlackConfig, sql: Sql) {
    this.app = new bolt.App({ token: config.botToken, appToken: config.appToken, socketMode: true });
    this.userId = config.userId;
    this.sql = sql;
    this.outbox = new Outbox(this.app.client, new MessageLog(sql), config.userId);
  }

  async start(services: SlackServices): Promise<void> {
    this.services = services;
    this.heldAlerts = (await getValue<Record<string, HeldAlert>>(this.sql, 'held_alerts')) ?? {};
    this.register();
    await this.app.start();
    await this.open();
    await this.leaveOldChannel();
    void this.redrawOpen();
  }

  async open(): Promise<void> {
    await this.outbox.open();
  }

  /** After a move to another workspace the old messages are out of reach, so undecided jobs get a new card in this one. */
  private async leaveOldChannel(): Promise<void> {
    const moved = await this.sql<{ id: string }[]>`
      update job set slack_channel = null, slack_ts = null,
        stage = case when stage in ('awaiting_user', 'preview_ready') then 'notify_queued' else stage end
      where slack_channel <> ${this.outbox.channel} returning id`;
    for (const { id } of moved) await this.services.store.cancelPreviews(id);
    if (moved.length > 0) log('slack_channel_changed', { jobs: moved.length });
  }

  /** A restart may have cut off a tap, so the open messages are drawn again, and all recent ones after a change of their look. */
  private async redrawOpen(): Promise<void> {
    const newLook = (await getValue<number>(this.sql, 'card_look')) !== CARD_LOOK;
    const jobs = await this.sql<{ id: string }[]>`
      select id from job where slack_ts is not null
        and (stage in ('awaiting_user', 'preview_ready') or (${newLook} and updated_at > now() - interval '14 days')) order by updated_at desc`;
    for (const { id } of jobs) await this.card(id).catch((error) => log('card_failed', { job_id: id, error: errorText(error) }));
    for (const { proposal_id } of await this.services.store.messages.waiting()) {
      if (proposal_id) await this.drawNews(proposal_id).catch((error) => log('news_failed', { proposal_id, error: errorText(error) }));
    }
    for (const { id } of await this.services.store.clientMessages.open()) await this.clientMessage(id).catch((error) => log('client_message_failed', { id, error: errorText(error) }));
    if (newLook) await setValue(this.sql, 'card_look', CARD_LOOK);
  }

  async stop(): Promise<void> {
    await this.app.stop();
  }

  async alert(key: string, text: string, about?: AlertOptions): Promise<void> {
    const asleep = isQuiet(this.services.settings.current) && Date.now() - this.chrisActiveAt > AWAKE_MS;
    if (!asleep) return this.outbox.alert(key, text, about);
    if (this.heldAlerts[key]?.text === text) return;
    this.heldAlerts[key] = { text, about, at: this.heldAlerts[key]?.at ?? new Date().toISOString() };
    await setValue(this.sql, 'held_alerts', this.heldAlerts);
  }

  /** The problem behind an alert is over. */
  async resolve(key: string): Promise<void> {
    if (this.heldAlerts[key]) {
      delete this.heldAlerts[key];
      await setValue(this.sql, 'held_alerts', this.heldAlerts);
    }
    await this.outbox.resolve(key);
  }

  /** Sends in the morning what came up at night and is not over yet. */
  private async sendHeldAlerts(): Promise<void> {
    if (isQuiet(this.services.settings.current)) return;
    for (const [key, { text, about, at }] of Object.entries(this.heldAlerts)) {
      await this.outbox.alert(key, `${text}\n_This came up at ${slackTime(new Date(at))}, and waited for the morning._`, about);
      delete this.heldAlerts[key];
      await setValue(this.sql, 'held_alerts', this.heldAlerts);
    }
  }

  async note(jobId: string, text: string, options: { mention?: boolean; replaced_draft?: number | undefined } = {}): Promise<void> {
    const old = options.replaced_draft ? await this.services.store.draftVersion(jobId, options.replaced_draft) : undefined;
    await this.outbox.reply(await this.threadOf(jobId), text, { mention: options.mention ?? false, blocks: old ? [earlierDraft(old)] : [] });
  }

  async say(text: string, thread?: string | null): Promise<void> {
    await this.outbox.reply(thread ?? null, text);
  }

  /** The temporary threshold has run out (FR-052). */
  async temporaryThresholdEnded(): Promise<void> {
    await this.say(`⏮️ The temporary threshold has run out. ${thresholdMessage(this.services.settings.thresholds())}`);
    await this.publishHome();
  }

  /** Changes a match threshold, shows it on Home, and returns the reply for Chris. */
  private async changeThresholds(change: (settings: SettingsStore) => Promise<Thresholds>): Promise<string> {
    const { settings } = this.services;
    const { version } = settings;
    const thresholds = await change(settings);
    // The change is made, so a page that could not be written must not look like a failure. It is written anew every five minutes.
    await this.publishHome().catch((error) => log('home_failed', { error: errorText(error) }));
    return thresholdChanged(thresholds, settings.version !== version);
  }

  /** The thread about a job: under its card, or under the news about its proposal when it was never suggested here. */
  private async threadOf(jobId: string): Promise<string | null> {
    const { store } = this.services;
    const job = await store.job(jobId);
    if (job?.slack_ts) return job.slack_ts;
    const application = await store.applicationForJob(jobId);
    const news = application && (await store.messages.current(newsKey(application.proposal_id)));
    return news?.ts ?? null;
  }

  // Job cards

  private async cardData(job: JobRow): Promise<CardData> {
    const { store, policy, settings } = this.services;
    const [assessment, previous, draft, balance, application, seen, preview] = await Promise.all([
      store.assessment(job.id), store.previousAssessment(job.id), store.draft(job.id), store.connectsBalance(), store.applicationForJob(job.id), store.lastBids(job.id), store.readyPreview(job.id),
    ]);
    const [look] = application ? await store.proposalStates(application.proposal_id, 1) : [];
    const state = look?.state ?? null;
    const bids = bidsLine((seen?.boost ?? null) as Parameters<typeof bidsLine>[0]);
    return {
      job, assessment, previous, draft, balance, application, state, preview,
      review: await this.services.review.peek(job.id),
      bids: seen && bids ? { text: bids, at: seen.at } : null,
      boost: application ? await store.boostState(application, job, state, settings.current) : null,
      strategies: policy.strategies, evidence: policy.evidence, settings: settings.current,
    };
  }

  /** Posts the card of a job, or updates it. While a tap is handled, what was chosen stands in for its buttons. */
  async card(jobId: string): Promise<void> {
    await this.drawCard(jobId);
  }

  /** Returns the names of the buttons that the card has now. */
  private drawCard(jobId: string): Promise<string[]> {
    return this.outbox.inTurn(`card:${jobId}`, async () => {
      const { store } = this.services;
      const job = (await store.job(jobId))!;
      const data: CardData = { ...(await this.cardData(job)), busy: this.busy.get(jobId) };
      const { main, more } = jobCard(data);
      const text = cardTitle(data);
      let thread = job.slack_ts;
      if (thread) {
        await this.outbox.update({ channel: job.slack_channel!, ts: thread }, text, main);
      } else {
        const sent = await this.outbox.send(text, main);
        thread = sent.ts;
        await store.patch(jobId, { slack_channel: sent.channel, slack_ts: sent.ts });
      }
      const urgent = ['notify_queued', 'awaiting_user'].includes(job.stage) && jobUrgency(job, data.settings.policy) === 'now';
      if (urgent) this.urgentCards.add(jobId);
      else this.urgentCards.delete(jobId);
      await this.threadPages(jobId, thread, more);
      return main.flatMap((b) => (b.type === 'actions' ? b.elements : [])).filter((e: Block) => e.type === 'button').map((e: Block) => e.text.text as string);
    });
  }

  async ready(jobId: string): Promise<void> {
    const { store } = this.services;
    const [job, assessment, previous, draft] = await Promise.all([store.job(jobId), store.assessment(jobId), store.previousAssessment(jobId), store.draft(jobId)]);
    const shown = await store.shownOnCard(jobId);
    const assessed = shown !== undefined && assessment !== undefined && assessment.version > shown.assessment;
    const written = shown !== undefined && draft?.author === 'claude' && draft.version > shown.draft;
    let news: string | null = null;
    if (assessed && !written && job!.disposition === 'skip') {
      news = `*I would ${previous?.disposition === 'skip' ? 'still skip this one' : 'skip this one now'}.* ${matchText(assessment, previous)}\nNothing is closed. You decide on the card.`;
      await store.patch(jobId, { last_result: `Assessed again with what you told me, ${slackTime(new Date())}.` });
    } else if (assessed && !written) {
      news = `*I would ${previous && previous.disposition !== 'skip' ? 'still ' : ''}apply.* ${matchText(assessment, previous)}`;
    } else if (written) {
      news = `*Draft ${draft!.version} is on the card.* ${assessed ? matchText(assessment, previous) : (job!.last_result ?? '')}`;
      if (assessed) await store.patch(jobId, { last_result: `Draft ${draft!.version} is written with what you told me, ${slackTime(new Date())}.` });
    }
    const invited = job!.invitation_uid !== null;
    if (shown && invited && !shown.invited) {
      await store.patch(jobId, { last_result: `*The client invited you to this job*, ${slackTime(new Date())}.${draft ? ` Draft ${draft.version} is ready for your answer.` : ''}` });
      await this.repost(jobId);
    } else await this.card(jobId);
    if (news) await this.note(jobId, news, { mention: true, replaced_draft: written && shown!.draft > 0 ? shown!.draft : undefined });
    await store.saveShownOnCard(jobId, { assessment: assessment?.version ?? 0, draft: draft?.version ?? 0, invited });
  }

  async repost(jobId: string): Promise<string[]> {
    const { store } = this.services;
    const before = (await store.job(jobId))!;
    await store.patch(jobId, { slack_ts: null, slack_channel: null });
    const buttons = await this.drawCard(jobId);
    if (!before.slack_ts) return buttons;
    const old = { channel: before.slack_channel!, ts: before.slack_ts };
    const after = (await store.job(jobId))!;
    await store.messages.add({
      ...old, type: 'card', key: `card:${old.ts}`, job_id: jobId, proposal_id: null, purpose: null, urgency: 'info',
      text: `The card of "${before.title}"`, content: {}, status: 'replaced',
    });
    await this.outbox.shrink(old, before.title, { channel: after.slack_channel!, ts: after.slack_ts! });
    return buttons;
  }

  /** Keeps the parts of a card that did not fit into its message up to date in the thread. */
  private async threadPages(jobId: string, thread: string, pages: Block[][]): Promise<void> {
    const key = `card_pages:${jobId}`;
    const saved = await getValue<{ thread: string; ts: string[] }>(this.sql, key);
    const known = saved?.thread === thread ? saved.ts : [];
    const { channel } = this.outbox;
    const ts: string[] = [];
    for (const [i, blocks] of pages.entries()) {
      const text = detailsTitle(blocks);
      if (known[i]) await this.outbox.update({ channel, ts: known[i] }, text, blocks);
      ts.push(known[i] ?? (await this.outbox.send(text, blocks, thread)).ts);
    }
    for (const extra of known.slice(pages.length)) await this.app.client.chat.delete({ channel, ts: extra });
    if (ts.length > 0 || known.length > 0) await setValue(this.sql, key, { thread, ts });
  }

  // News about proposals

  async news(item: ProposalNews): Promise<void> {
    const { headline, about, reason, connects = null, purpose, application } = item;
    const { proposal_id, job_id } = application;
    const { messages } = this.services.store;
    const key = newsKey(proposal_id);
    await this.outbox.inTurn(key, async () => {
      const current = await messages.current(key);
      const content: NewsContent = { headline, about, reason, connects, result: null, outcome: null };
      const text = newsText({ purpose, content, application });
      // An amount that Chris has just named always gets its button.
      const place = connects === null ? placeNews(current, purpose) : 'new';
      await this.services.store.saveAdvice(proposal_id, { purpose, headline, reason, connects }, place);
      if (place === 'none') return;
      if (place === 'reply') return this.outbox.reply(current!.ts, `*${escape(headline)}*\n${escapeText(reason)}`);
      if (place === 'update') {
        await messages.change(current!, { text, content: { ...content, result: current!.content.result ?? null } });
        return this.draw(proposal_id);
      }
      const status = waitsForChris(purpose) ? 'open' : 'done';
      const data = await this.newsData(proposal_id, purpose, content, status);
      const sent = await this.outbox.send(newsTitle(data), newsBlocks(data));
      if (current) await messages.change(current, { status: 'replaced' });
      await messages.add({ ...sent, type: 'proposal_news', key, job_id, proposal_id, purpose, urgency: PURPOSE_ASKS[purpose].urgency, text, content: { ...content }, status });
      if (current) await this.outbox.shrink(current, `${PURPOSE_ASKS[current.purpose!].title}: ${application.job_title}`, sent);
    });
  }

  private async newsData(proposalId: string, purpose: NewsData['purpose'], content: NewsContent, status: string): Promise<NewsData> {
    const { store, settings } = this.services;
    const application = (await store.application(proposalId))!;
    const [job, [look], ready] = await Promise.all([store.job(application.job_id), store.proposalStates(proposalId, 1), store.readyPreview(application.job_id)]);
    const state = look?.state ?? null;
    return {
      purpose, content, application, state, open: status === 'open', auto: job?.auto_boost ?? null,
      boost: await store.boostState(application, job, state, settings.current),
      preview: purpose === 'boost' && ready?.type === 'boost' ? ready : undefined,
      settings: settings.current,
    };
  }

  private async draw(proposalId: string, busy?: string): Promise<void> {
    const current = await this.services.store.messages.current(newsKey(proposalId));
    if (!current?.purpose) return;
    const data: NewsData = { ...(await this.newsData(proposalId, current.purpose, current.content as NewsContent, current.status)), busy };
    await this.outbox.update(current, newsTitle(data), newsBlocks(data));
  }

  /** Draws the news message of a proposal again, when there is one. */
  private drawNews(proposalId: string, busy?: string): Promise<void> {
    return this.outbox.inTurn(newsKey(proposalId), () => this.draw(proposalId, busy));
  }

  // Messages from clients

  /** Draws the message of a client, and posts it when it is new. One of the night is not posted before Chris is told. */
  async clientMessage(id: number, { told }: { told?: string } = {}): Promise<void> {
    const { store, settings } = this.services;
    const { messages } = store;
    const room = (await store.clientMessages.get(id))?.room_id;
    if (!room) return;
    const key = roomKey(room);
    await this.outbox.inTurn(key, async () => {
      const message = (await store.clientMessages.get(id))!;
      if (!message.alerted_at) return;
      const current = await messages.current(key);
      const known = current?.content.id === id ? current : undefined;
      const open = message.status === 'waiting' || message.status === 'chris_answers' || message.status === 'sending';
      const [title, blocks] = [clientMessageTitle(message), clientMessageBlocks(message, settings.current.messages)];
      if (known) {
        await this.outbox.update(known, title, blocks);
        await messages.change(known, { status: open ? 'open' : 'done', text: clientMessageText(message) });
      } else if (message.status === 'waiting' || (message.status === 'answered' && isAutomatic(message.reply_type))) {
        const sent = await this.outbox.send(title, blocks);
        if (current) await messages.change(current, { status: 'replaced' });
        await messages.add({ ...sent, type: 'client_message', key, job_id: message.job_id, proposal_id: null, purpose: null, urgency: 'now', text: clientMessageText(message), content: { id }, status: open ? 'open' : 'done' });
        if (current) await this.outbox.shrink(current, `An earlier message from ${message.client}`, sent);
      }
      const thread = (await messages.current(key))?.ts;
      const wanted = isAutomatic(message.reply_type) || message.status === 'waiting';
      if (told && thread) await this.outbox.reply(thread, told, { mention: wanted && !isQuiet(settings.current) });
    });
  }

  /** Takes something off the list because Chris says that nothing is left to do there (FR-053). Nothing is sent to a client. */
  async clear(task: string): Promise<string> {
    const { store, conversations } = this.services;
    const gone = 'This was not on your list any more, so nothing changed.';
    const id = clientTaskId(task);
    if (id !== null) {
      if (!Number.isInteger(id)) throw new Error('No message of a client has that name.');
      await store.recordAction(this.userId, 'client_done', null, { client_message: id });
      if (!(await conversations.close(id))) return gone;
      await this.clientMessage(id);
      return 'Off your list, without an answer. If this client writes again, I look at that anew.';
    }
    const current = await store.messages.current(task);
    if (current?.status !== 'open') return gone;
    if (current.type === 'alert') await this.outbox.resolve(task.slice('alert:'.length), 'Seen');
    else if (current.proposal_id && current.job_id) {
      const boost = current.purpose === 'boost';
      // A price that waits for the confirmation goes too, so that the message shows no old button.
      if (boost && (await store.readyPreview(current.job_id))) await this.goBack(current.job_id);
      await this.settleNews(boost ? 'news_dismiss' : 'news_done', current.proposal_id, current.ts);
    } else return 'This one is settled with the buttons on its message.';
    return 'Off your list.';
  }

  private settleNews(id: keyof typeof SETTLE_NEWS, proposalId: string, thread: string | null): Promise<void> {
    const { store } = this.services;
    const { choice, ...outcome } = SETTLE_NEWS[id];
    return this.onProposal('news', proposalId, thread, choice, async () => {
      await store.recordAction(this.userId, id, (await store.application(proposalId))!.job_id, { proposal_id: proposalId });
      return outcome;
    });
  }

  async review(items: ProposalNews[]): Promise<void> {
    if (items.length === 0) return;
    const sent = await this.outbox.send('🔎 Your live proposals, reviewed', reviewBlocks(items));
    const text = items.map((i) => `${i.application.job_title} (proposal ${i.application.proposal_id}, job ${i.application.job_id}): ${i.headline}. ${i.reason}`).join('\n');
    await this.logPlain(sent, 'review', text);
    for (const item of items) if (waitsForChris(item.purpose)) await this.news(item);
  }

  // The stack of suggested jobs

  /** The message about the stack as it was drawn last, so that an unchanged one is not sent again. */
  private stackDrawn = '';

  async stack(view: StackView, fresh: boolean): Promise<void> {
    await this.outbox.inTurn(STACK_KEY, async () => {
      const { messages } = this.services.store;
      const { title, text, blocks, urgency, open } = stackMessage(view, this.services.settings.current);
      const current = await messages.current(STACK_KEY);
      const drawn = JSON.stringify(blocks);
      const status = open ? 'open' : 'done';
      if (!fresh) {
        if (!current || drawn === this.stackDrawn) return;
        await this.outbox.update(current, title, blocks);
        await messages.change(current, { text, urgency, status });
      } else {
        const sent = await this.outbox.send(title, blocks);
        if (current) await messages.change(current, { status: 'replaced' });
        await messages.add({ ...sent, type: 'stack', key: STACK_KEY, job_id: null, proposal_id: null, purpose: null, urgency, text, content: {}, status });
        if (current) await this.outbox.shrink(current, 'An earlier message about the jobs to review', sent);
      }
      this.stackDrawn = drawn;
    });
  }

  /** Keeps what a message says that never changes, so that a reply to it can be understood. */
  private async logPlain(sent: { channel: string; ts: string }, type: 'review' | 'summary', text: string): Promise<void> {
    await this.services.store.messages.add({ ...sent, type, key: `${type}:${sent.ts}`, job_id: null, proposal_id: null, purpose: null, urgency: 'info', text, content: {}, status: 'done' });
  }

  // What Chris does

  /** Handles something Chris chose for a job: the buttons go at once, then the result is on the card and in the thread. */
  private async onJob(jobId: string, thread: string | null, choice: string, run: () => Promise<Outcome>): Promise<Outcome> {
    const outcome = await this.whileBusy(jobId, chose(choice), () => this.card(jobId), run);
    await this.outbox.reply(thread, outcome.detail ? `${outcome.result}\n${outcome.detail}` : outcome.result);
    return outcome;
  }

  /** Chris has decided on a job, as long as that worked: in a review, the next job may follow (FR-051). */
  private async decided(jobId: string, outcome: Outcome): Promise<void> {
    if (!outcome.failed) await this.services.review.decided(jobId);
  }

  /** Shows on the card of a job what Chris chose, until that is done. When they chose something else meanwhile, the card belongs to that. */
  private async whileBusy(jobId: string, busy: string, draw: () => Promise<void>, run: () => Promise<Outcome>): Promise<Outcome> {
    this.busy.set(jobId, busy);
    const newest = () => this.busy.get(jobId) === busy;
    try {
      await draw();
      const outcome = await outcomeOf(run);
      if (newest()) {
        this.busy.delete(jobId);
        await this.services.store.patch(jobId, { last_result: cut(outcome.result, 600) });
        await draw();
      }
      return outcome;
    } finally {
      if (newest()) this.busy.delete(jobId);
    }
  }

  /**
   * The same for a submitted proposal, which may have a card, a news message, or both. A step of a boost leaves news about
   * something else alone. A step without an outcome means that the message still, or again, waits for Chris.
   */
  private async onProposal(type: 'boost' | 'news', proposalId: string, thread: string | null, choice: string, run: () => Promise<Outcome>): Promise<void> {
    const { store } = this.services;
    const { messages } = store;
    const application = await store.application(proposalId);
    if (!application) throw new Error('This proposal has not been read from Upwork yet. Try again in a minute.');
    const job = await store.job(application.job_id);
    const news = async () => {
      const current = await messages.current(newsKey(proposalId));
      return type === 'news' || current?.purpose === 'boost' ? current : undefined;
    };
    const busy = chose(choice);
    const drawCard = async () => void (job?.slack_ts && (await this.card(job.id)));
    const act = async (): Promise<Outcome> => {
      if (await news()) await this.drawNews(proposalId, busy);
      const done = await outcomeOf(run);
      const current = await news();
      if (current) await messages.change(current, { content: { ...current.content, result: done.result, outcome: done.outcome ?? null }, status: done.outcome ? 'done' : 'open' });
      return done;
    };
    const { result, detail } = job ? await this.whileBusy(job.id, busy, drawCard, act) : await act();
    if (await news()) await this.drawNews(proposalId);
    await this.outbox.reply(thread, detail ? `${result}\n${detail}` : result);
  }

  private async prepare(jobId: string): Promise<Outcome> {
    const { store, submission, jobs } = this.services;
    const result = await submission.prepare(this.userId, jobId);
    switch (result.type) {
      case 'ready':
        return {
          result: `Preview ready, ${slackTime(new Date())}. Nothing is sent until you tap *Submit* on the card.`,
          ...(result.preview.details?.notes.length ? { detail: escape(result.preview.details.notes.join('\n')) } : {}),
        };
      case 'questions': {
        await jobs.answerScreening(jobId, result.questions);
        return {
          result: `The client asks ${result.questions.length} screening questions. I am writing the answers and tell you when the new draft is ready.`,
          detail: result.questions.map((q) => `• ${escape(q)}`).join('\n'),
        };
      }
      case 'needs_page':
        return { result: '⚠️ Upwork did not open the job page for me, so I cannot see whether the client asks questions. Tap *Paste the questions* on the card and paste them from the job on Upwork, or write none, and I prepare it from that. Nothing was sent.' };
      case 'superseded':
        return { result: 'I stopped preparing the preview, because you asked for something else. Nothing was sent.' };
      case 'unavailable':
        await store.advance(jobId, 'awaiting_user', 'closed', { closed_reason: result.reason, disposition: 'closed' });
        return { result: `You cannot apply any more: ${escape(result.reason)}` };
      case 'blocked':
        return { result: `⚠️ ${escape(result.reason)}` };
    }
  }

  private async checkBoost(proposalId: string, connects: number | null): Promise<Outcome> {
    const result = await this.services.submission.prepareBoost(this.userId, proposalId, connects);
    if (result.type === 'ready') {
      return { result: `${result.preview.connects_boost} Connects take a top slot right now. Nothing is spent until you confirm.`, detail: bidsLine(result.preview.details?.boost ?? null) };
    }
    if (result.type === 'unavailable') return { result: escape(result.reason), outcome: 'No boost possible' };
    if (result.type !== 'blocked') return { result: '⚠️ Upwork did not give a price for the boost. Nothing was spent.' };
    const refusal = (await this.services.store.application(proposalId))?.boost_refusal;
    const beyondBalance = Boolean(refusal?.needed && refusal.affordable !== null && refusal.needed > refusal.affordable);
    return {
      result: `⚠️ ${escape(result.reason)}`,
      ...(beyondBalance ? { outcome: 'A boost costs more than you have' } : {}),
    };
  }

  private async confirm(previewId: string, hash: string, boostMax: number): Promise<Outcome> {
    const result = await this.services.submission.confirm(this.userId, previewId, hash, boostMax);
    if (result.type === 'blocked') {
      await this.expirePreviews();
      return { result: `⚠️ ${escape(result.reason)}` };
    }
    if (result.type === 'unavailable') {
      return { result: `Upwork did not take it: ${result.reason}. ${result.verified ? 'Nothing was sent and no Connects were spent.' : 'I could not check your proposals afterwards, so look there to be sure that nothing was sent.'}`, outcome: 'The job is gone' };
    }
    if (result.type === 'failed') {
      const { at, error, trace_id, verified } = result.failure;
      const { job_id } = (await this.services.store.preview(previewId))!;
      return {
        result: `⚠️ *Upwork did not submit it*, ${slackTime(new Date(at))}. ${verified ? 'Nothing was sent.' : 'I could not check whether something was sent.'}`,
        detail: [
          `Upwork only said: ${escape(error)}`,
          'If you want to ask Upwork Support about it, this is what they need:',
          `> My proposal for job ${job_id} was not submitted through the Upwork MCP server. The confirmation failed with "${escape(error)}" at ${at}${trace_id ? `, trace ID ${trace_id}` : ''}.`,
        ].join('\n'),
      };
    }
    const { preview, proposal } = result;
    const unlisted = proposal ? '' : ' Upwork does not list it yet; the next look confirms it.';
    if (preview.type === 'boost') {
      return { result: `✅ Boosted with ${preview.connects_boost} Connects, ${slackTime(new Date())}.${unlisted}`, outcome: `Boosted with ${preview.connects_boost} Connects` };
    }
    return {
      result: `✅ Submitted${preview.connects_base === null ? '' : ` for ${preview.connects_base} Connects`}, ${slackTime(new Date())}.${unlisted}`,
      detail: `I follow it from here, and tell you when the client does something that matters.${boostMax > 0 ? ` Once they open or answer proposals, I boost it by myself for at most ${boostMax} Connects.` : ''}`,
    };
  }

  private async goBack(jobId: string): Promise<Outcome> {
    await this.services.submission.cancel(this.userId, jobId);
    return { result: 'You went back. Nothing was sent, and no Connects were spent.' };
  }

  /**
   * Goes on after the questions: with answers through a new assessment, without any with the proposal as it is, or by
   * writing it. Each is a decision, except the preview, because Submit follows on the same card.
   */
  private async answered(jobId: string, changes: JobChanges): Promise<void> {
    const { store, jobs } = this.services;
    const { slack_ts } = (await store.job(jobId))!;
    await store.patch(jobId, { answered: true });
    const given = [...changes.answers.map((a) => `• ${escape(a.question)} *${escape(a.answer)}*`), ...(changes.facts ? [`• ${escape(changes.facts)}`] : [])];
    if (given.length > 0) {
      return this.decided(jobId, await this.onJob(jobId, slack_ts, 'answer the questions', async () => ({ result: await jobs.respond(jobId, changes), detail: given.join('\n') })));
    }
    if (await store.draft(jobId)) return void (await this.onJob(jobId, slack_ts, 'go on without answers', () => this.prepare(jobId)));
    await this.decided(jobId, await this.onJob(jobId, slack_ts, 'go on without answers', async () => ({ result: await jobs.write(jobId) })));
  }

  /** Why a boost that waits for Chris has had its moment, or null. */
  private async boostEnded(proposalId: string, { content, status }: MessageRow): Promise<Partial<NewsContent> | null> {
    const { boost, preview, application } = await this.newsData(proposalId, 'boost', content as NewsContent, status);
    if (preview) return null;
    if (application.boosted) return { result: 'Upwork shows this proposal as boosted now.', outcome: 'Boosted' };
    if (boost?.closed) return { result: `The window for this has closed: ${boost.closed}. Nothing was spent.`, outcome: 'Too late for a boost' };
    if (boost?.waiting) return { result: `The moment has passed: ${boost.waiting}. Nothing was spent. I ask again when the client comes back.`, outcome: 'No boost now, the client went quiet', lapsed: true };
    return null;
  }

  /** Keeps messages true: previews that ran out, tasks that ended by themselves, and urgency that is over. */
  async sweep(): Promise<void> {
    const { store, settings } = this.services;
    await this.sendHeldAlerts();
    await this.expirePreviews();
    for (const message of await store.messages.waiting()) {
      if (!message.purpose || !message.proposal_id) continue;
      const ended = message.purpose === 'boost' ? await this.boostEnded(message.proposal_id, message) : taskEnded(message.purpose, (await store.application(message.proposal_id))!);
      if (!ended) continue;
      await store.messages.change(message, { status: 'done', content: { ...message.content, ...ended } });
      await this.drawNews(message.proposal_id);
    }
    for (const id of [...this.urgentCards]) {
      const job = await store.job(id);
      if (job && jobUrgency(job, settings.current.policy) !== 'now') await this.card(id);
    }
  }

  private async expirePreviews(): Promise<void> {
    const { store } = this.services;
    for (const { type, job_id, proposal_id } of await store.expirePreviews()) {
      const result = `The preview ran out, because it only counts for a short time. Nothing was ${type === 'boost' ? 'spent' : 'sent'}. Start again when you are ready.`;
      await store.patch(job_id, { last_result: result });
      const card = (await store.job(job_id))?.slack_ts;
      if (card) await this.card(job_id);
      const current = proposal_id ? await store.messages.current(newsKey(proposal_id)) : undefined;
      if (current) {
        await store.messages.change(current, { content: { ...current.content, result } });
        await this.drawNews(proposal_id!);
      }
      const thread = current?.ts ?? card;
      if (thread) await this.outbox.reply(thread, result);
    }
  }

  // Events

  private register(): void {
    // One gate for every event: anyone else is ignored and logged (SR-005).
    this.app.use(async ({ body, context, next }) => {
      const b = body as Record<string, any>;
      const actor = b.user?.id ?? b.user_id ?? b.event?.user ?? context.userId;
      if (actor === this.userId) {
        this.chrisActiveAt = Date.now();
        this.services.review.touch();
        await next();
      }
      else if (b.type !== 'event_callback') log('slack_actor_rejected', { actor, type: b.type });
    });
    this.app.error(async (error) => log('slack_error', { error: errorText(error) }));
    this.registerButtons();
    this.registerModals();

    this.app.message(async ({ message }) => {
      const m = message as Record<string, any>;
      if (m.subtype || m.bot_id || !m.text) return;
      const { job, about, client_message } = m.thread_ts ? await this.subjectOf(m.thread_ts) : { job: undefined, about: null };
      // Chris is there, so nothing may go to the client on its own any more.
      if (client_message) await this.holdReply(client_message);
      await this.services.commands.receive(m.text, { thread: m.thread_ts ?? m.ts, starts_thread: !m.thread_ts, job_id: job?.id ?? null, about });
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

  /** What a thread is about: its job, and what its first message says when that is more than a job card. */
  private async subjectOf(thread: string): Promise<{ job: JobRow | undefined; about: string | null; client_message?: number }> {
    const { store, commands } = this.services;
    const [logged, job] = await Promise.all([store.messages.at(thread), store.jobByThread(thread)]);
    if (logged?.type === 'client_message') return { job: logged.job_id ? await store.job(logged.job_id) : undefined, about: logged.text, client_message: logged.content.id };
    if (job || logged) return { job, about: logged?.text ?? null };
    // Chris's own messages start threads too. Their text is already part of the conversation.
    const own = await commands.threadOf(thread);
    if (own) return { job: own.job_id ? await store.job(own.job_id) : undefined, about: null };
    const about = await this.outbox.read(thread);
    const ids = new Set([...(about ?? '').matchAll(/~02(\d{15,})/g)].map(([, id]) => id));
    return { job: ids.size === 1 ? await store.job([...ids][0]) : undefined, about };
  }

  /** Writes the Home tab anew, with the list of jobs Chris last chose there. */
  async publishHome(): Promise<void> {
    const { store, claude, settings } = this.services;
    const list = this.homeList;
    const [state, last, steps, waiting, { jobs, total }, proposals] = await Promise.all([
      serviceState(store, claude, settings), funnel(this.sql), periods(this.sql), this.waiting(), listJobs(this.sql, list, 100), newestProposals(this.sql, 15),
    ]);
    const blocks = homeBlocks({ at: new Date(), timezone: settings.current.timezone, state, funnel: last, periods: steps, waiting, list, jobs, total, proposals, titles: settings.current.search_titles.length, help: HELP });
    await this.app.client.views.publish({ user_id: this.userId, view: { type: 'home', blocks: blocks as never } });
  }

  /** Everything that waits for Chris, each with the link to its message. */
  private async waiting(): Promise<(Outstanding & { url: string })[]> {
    const { store, settings } = this.services;
    const items = await outstanding(store, settings.current);
    return Promise.all(items.map(async (item) => ({ ...item, url: (await this.outbox.permalink(item)) ?? item.url })));
  }

  /** Sends what waits for Chris and what happened. Without `always`, nothing is sent when there is nothing to say. */
  async summary(hours: number, always: boolean): Promise<void> {
    const { store, claude, settings } = this.services;
    const [data, items] = await Promise.all([summary(store, claude, settings, hours), this.waiting()]);
    if (!always && items.length === 0 && data.changes.length === 0) return;
    const sent = await this.outbox.send(summaryTitle(items), summaryBlocks(data, items));
    await this.logPlain(sent, 'summary', items.map((i) => `${i.ask}: ${i.title}`).join('\n') || 'Nothing waits for Chris.');
  }

  private registerButtons(): void {
    const { store, jobs, settings } = this.services;
    interface Tap {
      value: string;
      trigger: string;
      thread: string | null;
    }
    /**
     * Errors go to the message's thread. A button that opens a window stays, because nothing has happened yet. One that
     * `interrupts` works while another tap on the same message is still being handled.
     */
    const on = (id: string | RegExp, run: (tap: Tap) => Promise<unknown>, { opens = false, interrupts = false } = {}) =>
      this.app.action(id, async ({ ack, body, action }) => {
        await ack();
        const b = body as Record<string, any>;
        const a = action as Record<string, any>;
        // A button in a table row carries its value in its action ID as well, and that one counts (`rowButton`).
        const value: string = String(a.action_id ?? '').split(ROW_VALUE)[1] ?? a.value ?? a.selected_option?.value;
        const thread: string | null = b.message?.thread_ts ?? b.message?.ts ?? null;
        const message: string | undefined = opens || interrupts ? undefined : b.message?.ts;
        if (message && this.handling.has(message)) return;
        if (message) this.handling.add(message);
        try {
          if (isSample(value) && !opens) await this.say('This is only a sample, so the button does nothing here.', thread);
          else await run({ value, trigger: b.trigger_id, thread });
        } catch (error) {
          log('slack_action_failed', { action: String(id), error: errorText(error) });
          await this.say(failure(error), thread);
        } finally {
          if (message) this.handling.delete(message);
        }
      });
    this.app.action('open_link', async ({ ack }) => ack());
    this.app.action('value', async ({ ack }) => ack());
    const open = (trigger_id: string, view: Block) => this.app.client.views.open({ trigger_id, view: view as never });

    on('answer', async ({ value, trigger }) => open(trigger, answersModal(await this.formData(value))), { opens: true });
    on('change', async ({ value, trigger }) => open(trigger, changeModal(withDraft(await this.formData(value)))), { opens: true });
    on('skip', async ({ value, trigger }) => open(trigger, skipModal(isSample(value) ? this.sample().job : (await store.job(value))!)), { opens: true });
    on('prepare', ({ value, thread }) => this.onJob(value, thread, 'Yes, prepare it', () => this.prepare(value)));
    on('paste_page', async ({ value, trigger }) => open(trigger, pastePageModal(isSample(value) ? this.sample().job : (await store.job(value))!)), { opens: true });
    on('write', async ({ value, thread }) => this.decided(value, await this.onJob(value, thread, 'write the proposal', async () => ({ result: await jobs.write(value) }))));
    on('stop', ({ value, thread }) => this.onJob(value, thread, 'Stop', async () => ({ result: await jobs.stop(value) })), { interrupts: true });
    on('keep_draft', async ({ value, thread }) => this.decided(value, await this.onJob(value, thread, 'go on with the draft', async () => ({ result: await jobs.keepDraft(value) }))));
    on('set_aside', async ({ value, thread }) => this.decided(value, await this.onJob(value, thread, 'wait for an invitation', async () => ({ result: await jobs.setAside(value) }))));
    on('reopen', ({ value, thread }) => this.onJob(value, thread, 'Reopen', async () => ({ result: await jobs.reopen(value) })));
    on('change_boost', async ({ value, trigger }) => {
      const job = (await store.job(value))!;
      const data = await this.cardData(job);
      await open(trigger, boostMaxModal(job, job.auto_boost?.max ?? (data.draft ? boostOf({ ...data, draft: data.draft }).max : 0)));
    }, { opens: true });
    on('work_out_bid', async ({ value, trigger }) => {
      const job = (await store.job(value))!;
      await open(trigger, workOutBidModal(job, job.auto_boost?.max ?? null));
    }, { opens: true });
    on('prepare_boost', async ({ value, thread }) => {
      const [proposalId, connects] = value.split('|');
      await this.onProposal('boost', proposalId, thread, 'check the boost price', () => this.checkBoost(proposalId, connects ? Number(connects) : null));
    });
    /** The second step of a proposal or a boost. */
    const onPreview = async (previewId: string, thread: string | null, choice: string, run: (preview: PreviewRow) => Promise<Outcome>): Promise<void> => {
      const preview = await store.preview(previewId);
      if (!preview) throw new Error('This preview is too old. Start again from the card.');
      if (preview.status === 'confirmed') return this.say('This was already done, so this tap changed nothing.', thread);
      if (preview.proposal_id) await this.onProposal('boost', preview.proposal_id, thread, choice, () => run(preview));
      else await this.onJob(preview.job_id, thread, choice, () => run(preview));
    };
    on('confirm', async ({ value, thread }) => {
      const [previewId, hash, boostMax] = value.split('|');
      await onPreview(previewId, thread, 'confirm', () => this.confirm(previewId, hash, Number(boostMax ?? 0)));
      // A submitted proposal is a decision; a boost is not about the review.
      const preview = await store.preview(previewId);
      if (preview?.type === 'proposal' && preview.status === 'confirmed') await this.services.review.decided(preview.job_id);
    });
    on('cancel_preview', ({ value, thread }) =>
      onPreview(value, thread, 'go back', async ({ type, job_id }) => ({ ...(await this.goBack(job_id)), ...(type === 'boost' ? { outcome: 'Not boosted' } : {}) })),
    );

    for (const id of Object.keys(SETTLE_NEWS) as (keyof typeof SETTLE_NEWS)[]) on(id, ({ value, thread }) => this.settleNews(id, value, thread));
    on('alert_done', ({ value }) => this.outbox.resolve(value, 'Seen'));

    const { conversations } = this.services;
    /** The value is the message, and which of the suggested answers to start from. */
    for (const id of REPLY_ACTIONS) on(id, async ({ value, trigger }) => {
      const [messageId, option] = value.split('|');
      const message = await store.clientMessages.get(Number(messageId));
      if (!message) throw new Error('This message is more than 30 days old, so I do not have it any more.');
      const held = await store.clientMessages.change(message.id, ['waiting'], { held: true });
      await open(trigger, replyModal(message, option === undefined ? undefined : message.analysis?.options[Number(option)]));
      if (held) await this.clientMessage(message.id);
    }, { opens: true });
    on('client_leave', async ({ value }) => {
      await conversations.leaveToChris(Number(value));
      await store.recordAction(this.userId, 'client_leave', null, { client_message: Number(value) });
      await this.clientMessage(Number(value));
    });
    on('client_done', async ({ value, thread }) => this.say(await this.clear(clientTask(Number(value))), thread));
    on('client_back', async ({ value }) => {
      await conversations.bringBack(Number(value));
      await this.clientMessage(Number(value));
    });

    /** A button on the Home tab: do it, then show the result there. */
    const onHome = (id: string | RegExp, run: (value: string) => Promise<void> | void) =>
      on(id, async ({ value }) => {
        await run(value);
        await this.publishHome();
      });
    onHome('home_refresh', () => {});
    onHome('home_check', async () => {
      for (const source of ['market', 'feed', 'search'] as const) await readNow(this.sql, source);
    });
    /** Pause and resume, from Home or from the message about the stack: both show the change at once. */
    const onPause = (id: string, change: () => Promise<void>) =>
      onHome(id, async () => {
        await change();
        await this.services.review.tick();
      });
    onPause('pause_everything', () => setPaused(this.sql, 'all', true));
    onPause('resume_everything', () => setPaused(this.sql, 'all', false));
    onPause('pause_suggestions', () => setPaused(this.sql, 'suggestions', true));
    onPause('resume_suggestions', () => setPaused(this.sql, 'suggestions', false));
    onPause('resume_all_but_suggestions', () => setPauses(this.sql, ['suggestions']));

    // The temporary threshold, and the settings that stay (FR-052). A window shows what is wrong next to each input.
    on('home_temporary_threshold', async ({ trigger }) => open(trigger, temporaryModal(settings.thresholds(), settings.current)), { opens: true });
    on('home_settings', async ({ trigger }) => open(trigger, settingsModal(settings.thresholds())), { opens: true });
    const onForm = <T>(id: string, read: (state: FormState) => FormResult<T>, change: (input: T) => Promise<Thresholds>) =>
      this.app.view(id, async ({ ack, view }) => {
        const form = read(view.state.values as unknown as FormState);
        if (form.type === 'invalid') return void (await ack({ response_action: 'errors', errors: form.errors }));
        await ack();
        try {
          await this.say(await this.changeThresholds(() => change(form.input)));
        } catch (error) {
          log('slack_modal_failed', { modal: id, error: errorText(error) });
          await this.say(failure(error));
        }
      });
    onForm('temporary_threshold', readTemporary, ({ value, days }) => settings.setTemporaryThreshold(value, days));
    onForm('settings', readSettings, (values) => settings.setStandardThresholds(values));

    // The review of suggested jobs (FR-051).
    const { review } = this.services;
    on('review_start', async ({ thread }) => {
      const why = await review.start();
      if (why) await this.say(why, thread);
    });
    on('review_next', ({ value }) => review.next(value), { interrupts: true });
    this.app.action('review_advance', async ({ ack, action }) => {
      await ack();
      const ticked = ((action as Record<string, any>).selected_options ?? []).length > 0;
      await review.setAdvance(ticked).catch((error) => log('slack_action_failed', { action: 'review_advance', error: errorText(error) }));
    });
    onHome('home_list', (list) => void (this.homeList = list as JobList));
    onHome(rowAction('home_assess'), async (id) => this.say(await jobs.analyze(id)));
    onHome(rowAction('home_clear'), async (task) => void (await this.clear(task)));
    // Skip on Home asks for the reason in the same window as the card's.
    on(rowAction('home_skip'), async ({ value, trigger }) => open(trigger, skipModal((await store.job(value))!)), { opens: true });
  }

  private sample() {
    return sampleCard(this.services.settings.current);
  }

  /** Chris reacted to a client's message, so it is theirs from now on. */
  private async holdReply(id: number): Promise<void> {
    if (await this.services.store.clientMessages.change(id, ['waiting'], { held: true })) await this.clientMessage(id);
  }

  private async formData(jobId: string) {
    if (isSample(jobId)) return this.sample();
    const { assessment, ...data } = await this.cardData((await this.services.store.job(jobId))!);
    if (!assessment) throw new Error('This job has not been assessed yet.');
    return { ...data, assessment };
  }

  private registerModals(): void {
    const { store, jobs, conversations } = this.services;
    this.app.view('client_reply', async ({ ack, view }) => {
      const text = readOne(view.state.values as unknown as FormState, 'reply') ?? '';
      const gaps = missingParts({ cover_letter: text, screening_answers: [] });
      const problem = !text ? 'Write the answer first, or use Cancel.' : gaps.length > 0 ? `Fill this in first: ${gaps.join(', ')}` : null;
      if (problem) return ack({ response_action: 'errors', errors: { reply: cut(problem, 300) } });
      await ack();
      const id = Number(view.private_metadata);
      const told = await conversations.send(id, text, 'chris').catch((error) => failure(error));
      await store.recordAction(this.userId, 'client_reply', null, { client_message: id, text });
      await this.clientMessage(id, { told });
    });
    /**
     * `check` reads the window and throws what is wrong with it, which then shows there. `run` does the work after the
     * window has closed, because Slack waits only three seconds.
     */
    const on = <T>(id: string, check: (state: FormState, jobId: string) => Promise<T>, run: (input: T, job: JobRow) => Promise<unknown>) =>
      this.app.view(id, async ({ ack, view }) => {
        const jobId = view.private_metadata;
        let input: T;
        try {
          input = await check(view.state.values as unknown as FormState, jobId);
        } catch (error) {
          const field: string = (view.blocks as Block[]).find((b) => b.type === 'input')!.block_id;
          await ack({ response_action: 'errors', errors: { [field]: errorText(error).slice(0, 300) } });
          return;
        }
        await ack();
        try {
          if (isSample(jobId)) await this.say(`This is only a sample. I read:\n\`\`\`${escape(JSON.stringify(input, null, 1)).slice(0, 3000)}\`\`\``);
          else await run(input, (await store.job(jobId))!);
        } catch (error) {
          log('slack_modal_failed', { modal: id, error: errorText(error) });
          await this.note(jobId, failure(error));
        }
      });

    on('answer', async (state, jobId) => readForm(state, await this.formData(jobId)), (changes, job) => this.answered(job.id, changes));
    on(
      'paste_page',
      async (state) => {
        const text = readOne(state, 'questions') ?? '';
        if (!text.trim()) throw new Error('Paste the questions, or write none.');
        return text;
      },
      (text, job) =>
        this.onJob(job.id, job.slack_ts, 'Prepare it with these questions', async () => {
          const n = await this.services.submission.pastePage(this.userId, job.id, text);
          const prepared = await this.prepare(job.id);
          return { ...prepared, result: `${n === 0 ? 'No questions, as you said.' : `${n} question${n === 1 ? '' : 's'} from you.`} ${prepared.result}` };
        }),
    );
    on(
      'change',
      async (state, jobId) => {
        const changes = readForm(state, await this.formData(jobId));
        if (isUnchanged(changes)) throw new Error('Nothing was changed. Use Cancel to close this window.');
        return changes;
      },
      (changes, job) =>
        this.onJob(job.id, job.slack_ts, 'Change something', async () => ({
          result: await jobs.respond(job.id, changes),
          ...(changes.instruction ? { detail: `You asked: ${escape(changes.instruction)}` } : {}),
        })),
    );
    on('change_boost', async (state) => readConnects(state), async (max, job) => this.note(job.id, await jobs.setBoostMax(job.id, max, { mayRaise: true })));
    on(
      'work_out_bid',
      async (state) => ({ boost: readBids(state), max: readConnects(state) }),
      async ({ boost, max }, job) => {
        const bid = suggestBid(boost, max, this.services.settings.current.boost.bidding);
        await this.note(job.id, bid
          ? `*Bid ${bid.connects} Connects*, for ${placeName(bid.place)} place. If Upwork asks for more than that at least, its minimum is enough. You cannot change the bid later.`
          : `No boost: even the cheapest place costs more than ${max} Connects.`, { mention: true });
      },
    );
    on(
      'skip',
      async (state) => {
        const read = (block: string) => readOne(state, block) ?? '';
        const exclude = read('exclude');
        if (exclude === 'a_keyword' && !read('keyword')) throw new Error('Enter the keyword to exclude.');
        return { reason: read('reason'), client: exclude === 'this_client', ...(exclude === 'a_keyword' ? { keyword: read('keyword') } : {}) };
      },
      async ({ reason, ...exclude }, job) => {
        await this.decided(job.id, await this.onJob(job.id, job.slack_ts, 'Skip', async () => ({ result: `${escape(await jobs.skip(job.id, reason, exclude))} *Reopen* brings it back as it was.` })));
        // A skip from the Home tab leaves its row there until the page is written anew.
        await this.publishHome();
      },
    );
  }

  /** A made-up job with every part of the card, to look at and to try the buttons on. */
  async postSample(settings: Settings): Promise<void> {
    const data = sampleCard(settings);
    const { main, more } = jobCard(data);
    const { ts } = await this.outbox.send(cardTitle(data), main);
    for (const page of more) await this.outbox.send(detailsTitle(page), page, ts);
  }

  private async command(name: string, argument: string, text: string): Promise<string> {
    const { store, jobs, proposals, commands } = this.services;
    switch (name) {
      case '':
      case 'status':
        return this.status();
      case 'pause':
      case 'resume':
        if (argument && !PAUSABLE.includes(argument as Pausable)) return `Name one of: ${PAUSABLE.join(', ')}, or nothing for all.`;
        await setPaused(this.sql, (argument as Pausable) || 'all', name === 'pause');
        if (name === 'resume') return 'Resumed.';
        return argument === 'suggestions' ? 'New job suggestions are paused. Jobs are still found and kept, and everything else goes on.' : 'Paused. Your own actions still work.';
      case 'review':
        return (await this.services.review.start()) ?? 'The review is under way: the card is in our conversation.';
      case 'threshold': {
        const asked = parseThreshold(argument);
        if (asked.type === 'show') return thresholdMessage(this.services.settings.thresholds());
        return this.changeThresholds((settings) => (asked.type === 'temporary' ? settings.setTemporaryThreshold(asked.value, asked.days) : settings.setStandardThresholds(asked.values)));
      }
      case 'analyze':
        return jobs.analyze(argument);
      case 'proposals':
        return `${await proposals.requestReview()} proposals are being reviewed.`;
      case 'summary':
        await this.summary(24, true);
        return 'The summary is in our conversation.';
      case 'help':
        return HELP;
      case 'exclude':
        if (!argument) return 'Add the keyword to exclude.';
        await store.exclude('keyword', argument, 'from /upwork exclude');
        return `New jobs containing "${argument}" will be skipped.`;
      default:
        // Anything else is a message in plain words.
        await commands.receive(text, { thread: null, starts_thread: true, job_id: null, about: null });
        return 'On it.';
    }
  }

  status(): Promise<string> {
    const { store, claude, settings } = this.services;
    return statusText(store, claude, settings);
  }
}

function withDraft<T extends { draft: DraftRow | undefined }>(data: T): T & { draft: DraftRow } {
  const { draft } = data;
  if (!draft) throw new Error('This job has no proposal yet. Tap "Yes, write it" on its card first.');
  return { ...data, draft };
}

const detailsTitle = (page: Block[]) => `More details: ${page.map((b) => b.title.text).join(', ')}`;
const chose = (choice: string) => `You chose *${choice}*, ${slackTime(new Date())}. Working on it…`;
const failure = (error: unknown) => `⚠️ That did not work: ${escape(errorText(error)).slice(0, 500)}`;

const isUnchanged = ({ answers, facts, instruction, edit, ...rest }: JobChanges) =>
  answers.length === 0 && !facts && !instruction && Object.keys(edit).length === 0 && Object.keys(rest).length === 0;

/** A failed action is a result too: it shows on the message, which gets its buttons back. */
async function outcomeOf(run: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await run();
  } catch (error) {
    log('slack_action_failed', { error: errorText(error) });
    return { result: failure(error), failed: true };
  }
}
