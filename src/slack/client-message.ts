import type { ClientReply } from '../claude/schemas.ts';
import { isAutomatic, type ClientMessageRow } from '../client-messages.ts';
import { headlineOf, type Ask } from '../policy/attention.ts';
import { automaticPlan, automaticText } from '../policy/client-replies.ts';
import { NO_ANSWER } from '../report.ts';
import type { Settings } from '../settings.ts';
import { cut } from '../text.ts';
import { roomUrl } from '../upwork/parse.ts';
import { actions, busyLine, button, context, escape, escapeText, fold, link, modal, opening, resultLine, section, slackDay, slackTime, textInput, verbatim, type Block, type Tag } from './kit.ts';

type Rules = Settings['messages'];
type Option = ClientReply['options'][number];

const ENDED: Partial<Record<ClientMessageRow['status'], Ask>> = {
  chris_answers: { title: 'You answer this client on Upwork', urgency: 'decide' },
  replaced: { title: 'The client wrote again', urgency: 'info', icon: '↘️' },
  no_reply_needed: { title: NO_ANSWER, urgency: 'info', icon: '☑️' },
};
const ANSWERED: Record<NonNullable<ClientMessageRow['reply_type']>, string> = {
  chris: 'Answered',
  on_upwork: 'You answered on Upwork',
  automatic_answer: 'I answered this client for you',
  automatic_away: 'I am sending an away message',
};

function askOf({ status, reply_type }: ClientMessageRow): Ask {
  if (status === 'answered') return { title: ANSWERED[reply_type ?? 'on_upwork'], urgency: 'info', icon: isAutomatic(reply_type) ? '🤖' : '✅' };
  return ENDED[status] ?? { title: 'Answer this client', urgency: 'now' };
}

const isOpen = ({ status }: ClientMessageRow) => status === 'waiting' || status === 'sending' || status === 'chris_answers';
const wroteLast = ({ thread, story_id }: ClientMessageRow): string => thread.find((m) => m.id === story_id)?.text || '(no text, perhaps a file)';
const quote = (text: string, max: number): string => cut(escape(text), max).split('\n').map((line) => `> ${line}`).join('\n');
/** The buttons that open the window with an answer: one for each suggestion, and one for an empty window. */
export const REPLY_ACTIONS = ['client_reply_0', 'client_reply_1', 'client_reply_2', 'client_reply_own'] as const;
const MAX_OPTIONS = 3;
/** Three of these and the rest stay below what Slack accepts in one message. The window has the whole text. */
const SHOWN = 2400;
const buttonText = ({ label }: Option, i: number): string => cut(`${i + 1}: ${label}`, 40);

/** What I would have answered if I were allowed to, so that Chris can judge whether to allow it. */
function wouldAnswer({ automatic, analysis }: ClientMessageRow): Block[] {
  if (!automatic || !analysis) return [];
  const reason = context(escapeText(analysis.automatic.reason));
  if (automatic.answer) return [fold('robot_face', 'What I would have answered on my own', [['Not sent', 'gray']], [...verbatim(automatic.answer), reason])];
  return [fold('robot_face', 'I would not have answered this on my own', [], [reason])];
}

/** What goes out, or went out, when Chris does nothing. */
function automaticPart(m: ClientMessageRow, rules: Rules): Block[] {
  if (!m.automatic || (m.status !== 'waiting' && !m.away_at)) return [];
  if (m.away_at) return [fold('outbox_tray', 'The away message that the client got', [], [context(`Sent ${slackDay(m.away_at)}`), ...verbatim(m.automatic.away)]), ...wouldAnswer(m)];
  const plan = automaticPlan(m, rules);
  if ('never' in plan) return [...wouldAnswer(m), context(`✋ ${plan.never}`)];
  const { type, text } = automaticText(m.automatic, rules.automatic_reply);
  return [
    fold('robot_face', `What the client gets if you do not react: ${type === 'automatic_answer' ? 'an answer' : 'an away message'}`, [], verbatim(text)),
    ...(type === 'automatic_answer' ? [] : wouldAnswer(m)),
    context(`⏰ It goes out at ${slackTime(plan.at)}. Any button here, or a reply in this thread, stops that.`),
  ];
}

function buttons(m: ClientMessageRow): Block[] {
  const page = link('Open on Upwork', roomUrl(m.room_id));
  const done = button('client_done', NO_ANSWER, String(m.id));
  if (m.status === 'sending') return [busyLine('Sending the answer…')];
  if (m.status === 'chris_answers') return [actions(`client:${m.id}`, [{ ...page, style: 'primary' }, button('client_back', 'Show the answers again', String(m.id)), done])];
  if (m.status !== 'waiting') return [actions(`client:${m.id}`, [page])];
  const options = m.analysis?.options.slice(0, MAX_OPTIONS) ?? [];
  return [
    actions(`client:${m.id}`, [
      ...options.map((o, i) => button(REPLY_ACTIONS[i], buttonText(o, i), `${m.id}|${i}`, i === 0 ? 'primary' : undefined)),
      button('client_reply_own', 'Write my own', String(m.id)),
      button('client_leave', 'I answer on Upwork', String(m.id)),
      done,
      page,
    ]),
    context('Each answer opens in a window first, where you can change it. It is sent from there.'),
  ];
}

/** One message of a client: what they want, what I make of it, the answers to choose from, and what became of it. */
export function clientMessageBlocks(m: ClientMessageRow, rules: Rules): Block[] {
  const { analysis: a } = m;
  const settled: Tag | undefined = isOpen(m) ? undefined : ['Settled', 'green'];
  return [
    ...opening(askOf(m), [[m.client, 'blue'], ...(m.away_at ? [['Away message sent', 'gray'] satisfies Tag] : [])], settled),
    ...(m.topic || a ? [section([m.topic ? `*${escape(m.topic)}*` : '', a ? `_${escape(a.about)}_` : ''].filter(Boolean).join('\n'))] : []),
    section(`${a ? `*${escape(a.headline)}*\n` : ''}${quote(wroteLast(m), 900)}`),
    context(`Written ${slackDay(m.received_at)}`),
    ...(a ? [section(`*What I make of it*\n${escapeText(a.analysis)}`)] : [context('I could not analyze this one, because Claude was not available.')]),
    ...(m.status === 'waiting' && a ? a.options.slice(0, MAX_OPTIONS).map((o, i) => fold('speech_balloon', `${i + 1}: ${o.label}`, [], [context(escapeText(o.when)), ...verbatim(cut(o.message, SHOWN))], i === 0)) : []),
    ...(m.status === 'answered' && m.reply ? [fold('outbox_tray', 'What was sent', [], verbatim(m.reply), isAutomatic(m.reply_type))] : []),
    ...automaticPart(m, rules),
    ...resultLine(m.result),
    ...buttons(m),
  ];
}

export const clientMessageTitle = (m: ClientMessageRow): string => `${headlineOf(askOf(m))} | ${m.client}${m.analysis ? `: ${m.analysis.headline}` : ''}`;

/** What a reply in the thread of this message refers to. */
export const clientMessageText = (m: ClientMessageRow): string =>
  [`A message from the client ${m.client} on Upwork${m.topic ? ` about "${m.topic}"` : ''} (client_message_id ${m.id}, ${m.status}): ${cut(wroteLast(m), 800)}`, m.analysis?.analysis, m.away_at && 'The client got an automatic away message and still waits for the answer of Chris.', m.reply && `Sent: ${cut(m.reply, 500)}`]
    .filter(Boolean).join('\n');

/** The answer before it goes out. Chris can change everything in it. */
export function replyModal(m: ClientMessageRow, option: Option | undefined): Block {
  return modal('client_reply', 'Answer the client', String(m.id), [
    section(`*${escape(m.client)} wrote:*\n${quote(wroteLast(m), 1500)}`),
    textInput('reply', 'Your answer', option?.message ?? '', { multiline: true, optional: false }),
    context(`It goes to ${escape(m.client)} on Upwork, as your message, as soon as you tap Send.`),
  ], 'Send');
}
