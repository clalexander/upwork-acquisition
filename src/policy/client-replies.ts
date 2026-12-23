import type { ClientReply } from '../claude/schemas.ts';
import type { ClientMessageRow } from '../client-messages.ts';
import type { Settings } from '../settings.ts';
import { DAY_MS } from '../time.ts';
import { missingParts, unknownLinks } from './draft-checks.ts';

/** What may go out without Chris: an answer when it is safe, and an away message always. */
export interface AutomaticReplies {
  answer: string | null;
  away: string;
  /** Why there is no answer, or no away message of its own, for the issue log. */
  problems: string[];
}
/** Which of the two the settings allow. */
export const AUTOMATIC_MODES = ['none', 'away', 'answer'] as const;
export type AutomaticMode = (typeof AUTOMATIC_MODES)[number];

/** Upwork requires an agent that writes by itself to say so at the start (API & MCP Terms, 9.7). */
const DISCLOSURE = "[This is an automatic message from Chris's AI assistant.]";
/** Upwork may change quotes or brackets on the way. */
const DISCLOSED = /^\W*This is an automatic message from Chris.{0,8}s AI assistant/;
/** Whether a message in a room was sent by this service on its own. It does not count as an answer of Chris. */
export const isDisclosed = (text: string): boolean => DISCLOSED.test(text);
const PLAIN_AWAY = 'Thank you for your message. I have noted it for Chris, who will answer you personally as soon as possible.';
const MAX_LENGTH = 900;

/** Numbers, days and times. In an automatic message they may only repeat what the client wrote. */
const FIGURES = /[$€£]\s?\d[\d.,]*|\b\d+(?:[.:,]\d+)*\s?(?:am|pm|%|k)?\b|\b(?:today|tonight|tomorrow|this (?:morning|afternoon|evening|week)|next (?:week|month)|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/gi;
/** Words that could bind Chris. */
const COMMITMENT = /\b(?:agrees?|agreed|accepts?|accepted|confirms|confirmed|guarantees?|promises?|commits?|booked|scheduled|is available|will be available|it'?s a deal|you can count on)\b/gi;
/** Upwork wants all contact to stay on Upwork before a contract. */
const CONTACT = /[\w.+-]+@[\w-]+\.\w+|\+?\d[\d\s().-]{8,}\d|\b(?:telegram|whatsapp|skype|signal|discord|calendly|e-?mail (?:me|chris))\b/gi;

const figures = (text: string): string[] => (text.match(FIGURES) ?? []).map((f) => f.toLowerCase().replace(/\s+/g, ''));

/** Why a text must not go to a client without Chris. An empty list means that it may. */
export function automaticProblems(text: string, clientText: string, links: readonly string[]): string[] {
  const known = new Set(figures(clientText));
  const found = (what: string, values: string[]) => (values.length > 0 ? [`${what}: ${[...new Set(values)].join(', ')}`] : []);
  return [
    ...(text.trim().length < 20 ? ['It is empty or too short.'] : []),
    ...(text.length > MAX_LENGTH ? ['It is too long for an automatic message.'] : []),
    ...found('It names a figure, a day or a time that the client did not name', figures(text).filter((f) => !known.has(f))),
    ...found('It could bind Chris', text.match(COMMITMENT) ?? []),
    ...found('It has contact details', text.match(CONTACT) ?? []),
    ...found('It has a link that is not in the evidence register', unknownLinks(text, links)),
    ...found('It has a gap', missingParts({ cover_letter: text, screening_answers: [] })),
  ];
}

/** Takes from the analysis what may go out without Chris. Whatever fails a check gives way to the next safer text. */
export function automaticReplies({ automatic }: Pick<ClientReply, 'automatic'>, clientText: string, rules: { links: readonly string[]; evidenceIds: ReadonlySet<string> }): AutomaticReplies {
  const problems: string[] = [];
  const passes = (name: string, text: string, unknownIds: string[] = []): boolean => {
    const found = [...automaticProblems(text, clientText, rules.links), ...unknownIds.map((id) => `It rests on evidence that does not exist: ${id}`)];
    problems.push(...found.map((p) => `${name}: ${p}`));
    return found.length === 0;
  };
  const signed = (text: string) => `${DISCLOSURE}\n\n${text.trim()}`;
  const { can_answer, answer, evidence_ids, away } = automatic;
  return {
    answer: can_answer && passes('answer', answer, evidence_ids.filter((id) => !rules.evidenceIds.has(id))) ? signed(answer) : null,
    away: signed(passes('away', away) ? away : PLAIN_AWAY),
    problems,
  };
}

/** A client gets one automatic message in this time at most. */
const ONCE_PER_MS = DAY_MS;

/**
 * When something goes out without Chris, or why nothing does. At night Chris is not told, so the client waits as long as if
 * Chris had been.
 */
export function automaticPlan(m: Pick<ClientMessageRow, 'status' | 'automatic' | 'held' | 'room_type' | 'received_at' | 'alerted_at' | 'away_at' | 'automatic_before'>, rules: Settings['messages']): { at: Date } | { never: string } {
  if (m.held) return { never: 'You are on it, so I send nothing on my own.' };
  if (m.status !== 'waiting' || m.away_at) return { never: 'Nothing goes out for this message any more.' };
  if (rules.automatic_reply === 'none') return { never: 'Automatic messages are switched off.' };
  if (!m.automatic) return { never: 'I could not read what this is about, so I send nothing on my own.' };
  if (m.room_type === 'GROUP') return { never: 'Several people are in this conversation, so I send nothing on my own.' };
  const told = m.alerted_at ?? new Date(m.received_at.getTime() + rules.unanswered_minutes * 60_000);
  const at = new Date(told.getTime() + rules.automatic_after_minutes * 60_000);
  if (m.automatic_before && at.getTime() - m.automatic_before.getTime() < ONCE_PER_MS) return { never: 'This client got an automatic message within the last day, so I send no other one.' };
  return { at };
}

/** What would go out, for the mode that is set. */
export const automaticText = ({ answer, away }: AutomaticReplies, mode: AutomaticMode): { type: 'automatic_answer' | 'automatic_away'; text: string } =>
  mode !== 'away' && answer ? { type: 'automatic_answer', text: answer } : { type: 'automatic_away', text: away };
