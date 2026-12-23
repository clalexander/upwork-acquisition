import type bolt from '@slack/bolt';
import type { MessageLog, MessageRow } from '../messages.ts';
import { headlineOf, type Urgency } from '../policy/attention.ts';
import { HOUR_MS } from '../time.ts';
import { actions, button, context, escape, opening, section, type Block } from './kit.ts';

type Client = InstanceType<typeof bolt.App>['client'];
export type Sent = Pick<MessageRow, 'channel' | 'ts'>;

/** A problem that was last seen longer ago than this counts as a new one. */
const PROBLEM_OVER_MS = 6 * HOUR_MS;
/** How often the log notes that a problem is still there. */
const STILL_THERE_MS = 10 * 60_000;

/** Sends to the conversation with Chris, and keeps every message that may have to change later in the log. */
export class Outbox {
  channel = '';
  readonly log: MessageLog;
  private readonly client: Client;
  private readonly userId: string;
  private readonly turns = new Map<string, Promise<unknown>>();
  private readonly links = new Map<string, string>();

  constructor(client: Client, log: MessageLog, userId: string) {
    this.client = client;
    this.log = log;
    this.userId = userId;
  }

  /** Finds the conversation with Chris, which is all that sending needs. */
  async open(): Promise<void> {
    const { channel } = await this.client.conversations.open({ users: this.userId });
    this.channel = channel!.id!;
  }

  /** Runs one change at a time for each key, so that two of them never post the same message. */
  inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
    const result = (this.turns.get(key) ?? Promise.resolve()).then(run, run);
    const settled = result.then(() => {}, () => {}).then(() => {
      if (this.turns.get(key) === settled) this.turns.delete(key);
    });
    this.turns.set(key, settled);
    return result;
  }

  async send(text: string, blocks?: Block[], thread?: string | null): Promise<Sent> {
    const sent = await this.client.chat.postMessage({
      channel: this.channel,
      text,
      ...(blocks ? { blocks: blocks as never } : {}),
      ...(thread ? { thread_ts: thread } : {}),
      unfurl_links: false,
    });
    return { channel: sent.channel!, ts: sent.ts! };
  }

  async update({ channel, ts }: Sent, text: string, blocks: Block[]): Promise<void> {
    await this.client.chat.update({ channel, ts, text, blocks: blocks as never });
  }

  /** Writes into a thread. Slack stays silent about replies in threads, unless they mention Chris. */
  async reply(thread: string | null, text: string, { mention = false, blocks = [] }: { mention?: boolean; blocks?: Block[] } = {}): Promise<void> {
    const full = `${mention ? `<@${this.userId}> ` : ''}${text}`.slice(0, 3900);
    await this.send(full, blocks.length > 0 ? [section(full), ...blocks] : undefined, thread);
  }

  async permalink({ channel, ts }: { channel: string | null; ts: string | null }): Promise<string | null> {
    if (!channel || !ts) return null;
    const known = this.links.get(ts);
    if (known) return known;
    const { permalink } = await this.client.chat.getPermalink({ channel, message_ts: ts }).catch(() => ({ permalink: undefined }));
    if (permalink) this.links.set(ts, permalink);
    return permalink ?? null;
  }

  /** Leaves one line in place of a message that a newer one has replaced, so that no old button stays. */
  async shrink(old: Sent, what: string, next: Sent): Promise<void> {
    const url = await this.permalink(next);
    await this.update(old, what, [context(`↘️ ${escape(what)}. ${url ? `<${url}|Go to the newest message>` : 'There is a newer message below.'}`)]);
  }

  /** What a message in this conversation says, for a reply to one that is not in the log. */
  async read(ts: string): Promise<string | null> {
    const { messages } = await this.client.conversations.history({ channel: this.channel, latest: ts, oldest: ts, inclusive: true, limit: 1 });
    const [message] = messages ?? [];
    return message ? [message.text, ...texts(message.blocks)].filter(Boolean).join('\n').slice(0, 3000) : null;
  }

  async alert(key: string, text: string, { urgency = 'decide', job_id = null }: { urgency?: Urgency; job_id?: string | null } = {}): Promise<void> {
    const name = `alert:${key}`;
    await this.inTurn(name, async () => {
      const ask = { title: urgency === 'info' ? 'For your information' : 'Something needs a look', urgency } as const;
      const blocks = [...opening(ask, []), section(text), ...(urgency === 'info' ? [] : [actions(name, [button('alert_done', 'Got it', key)])])];
      const title = `${headlineOf(ask)}: ${text}`;
      const current = await this.log.current(name);
      if (current?.status === 'open' && Date.now() - current.updated_at.getTime() < PROBLEM_OVER_MS) {
        const changed = current.text !== text;
        if (changed) await this.update(current, title, blocks);
        if (changed || Date.now() - current.updated_at.getTime() > STILL_THERE_MS) await this.log.change(current, { text });
        return;
      }
      if (current) await this.log.change(current, { status: 'replaced' });
      const sent = await this.send(title, blocks);
      await this.log.add({ ...sent, type: 'alert', key: name, job_id, proposal_id: null, purpose: null, urgency, text, content: {}, status: 'open' });
    });
  }

  /** Closes the message about a problem, when there is one: it is over, or Chris has seen it. */
  async resolve(key: string, how = 'Solved'): Promise<void> {
    const current = await this.log.current(`alert:${key}`);
    if (current?.status !== 'open') return;
    await this.log.change(current, { status: 'done' });
    await this.update(current, `${how}: ${current.text}`, [...opening({ title: how, urgency: 'info', icon: '✅' }, []), section(current.text)]);
  }
}

/** All texts and links in the blocks of a message, in order. */
function texts(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(texts);
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, v]) => (typeof v === 'string' ? (key === 'text' || key === 'url' ? [v] : []) : texts(v)));
}
