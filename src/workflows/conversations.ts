import { ClaudeUnavailableError, type ClaudeGateway } from '../claude/gateway.ts';
import { LoggedError } from '../claude/issues.ts';
import { trusted, untrusted } from '../claude/prompt.ts';
import { ClientReplySchema, type ClientReply } from '../claude/schemas.ts';
import { isAutomatic, type ClientMessageRow, type ClientMessageStatus, type ReplyType } from '../client-messages.ts';
import { getValue, log, setValue } from '../db.ts';
import { automaticPlan, automaticReplies, automaticText, isDisclosed } from '../policy/client-replies.ts';
import type { PolicyLibrary } from '../policy/library.ts';
import { isQuiet, localTime, type SettingsStore } from '../settings.ts';
import type { Store } from '../store.ts';
import { errorText } from '../text.ts';
import { HOUR_MS } from '../time.ts';
import { UpworkError, type UpworkGateway } from '../upwork/gateway.ts';
import { parseRoomMessages, parseRooms, type Room, type RoomMessage } from '../upwork/parse.ts';
import type { Notifier } from './notifier.ts';

/** Enough rooms for every conversation that moved since the last look. */
const ROOMS = 20;
/** Nearly always the whole conversation, with the cover letter at its start, which says what job it is about. */
const ROOM_MESSAGES = 100;
/** How much of a conversation Claude reads, and how much is stored. */
const THREAD_MESSAGES = 20;
const MESSAGE_LENGTH = 4000;
const CLAUDE_TRIES = 3;

/** Reads what clients write on Upwork, brings what is urgent and unanswered to Chris, and sends the answer. */
export class Conversations {
  private readonly store: Store;
  private readonly upwork: UpworkGateway;
  private readonly claude: ClaudeGateway;
  private readonly policy: PolicyLibrary;
  private readonly settings: SettingsStore;
  private readonly notifier: Notifier;

  constructor(store: Store, upwork: UpworkGateway, claude: ClaudeGateway, policy: PolicyLibrary, settings: SettingsStore, notifier: Notifier) {
    this.store = store;
    this.upwork = upwork;
    this.claude = claude;
    this.policy = policy;
    this.settings = settings;
    this.notifier = notifier;
  }

  private get messages() {
    return this.store.clientMessages;
  }

  /** Looks at the rooms where something was written since the last time. */
  read = async (): Promise<void> => {
    const { sql } = this.store;
    const rooms = parseRooms(await this.upwork.call('account', 'get_messages', 'list_rooms', { limit: ROOMS }));
    const before = (await getValue<Record<string, string>>(sql, 'rooms_seen')) ?? {};
    const oldest = Date.now() - this.settings.current.messages.max_age_hours * HOUR_MS;
    const seen = Object.fromEntries(rooms.filter((r) => before[r.id]).map((r) => [r.id, before[r.id]]));
    for (const room of rooms) {
      if (seen[room.id] === room.mark) continue;
      if (room.last_activity.getTime() >= oldest) await this.look(room, oldest);
      seen[room.id] = room.mark;
      await setValue(sql, 'rooms_seen', seen);
    }
    await this.messages.forget();
  };

  /** The messages of a room, oldest first, and the last word of a person in it. */
  private async roomMessages(roomId: string): Promise<{ all: RoomMessage[]; last: RoomMessage | undefined }> {
    const all = parseRoomMessages(await this.upwork.call('account', 'get_messages', 'list_messages', { room_id: roomId, limit: ROOM_MESSAGES }))
      .map((m): RoomMessage => (m.author === 'chris' && isDisclosed(m.text) ? { ...m, author: 'assistant' } : m));
    return { all, last: all.findLast((m) => m.author !== 'system' && m.author !== 'assistant') };
  }

  /** Stores the newest message of a room when the client waits for an answer, or settles what was open there. */
  private async look(room: Pick<Room, 'id' | 'type' | 'name'>, oldest = 0): Promise<RoomMessage | undefined> {
    const { all, last } = await this.roomMessages(room.id);
    if (!last) return undefined;
    if (last.author !== 'client') {
      for (const id of await this.messages.answered(room.id, new Date(last.at))) await this.notifier.clientMessage(id);
      return last;
    }
    if (Date.parse(last.at) < oldest) return last;
    const letter = all.find((m) => m.author === 'chris')?.text;
    const application = letter ? await this.store.applicationByLetter(letter) : undefined;
    const job = application && (await this.store.job(application.job_id));
    await this.messages.add({
      room_id: room.id, story_id: last.id, room_type: room.type, client: last.name ?? room.name,
      job_id: job?.id ?? null, topic: application?.job_title ?? null, received_at: new Date(last.at),
      thread: all.slice(-THREAD_MESSAGES).map((m) => ({ ...m, text: m.text.slice(0, MESSAGE_LENGTH) })),
    });
    return last;
  }

  /** Whether this is still the last word in its room. If not, what has happened there is stored. */
  private async isCurrent(m: ClientMessageRow): Promise<boolean> {
    return (await this.look({ id: m.room_id, type: m.room_type, name: m.client }))?.id === m.story_id;
  }

  /**
   * Judges one message that Chris has not answered on Upwork in time. Only an urgent one goes to Slack. At night it is
   * judged for the away message alone, and Slack has to wait for the morning.
   */
  judge = async (): Promise<boolean> => {
    const { messages: rules } = this.settings.current;
    const night = isQuiet(this.settings.current);
    if (night && rules.automatic_reply === 'none') return false;
    const message = await this.messages.toJudge(rules.unanswered_minutes);
    if (!message) return false;
    let analysis: ClientReply | null = null;
    try {
      if (!(await this.isCurrent(message))) {
        // Normally that settled it already. What is left was taken back by the client.
        await this.messages.change(message.id, ['new'], { status: 'no_reply_needed' });
        return true;
      }
      analysis = await this.analyze(message);
    } catch (error) {
      log('judge_failed', { id: message.id, error: errorText(error).slice(0, 300) });
      const temporary = error instanceof UpworkError || (error instanceof ClaudeUnavailableError && error.type === 'api_down');
      if (temporary && message.attempts + 1 < CLAUDE_TRIES) {
        await this.messages.change(message.id, ['new'], { attempts: message.attempts + 1, retry_at: new Date(Date.now() + 5 * 60_000) });
        return true;
      }
      if (![ClaudeUnavailableError, UpworkError, LoggedError].some((known) => error instanceof known)) {
        await this.claude.issues.record('step_failed', errorText(error), { step: 'reply', job_id: message.job_id }, { client_message: message.id, stack: error instanceof Error ? error.stack : null });
      }
      // Chris hears about the message in any case, then without an analysis.
    }
    if (analysis && !(analysis.needs_reply && analysis.urgent)) {
      await this.messages.change(message.id, ['new'], { status: analysis.needs_reply ? 'later' : 'no_reply_needed', analysis });
      return true;
    }
    const automatic = analysis && automaticReplies(analysis, clientText(message), { links: this.policy.links, evidenceIds: this.policy.evidenceIds });
    if (automatic && automatic.problems.length > 0) log('automatic_reply_changed', { id: message.id, problems: automatic.problems });
    if (await this.messages.change(message.id, ['new'], { status: 'waiting', analysis, automatic, alerted_at: night ? null : new Date() })) await this.notifier.clientMessage(message.id);
    return true;
  };

  /** Brings the urgent messages of the night to Slack in the morning, with what the client got meanwhile. */
  tell = async (): Promise<boolean> => {
    if (isQuiet(this.settings.current)) return false;
    const [message] = await this.messages.untold();
    if (!message) return false;
    if (await this.messages.change(message.id, ['waiting', 'answered'], { alerted_at: new Date() })) await this.notifier.clientMessage(message.id);
    return true;
  };

  private async analyze(message: ClientMessageRow): Promise<ClientReply> {
    const { timezone } = this.settings.current;
    const job = message.job_id ? await this.store.job(message.job_id) : undefined;
    const now = new Date();
    const content = [
      trusted('facts', {
        now: now.toISOString(),
        chris_local_time: `${localTime(timezone, now).weekday} ${new Intl.DateTimeFormat('en-US', { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' }).format(now)} (${timezone})`,
        waiting_since: message.received_at,
        type_of_room: message.room_type,
        weekly_hours_chris_can_offer: this.policy.weeklyHours,
      }),
      ...(job ? [untrusted('job', { title: job.title, description: (job.detail?.description || job.summary.description).slice(0, 3000) })] : []),
      untrusted('conversation', message.thread.map(({ at, author, name, text }) => ({ at, author, name, text }))),
    ].join('\n\n');
    const { value } = await this.claude.ask('reply', message.job_id, ClientReplySchema, this.policy.reply, content, { urgent: true });
    return value;
  }

  /** Answers one urgent message that Chris left alone in Slack as well, or that came at night, when the settings allow it. */
  answerAlone = async (): Promise<boolean> => {
    const rules = this.settings.current.messages;
    const message = (await this.messages.open()).find((m) => {
      const plan = automaticPlan(m, rules);
      return 'at' in plan && plan.at.getTime() <= Date.now();
    });
    if (!message) return false;
    const { type, text } = automaticText(message.automatic!, rules.automatic_reply);
    const result = await this.send(message.id, text, type);
    await this.notifier.clientMessage(message.id, { told: result });
    return true;
  };

  /**
   * Sends an answer and returns what came of it. The message is claimed first and the room read once more, so a client is
   * never answered twice, never after Chris has answered, and never without regard to something newer.
   */
  async send(id: number, text: string, type: Exclude<ReplyType, 'on_upwork'>): Promise<string> {
    const from: ClientMessageStatus[] = isAutomatic(type) ? ['waiting'] : ['waiting', 'later', 'chris_answers'];
    const before = await this.messages.get(id);
    if (!before) return 'This message is more than 30 days old, so I do not have it any more.';
    if (!(await this.messages.change(id, from, { status: 'sending', reply: text, reply_type: type, result: null }))) return NOT_OPEN[before.status] ?? 'Nothing was sent.';
    await this.notifier.clientMessage(id);
    const giveBack = (result: string) => this.messages.change(id, ['sending'], { status: 'waiting', held: true, reply: null, reply_type: null, result });
    // Until the request goes out, every failure means that nothing was sent.
    let requested = false;
    try {
      if (!(await this.isCurrent(before))) {
        await giveBack('The conversation has changed on Upwork. Look there before you answer.');
        return NOT_OPEN[(await this.messages.get(id))!.status] ?? 'The conversation has changed on Upwork, so nothing was sent.';
      }
      requested = true;
      await this.upwork.call('interactive', 'send_message', 'send', { room_id: before.room_id, message: text });
    } catch (error) {
      const unclear = requested && (!(error instanceof UpworkError) || error.type === 'network');
      const arrived = unclear && (await this.arrived(before, text));
      if (!arrived) {
        log('reply_failed', { id, error: errorText(error).slice(0, 300), unclear });
        const result = `⚠️ ${arrived === null ? 'I could not check whether the message was sent. Look on Upwork before you send it again' : 'Nothing was sent'}: ${errorText(error).slice(0, 300)}`;
        await giveBack(result);
        return result;
      }
    }
    log('reply_sent', { id, type });
    const now = new Date();
    if (type === 'automatic_away') {
      const sent = { away_at: now, reply: null, reply_type: null };
      // It stays open for Chris, unless the room went on while this was sent.
      if (!(await this.messages.change(id, ['sending'], { ...sent, status: 'waiting' }))) await this.messages.change(id, ['answered', 'replaced'], { away_at: now });
      return 'You did not react, so the client got the away message. They still wait for your own answer.';
    }
    await this.messages.change(id, ['sending', 'answered', 'replaced'], { status: 'answered', reply: text, reply_type: type, replied_at: now });
    return isAutomatic(type) ? 'You did not react, so I answered the client.' : 'Your answer is sent.';
  }

  /** After a lost reply: whether the message is in the room. Null when that cannot be read either. */
  private async arrived({ room_id }: ClientMessageRow, text: string): Promise<boolean | null> {
    try {
      const { all } = await this.roomMessages(room_id);
      const last = all.findLast((m) => m.author !== 'system');
      return (last?.author === 'chris' || last?.author === 'assistant') && last.text.slice(0, 80) === text.trim().slice(0, 80);
    } catch {
      return null;
    }
  }

  /** Chris answers on Upwork. The message stays on the list until that has happened. */
  async leaveToChris(id: number): Promise<void> {
    await this.messages.change(id, ['waiting'], { status: 'chris_answers', held: true, result: null });
  }

  /** Chris says that this needs no answer. Nothing is sent, now or later. False when it was not open any more. */
  close(id: number): Promise<boolean> {
    return this.messages.change(id, ['new', 'waiting', 'later', 'chris_answers'], { status: 'no_reply_needed', held: true, result: null });
  }

  async bringBack(id: number): Promise<void> {
    await this.messages.change(id, ['chris_answers'], { status: 'waiting', result: null });
  }

  /** Puts an answer that Chris asked for in their own words first. Chris sends it with the button. */
  async suggest(id: number, text: string): Promise<string> {
    const message = await this.messages.get(id);
    if (!message) throw new Error('No message of a client with that ID is stored.');
    const { analysis } = message;
    if (!analysis) throw new Error('This message was not analyzed. Chris can write the answer with the button on it.');
    const own = { label: 'As you said', when: 'What you asked for here.', message: text };
    const options = [own, ...analysis.options.filter((o) => o.label !== own.label)].slice(0, 3);
    if (!(await this.messages.change(id, ['waiting', 'later', 'chris_answers'], { status: 'waiting', held: true, analysis: { ...analysis, options }, alerted_at: message.alerted_at ?? new Date(), result: null }))) return NOT_OPEN[message.status] ?? 'It is not open any more.';
    await this.notifier.clientMessage(id);
    return 'The answer is on the message as the first option. Nothing is sent until Chris taps it and sends it.';
  }
}

/** Why a message cannot be answered from Slack any more. */
const NOT_OPEN: Partial<Record<ClientMessageStatus, string>> = {
  answered: 'This was answered already, so nothing was sent.',
  replaced: 'The client wrote again meanwhile, so nothing was sent. The answer should cover that too; I look at it now.',
  sending: 'An answer is being sent right now, so this tap changed nothing.',
};

const clientText = ({ thread }: ClientMessageRow): string => thread.filter((m) => m.author === 'client').slice(-5).map((m) => m.text).join('\n');
