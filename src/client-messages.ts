import type { ClientReply } from './claude/schemas.ts';
import type { Sql } from './db.ts';
import type { AutomaticReplies } from './policy/client-replies.ts';
import type { RoomMessage } from './upwork/parse.ts';

/** `waiting`: urgent, and Chris is told in Slack. `later`: needs an answer, but is not urgent. `replaced`: the client wrote again. */
export type ClientMessageStatus = 'new' | 'waiting' | 'later' | 'chris_answers' | 'sending' | 'answered' | 'no_reply_needed' | 'replaced';
/** Who answered: Chris from Slack, Chris on Upwork, or the service on its own. */
export type ReplyType = 'chris' | 'on_upwork' | 'automatic_answer' | 'automatic_away';
export const isAutomatic = (type: ReplyType | null): boolean => type === 'automatic_answer' || type === 'automatic_away';

const OPEN = ['new', 'waiting', 'later', 'chris_answers', 'sending'] as const satisfies ClientMessageStatus[];
/** Upwork allows its data to be kept for 30 days at most (API & MCP Terms, 8.6). */
const KEPT = '30 days';

export interface ClientMessageRow {
  id: number;
  room_id: string;
  /** The newest message of the client, the one that waits for an answer. */
  story_id: string;
  room_type: string | null;
  client: string;
  /** The job it is about, when Chris applied to one. */
  job_id: string | null;
  topic: string | null;
  received_at: Date;
  /** The last messages of the room, oldest first. */
  thread: RoomMessage[];
  status: ClientMessageStatus;
  /** Null when Claude could not be asked. */
  analysis: ClientReply | null;
  automatic: AutomaticReplies | null;
  /** Chris reacted in Slack, so nothing goes out on its own any more. */
  held: boolean;
  /** When the message came to Slack. Null for one of the night that Chris does not know about yet. */
  alerted_at: Date | null;
  reply: string | null;
  reply_type: ReplyType | null;
  replied_at: Date | null;
  /** When an away message went out. The message stays open, because the client still waits for Chris. */
  away_at: Date | null;
  /** When the client last got an automatic message for an earlier message of this room. */
  automatic_before: Date | null;
  /** What happened last, for the message in Slack. */
  result: string | null;
  attempts: number;
  retry_at: Date | null;
}

type Patch = Partial<Omit<ClientMessageRow, 'id' | 'room_id' | 'story_id' | 'thread' | 'automatic_before'>>;

/** The messages of clients that wait, or waited, for an answer. */
export class ClientMessages {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  async get(id: number): Promise<ClientMessageRow | undefined> {
    const [row] = await this.sql<ClientMessageRow[]>`select m.*, ${this.automaticBefore()} from client_message m where id = ${id}`;
    return row;
  }

  private automaticBefore() {
    return this.sql`(
      select max(greatest(o.away_at, case when o.reply_type = 'automatic_answer' then o.replied_at end))
      from client_message o where o.room_id = m.room_id and o.id < m.id) as automatic_before`;
  }

  /** All that still need an answer, newest first. */
  async open(): Promise<ClientMessageRow[]> {
    return this.sql<ClientMessageRow[]>`select m.*, ${this.automaticBefore()} from client_message m where status in ${this.sql(OPEN)} order by received_at desc`;
  }

  /** What came up at night, and has not been in Slack yet, oldest first. */
  async untold(): Promise<{ id: number }[]> {
    return this.sql<{ id: number }[]>`
      select id from client_message where alerted_at is null and (status = 'waiting' or (status = 'answered' and reply_type = 'automatic_answer')) order by received_at`;
  }

  /** Saves an unanswered message. An earlier one of the same room is settled by it, because an answer now has to cover both. */
  async add(m: Pick<ClientMessageRow, 'room_id' | 'story_id' | 'room_type' | 'client' | 'job_id' | 'topic' | 'received_at' | 'thread'>): Promise<void> {
    await this.sql.begin(async (tx) => {
      const added = await tx`
        insert into client_message (room_id, story_id, room_type, client, job_id, topic, received_at, thread)
        values (${m.room_id}, ${m.story_id}, ${m.room_type}, ${m.client}, ${m.job_id}, ${m.topic}, ${m.received_at}, ${tx.json(m.thread as never)})
        on conflict (story_id) do nothing returning id`;
      if (added.length > 0) await tx`update client_message set status = 'replaced', updated_at = now() where room_id = ${m.room_id} and id <> ${added[0].id} and status in ${tx(OPEN)}`;
    });
  }

  /** Settles what was open in a room, because somebody answered there. Returns the IDs. */
  async answered(roomId: string, at: Date): Promise<number[]> {
    const rows = await this.sql<{ id: number }[]>`
      update client_message set status = 'answered', reply_type = 'on_upwork', replied_at = ${at}, updated_at = now()
      where room_id = ${roomId} and status in ${this.sql(OPEN)} and received_at < ${at} returning id`;
    return rows.map((r) => r.id);
  }

  /** Changes a message that is still in one of these states. False when it is not any more, so that two actions never both win. */
  async change(id: number, from: readonly ClientMessageStatus[], patch: Patch): Promise<boolean> {
    const values: Record<string, any> = { ...patch, updated_at: new Date() };
    for (const key of ['analysis', 'automatic'] as const) if (values[key]) values[key] = this.sql.json(values[key] as never);
    return (await this.sql`update client_message set ${this.sql(values)} where id = ${id} and status in ${this.sql(from)} returning id`).length > 0;
  }

  /** The oldest one that nobody has looked at and that has waited long enough. */
  async toJudge(unansweredMinutes: number): Promise<ClientMessageRow | undefined> {
    const [row] = await this.sql<ClientMessageRow[]>`
      select m.*, ${this.automaticBefore()} from client_message m where status = 'new' and received_at <= now() - ${`${unansweredMinutes} minutes`}::interval
        and (retry_at is null or retry_at <= now()) order by received_at limit 1`;
    return row;
  }

  /** Deletes what Upwork does not allow to be kept any longer, also from the messages in Slack's log and the issue log. */
  async forget(): Promise<void> {
    await this.sql`delete from client_message where received_at < now() - ${KEPT}::interval`;
    await this.sql`delete from slack_message where type = 'client_message' and created_at < now() - ${KEPT}::interval`;
    await this.sql`update ai_issue set context = context - 'input' - 'output' where step = 'reply' and last_seen_at < now() - ${KEPT}::interval`;
  }
}
