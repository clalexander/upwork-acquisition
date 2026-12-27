import type { Sql } from './db.ts';
import type { Purpose, Urgency } from './policy/attention.ts';

export interface MessageRow {
  channel: string;
  ts: string;
  /** `card` is only for a job card that a newer one has replaced. `stack` is about the suggested jobs to review (FR-051). */
  type: 'proposal_news' | 'client_message' | 'review' | 'alert' | 'summary' | 'card' | 'stack';
  /** What it is about. Only the newest message with a key is current; older ones are `replaced`. */
  key: string;
  job_id: string | null;
  proposal_id: string | null;
  purpose: Purpose | null;
  urgency: Urgency;
  /** What it says, in plain words, so that a reply in its thread can be understood. */
  text: string;
  /** What is needed to draw it again. */
  content: Record<string, any>;
  /** `open` while it waits for Chris. */
  status: 'open' | 'done' | 'replaced';
  created_at: Date;
  updated_at: Date;
}

/** The key of the message with news about a proposal. */
export const newsKey = (proposalId: string) => `proposal:${proposalId}`;
/** The key of the message about a conversation with a client. */
export const roomKey = (roomId: string) => `client:${roomId}`;
const CLIENT_TASK = 'client_message:';
/** Names a client's message on the list of what waits for Chris. Everything else there is named by the key of its message. */
export const clientTask = (id: number) => `${CLIENT_TASK}${id}`;
export const clientTaskId = (task: string): number | null => (task.startsWith(CLIENT_TASK) ? Number(task.slice(CLIENT_TASK.length)) : null);

/** The messages that were sent, except current job cards, which belong to their job. */
export class MessageLog {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  async current(key: string): Promise<MessageRow | undefined> {
    const [row] = await this.sql<MessageRow[]>`select * from slack_message where key = ${key} and status <> 'replaced'`;
    return row;
  }

  async at(ts: string): Promise<MessageRow | undefined> {
    const [row] = await this.sql<MessageRow[]>`select * from slack_message where ts = ${ts} order by created_at desc limit 1`;
    return row;
  }

  /** Saves a message that was just sent. The one it takes over from must be marked `replaced` first. */
  async add(m: Omit<MessageRow, 'created_at' | 'updated_at'>): Promise<void> {
    await this.sql`
      insert into slack_message (channel, ts, type, key, job_id, proposal_id, purpose, urgency, text, content, status)
      values (${m.channel}, ${m.ts}, ${m.type}, ${m.key}, ${m.job_id}, ${m.proposal_id}, ${m.purpose}, ${m.urgency}, ${m.text}, ${this.sql.json(m.content as never)}, ${m.status})`;
  }

  async change(m: Pick<MessageRow, 'channel' | 'ts'>, patch: Partial<Pick<MessageRow, 'status' | 'content' | 'text' | 'purpose' | 'urgency'>>): Promise<void> {
    const values = { ...patch, ...(patch.content ? { content: this.sql.json(patch.content as never) } : {}), updated_at: new Date() };
    await this.sql`update slack_message set ${this.sql(values as Record<string, any>)} where channel = ${m.channel} and ts = ${m.ts}`;
  }

  /** News and problems that wait for Chris. Messages of clients have their own list. */
  async waiting(): Promise<(MessageRow & { job_title: string | null })[]> {
    return this.sql<(MessageRow & { job_title: string | null })[]>`
      select m.*, a.job_title from slack_message m left join application a using (proposal_id)
      where m.status = 'open' and m.urgency <> 'info' and m.type <> 'client_message' order by m.created_at desc limit 15`;
  }

  /** The newest messages about jobs, for a question that Chris asks outside a thread. */
  async recent(limit = 4): Promise<MessageRow[]> {
    return this.sql<MessageRow[]>`
      select * from slack_message where job_id is not null and status <> 'replaced' and updated_at > now() - interval '12 hours' order by updated_at desc limit ${limit}`;
  }
}
