import type { ClientReply } from '../claude/schemas.ts';
import { isAutomatic, type ClientMessageRow } from '../client-messages.ts';
import { headlineOf, type Ask } from '../policy/attention.ts';
import { automaticText } from '../policy/client-replies.ts';
import type { Settings } from '../settings.ts';
import { cut } from '../text.ts';
import { roomUrl } from '../upwork/parse.ts';
import { actions, busyLine, button, context, escape, escapeText, fold, link, modal, opening, resultLine, section, slackDay, slackTime, textInput, verbatim, type Block, type Tag } from './kit.ts';

type Rules = Settings['messages'];
type Option = ClientReply['options'][number];

const ENDED: Partial<Record<ClientMessageRow['status'], Ask>> = {
  chris_answers: { title: 'You answer this client on Upwork', urgency: 'decide' },
  replaced: { title: 'The client wrote again', urgency: 'info', icon: '↘️' },
  no_reply_needed: { title: 'No answer needed', urgency: 'info', icon: '☑️' },
};
const ANSWERED: Record<NonNullable<ClientMessageRow['reply_type']>, string> = {
  chris: 'Answered',
  on_upwork: 'You answered on Upwork',
  automatic_answer: 'I answered this client for you',
  automatic_away: 'I sent this client an away message',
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

/** What goes out when Chris does nothing, or would if that were switched on. */
function automaticPart(m: ClientMessageRow, rules: Rules): Block[] {
  if (m.status !== 'waiting' || !m.automatic) return [];
  if (m.held) return [context('✋ You are on it, so I send nothing on my own.')];
  const { type, text } = automaticText(m.automatic, rules.automatic_reply);
  const what = type === 'automatic_answer' ? 'an answer' : 'an away message';
  const blocks = [...verbatim(text), ...(m.analysis ? [context(escapeText(m.analysis.automatic.reason))] : [])];
  if (rules.automatic_reply === 'none') return [fold('robot_face', `What I would send without you: ${what}`, [['Switched off', 'gray']], blocks)];
  const at = new Date((m.alerted_at ?? m.received_at).getTime() + rules.automatic_after_minutes * 60_000);
  return [
    fold('robot_face', `What I send if you do not react: ${what}`, [], blocks),
    context(`⏰ It goes out at ${slackTime(at)}. Any button here, or a reply in this thread, stops that.`),
  ];
}

function buttons(m: ClientMessageRow): Block[] {
  const page = link('Open on Upwork', roomUrl(m.room_id));
  if (m.status === 'sending') return [busyLine('Sending the answer…')];
  if (m.status === 'chris_answers') return [actions(`client:${m.id}`, [{ ...page, style: 'primary' }, button('client_back', 'Show the answers again', String(m.id))])];
  if (m.status !== 'waiting') return [actions(`client:${m.id}`, [page])];
  const options = m.analysis?.options.slice(0, MAX_OPTIONS) ?? [];
  return [
    actions(`client:${m.id}`, [
      ...options.map((o, i) => button(REPLY_ACTIONS[i], buttonText(o, i), `${m.id}|${i}`, i === 0 ? 'primary' : undefined)),
      button('client_reply_own', 'Write my own', String(m.id)),
      button('client_leave', 'I answer on Upwork', String(m.id)),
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
    ...opening(askOf(m), [[m.client, 'blue']], settled),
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
  [`A message from the client ${m.client} on Upwork${m.topic ? ` about "${m.topic}"` : ''} (client_message_id ${m.id}, ${m.status}): ${cut(wroteLast(m), 800)}`, m.analysis?.analysis, m.reply && `Sent: ${cut(m.reply, 500)}`]
    .filter(Boolean).join('\n');

/** The answer before it goes out. Chris can change everything in it. */
export function replyModal(m: ClientMessageRow, option: Option | undefined): Block {
  return modal('client_reply', 'Answer the client', String(m.id), [
    section(`*${escape(m.client)} wrote:*\n${quote(wroteLast(m), 1500)}`),
    textInput('reply', 'Your answer', option?.message ?? '', { multiline: true, optional: false }),
    context(`It goes to ${escape(m.client)} on Upwork, as your message, as soon as you tap Send.`),
  ], 'Send');
}
