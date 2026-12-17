// TST-011: a client gets one answer at most, never after Chris has answered, and nothing without Chris that could bind them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClientReply } from '../src/claude/schemas.ts';
import type { ClientMessageRow, ClientMessageStatus } from '../src/client-messages.ts';
import { automaticProblems, automaticReplies, automaticText } from '../src/policy/client-replies.ts';
import { clientMessageBlocks, replyModal } from '../src/slack/client-message.ts';
import { parseRoomMessages, parseRooms } from '../src/upwork/parse.ts';
import { UpworkError } from '../src/upwork/gateway.ts';
import { Conversations } from '../src/workflows/conversations.ts';

const tagged = (text: string) => `<untrusted_participant_content>\n${text}\n</untrusted_participant_content>`;
type Story = { id: string; from?: 'client' | 'chris'; text: string; at?: string };
const story = ({ id, from, text, at = '2026-01-10T12:00:00Z' }: Story) => ({
  node: { id, createdDateTime: at, message: tagged(text), ...(from ? { from: tagged(from), from_side: from === 'client' ? 'client' : 'freelancer', ...(from === 'chris' ? { from_self: true } : {}) } : {}) },
});
/** Upwork lists the newest first. */
const room = (...stories: Story[]) => ({ data: { roomStories: { edges: stories.map(story) } } });

const question: Story = { id: 's2', from: 'client', text: 'Can we talk on Tuesday at 3 pm? The budget is $5,000.' };
const analysis: ClientReply = {
  needs_reply: true, urgent: true, headline: 'Wants a call', about: 'A shop that needs a faster checkout', analysis: 'They are ready to talk.',
  options: [{ label: 'Offer a call', when: 'If you have time', message: 'Tuesday works.' }, { label: 'Ask first', when: 'If not', message: 'What should we cover?' }],
  automatic: { can_answer: false, reason: 'Only Chris knows their calendar.', answer: '', evidence_ids: [], away: 'Thank you for the suggestion of Tuesday at 3 pm. Chris will tell you personally whether it works.' },
};
const rules = { links: ['https://github.com/someone/tool'], evidenceIds: new Set(['E1']) };

test('an automatic message only repeats figures of the client, and never binds Chris', () => {
  const problems = (text: string) => automaticProblems(text, question.text, rules.links).join(' ');
  assert.equal(problems(analysis.automatic.away), '');
  assert.match(problems('Chris will call you on Wednesday at 4 pm about this.'), /wednesday/);
  assert.match(problems('Chris can do this for $4,000, thank you.'), /\$4,000/);
  assert.match(problems('Chris accepts the offer with pleasure.'), /bind/);
  assert.match(problems('Write to chris@example.com for a quick answer.'), /contact details/);
  assert.match(problems('Everything is at https://example.com/portfolio for you.'), /link/);
  assert.equal(problems('The code is at https://github.com/someone/tool for you to read.'), '');
});

test('every automatic message says what it is, and an unsafe one gives way to a plain one', () => {
  const replies = (patch: Partial<ClientReply['automatic']>) => automaticReplies({ automatic: { ...analysis.automatic, ...patch } }, question.text, rules);
  const safe = replies({ can_answer: true, answer: 'The code you asked about is public, thank you.', evidence_ids: ['E1'] });
  for (const text of [safe.answer!, safe.away]) assert.match(text, /^This is an automatic message from Chris's AI assistant\./);
  assert.equal(automaticText(safe, 'answer').type, 'automatic_answer');
  assert.equal(automaticText(safe, 'away').type, 'automatic_away');
  assert.equal(replies({ can_answer: true, answer: 'The code you asked about is public, thank you.', evidence_ids: ['E9'] }).answer, null);
  assert.match(replies({ away: 'Chris guarantees an answer by Friday.' }).away, /as soon as possible/);
});

test('rooms and messages are read as Upwork sends them, oldest first', () => {
  const [parsed] = parseRooms({ data: { rooms: [{ id: 'r', roomType: 'INTERVIEW', roomName: tagged('Ada'), lastActivity: '1768046400000', latestStory: { id: 's2' } }] } });
  assert.deepEqual([parsed.name, parsed.mark, parsed.last_activity.toISOString()], ['Ada', '1768046400000|s2', '2026-01-10T12:00:00.000Z']);
  assert.deepEqual(parseRoomMessages(room({ id: 's3', text: 'System event' }, question, { id: 's1', from: 'chris', text: 'Hello' })).map((m) => [m.id, m.author]), [['s1', 'chris'], ['s2', 'client'], ['s3', 'system']]);
});

const row = (patch: Partial<ClientMessageRow> = {}): ClientMessageRow => ({
  id: 1, room_id: 'r', story_id: 's2', room_type: 'INTERVIEW', client: 'Ada', job_id: null, topic: 'Faster checkout', received_at: new Date('2026-01-10T12:00:00Z'),
  thread: [{ id: 's2', at: '2026-01-10T12:00:00Z', author: 'client', name: 'Ada', text: question.text }], status: 'waiting', analysis, automatic: automaticReplies(analysis, question.text, rules),
  held: false, alerted_at: new Date(), reply: null, reply_type: null, replied_at: null, result: null, attempts: 0, retry_at: null, ...patch,
});

function setup({ known = row(), stories = [question] as Story[], mode = 'answer' as 'none' | 'away' | 'answer', send = (): unknown => ({ status: 'ok' }) } = {}) {
  const sent: { room_id: string; message: string }[] = [];
  const added: string[] = [];
  const clientMessages = {
    get: async () => ({ ...known }),
    change: async (_: number, from: ClientMessageStatus[], patch: Partial<ClientMessageRow>) => from.includes(known.status) && Boolean(Object.assign(known, patch)),
    add: async ({ story_id }: { story_id: string }) => {
      if (story_id === known.story_id) return;
      added.push(story_id);
      known.status = 'replaced';
    },
    answered: async () => (Object.assign(known, { status: 'answered', reply_type: 'on_upwork' }), [1]),
    toAnswer: async () => (known.status === 'waiting' && !known.held ? { ...known } : undefined),
    toJudge: async () => (known.status === 'new' ? { ...known } : undefined),
  };
  const upwork = {
    call: async (_: string, __: string, action: string, params: { room_id: string; message: string }) => {
      if (action !== 'send') return room(...stories);
      sent.push(params);
      return send();
    },
  };
  const claude = { ask: async () => ({ value: analysis, trace: {} }), issues: { record: async () => {} } };
  const shown: ClientMessageStatus[] = [];
  const settings = { current: { timezone: 'America/New_York', messages: { unanswered_minutes: 10, max_age_hours: 72, automatic_reply: mode, automatic_after_minutes: 60 } } };
  const policy = { reply: '', links: rules.links, evidenceIds: rules.evidenceIds, weeklyHours: null };
  const service = new Conversations({ clientMessages, applicationByLetter: async () => undefined, job: async () => undefined } as never, upwork as never, claude as never, policy as never, settings as never, { clientMessage: async () => void shown.push(known.status) } as never);
  return { known, sent, added, shown, service };
}

test('an answer goes out once, however often it is sent', async () => {
  const t = setup();
  const results = await Promise.all([t.service.send(1, 'Tuesday works.', 'chris'), t.service.send(1, 'Tuesday works.', 'chris')]);
  assert.deepEqual(t.sent, [{ room_id: 'r', message: 'Tuesday works.' }]);
  assert.deepEqual([t.known.status, t.known.reply_type], ['answered', 'chris']);
  assert.ok(results.includes('Your answer is sent.'));
});

test('nothing is sent when Chris has answered on Upwork or the client wrote again', async () => {
  const answered = setup({ stories: [{ id: 's3', from: 'chris', text: 'Yes' }, question] });
  assert.match(await answered.service.send(1, 'x', 'automatic_away'), /answered already/);
  const again = setup({ stories: [{ id: 's3', from: 'client', text: 'Hello?' }, question] });
  assert.match(await again.service.send(1, 'x', 'chris'), /wrote again/);
  assert.deepEqual([answered.sent, again.sent, answered.known.status, again.known.status, again.added], [[], [], 'answered', 'replaced', ['s3']]);
});

test('without Chris, something only goes out when the settings allow it and Chris did not react', async () => {
  const off = setup({ mode: 'none' });
  assert.equal(await off.service.answerAlone(), false);
  const held = setup({ known: row({ held: true }) });
  assert.equal(await held.service.answerAlone(), false);
  assert.deepEqual([off.sent, held.sent], [[], []]);
  const on = setup();
  assert.equal(await on.service.answerAlone(), true);
  assert.equal(on.sent[0].message, on.known.automatic!.away);
  assert.equal(on.known.reply_type, 'automatic_away');
});

test('a message that could not be sent comes back to Chris, and is never repeated without them', async () => {
  const refused = setup({ send: () => { throw new UpworkError('rejected', 'Too many messages'); } });
  await refused.service.answerAlone();
  assert.deepEqual([refused.known.status, refused.known.held], ['waiting', true]);
  assert.match(refused.known.result!, /Nothing was sent: Too many messages/);
  assert.equal(await refused.service.answerAlone(), false);
  // The reply was lost, but the message is in the room.
  const stories: Story[] = [question];
  const lost = setup({ stories, send: () => { stories.unshift({ id: 's3', from: 'chris', text: 'Tuesday works.' }); throw new UpworkError('network', 'timeout'); } });
  assert.equal(await lost.service.send(1, 'Tuesday works.', 'chris'), 'Your answer is sent.');
  assert.equal(lost.known.status, 'answered');
});

test('only an urgent message that Chris left unanswered goes to Slack', async () => {
  const t = setup({ known: row({ status: 'new', analysis: null, automatic: null }) });
  await t.service.judge();
  assert.deepEqual([t.known.status, t.shown], ['waiting', ['waiting']]);
  const answered = setup({ known: row({ status: 'new' }), stories: [{ id: 's3', from: 'chris', text: 'Yes' }, question] });
  await answered.service.judge();
  assert.equal(answered.known.status, 'answered');
});

test('the message keeps to what Slack accepts, in every state', () => {
  const long = 'A long sentence about the work. '.repeat(200);
  const big = { ...analysis, options: [0, 1, 2].map((i) => ({ label: `Option ${i}`, when: long.slice(0, 200), message: long.slice(0, 2500) })) };
  for (const status of ['waiting', 'sending', 'chris_answers', 'answered', 'replaced'] as const) {
    const blocks = clientMessageBlocks(row({ status, analysis: big, reply: status === 'answered' ? long : null, reply_type: 'automatic_away' }), { unanswered_minutes: 10, max_age_hours: 72, automatic_reply: 'away', automatic_after_minutes: 60 });
    assert.ok(JSON.stringify(blocks).length <= 13_000, status);
    const ids = blocks.filter((b) => b.type === 'actions').flatMap((b) => b.elements.map((e: { action_id: string }) => e.action_id));
    assert.equal(new Set(ids).size, ids.length);
  }
  const modal = replyModal(row(), analysis.options[0]);
  assert.ok(modal.title.text.length <= 24);
  assert.equal(modal.blocks[1].element.initial_value, 'Tuesday works.');
});
