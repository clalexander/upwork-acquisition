import { wordCount } from '../text.ts';
import type { WeeklyHours } from './library.ts';

export interface CheckableDraft {
  cover_letter: string;
  screening_answers: { question: string; answer: string }[];
  claim_audit: { claim: string; evidence_id: string; level: string }[];
}

/** There is no fixed length. These only catch a letter that says nothing and one that a client would not finish. */
export const WORDS = { min: 50, max: 350 };

/** What a writer leaves for someone else to fill in, such as "[Chris: start date]". */
const GAP = /\[(?:chris|your|my|add|insert|link|url|name|date|number|company|client|tbd|todo)\b[^\]\n]*\]|<(?:your|insert|add|link)\b[^>\n]*>|\{\{[^}\n]*\}\}/gi;
/** Only in capitals, because a client may well want a todo app. */
const UNDECIDED = /\b(?:TBD|TODO|XXX+)\b/g;

/** Parts that are still to be filled in. A proposal with one of these is never sent. */
export function missingParts(draft: Pick<CheckableDraft, 'cover_letter' | 'screening_answers'>): string[] {
  return [draft.cover_letter, ...draft.screening_answers.map((a) => a.answer)].flatMap((text) => [...(text.match(GAP) ?? []), ...(text.match(UNDECIDED) ?? [])]);
}

/** "I can give this 10 to 15 hours a week", but not "saves you ten hours a week". */
const OFFERED_HOURS = /\b(?:i am|i'm|i can|i could|i have|i'd|i would|available|availability)\b[^.\n]{0,80}?\b(\d+)(?:\s*(?:to|-|–|or)\s*(\d+))?\+?\s*(?:hours|hrs)\s*(?:per|a|each|\/)\s*week/gi;

const LINK = /(?:https?:\/\/|www\.|\b(?:github|npmjs)\.com\/|\b[\w-]+\.github\.io\b)[^\s<>()[\]"']*/gi;
const plainLink = (link: string) => link.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[.,;:!?]+$/, '').replace(/\/+$/, '');

/** Links in a text that are not among the known ones. */
export function unknownLinks(text: string, links: readonly string[]): string[] {
  const known = new Set(links.map(plainLink));
  return [...new Set(text.match(LINK) ?? [])].filter((link) => !known.has(plainLink(link)));
}

export interface DraftRules {
  evidenceIds: ReadonlySet<string>;
  /** What the evidence register says Chris can offer. */
  hours: WeeklyHours | null;
  /** The links of the evidence register. */
  links: readonly string[];
  /** What Chris and the client wrote about this job. A link from there may be used as well. */
  jobText: string;
  clientSetsLength: boolean;
}

/** Style and honesty rules that code can check. An empty list means the draft passes. */
export function draftProblems(draft: CheckableDraft, { evidenceIds, hours, links, jobText, clientSetsLength }: DraftRules): string[] {
  const problems: string[] = [];
  const letter = draft.cover_letter.trim();
  const all = [letter, ...draft.screening_answers.map((a) => a.answer)].join('\n');
  const words = wordCount(letter);
  if (!clientSetsLength && words < WORDS.min) problems.push(`The cover letter has only ${words} words, which is too short to show understanding.`);
  if (!clientSetsLength && words > WORDS.max) problems.push(`The cover letter has ${words} words, which is too long. Keep what the client needs to decide.`);
  if (letter.length > 5000) problems.push('The cover letter is over Upwork\'s 5,000-character limit.');
  if (/—|\s–\s|\s--\s/.test(all)) problems.push('Remove em dashes.');
  if (/\bnot only\b[\s\S]{0,120}\bbut\b/i.test(all)) problems.push('Remove the "not only X, but also Y" construction.');
  const body = letter.replace(/^(hi|hello|hey|dear)\b[^\n,!.]*[,!.]?\s*/i, '');
  if (/^(i am|i'm|i have|i've|as an?|with (over |more than )?\d+|my name)\b/i.test(body)) {
    problems.push('Open with the client\'s situation, not with credentials.');
  }
  const missing = missingParts(draft);
  if (missing.length > 0) problems.push(`Nothing may be left to fill in. Leave the point out and put it into missing_for_client: ${missing.join(', ')}.`);
  const offered = [...all.matchAll(OFFERED_HOURS)].flatMap(([, from, to]) => [from, to].filter(Boolean).map(Number));
  if (offered.some((n) => !hours || n < hours.min || n > hours.max)) {
    problems.push(hours ? `Chris offers ${hours.min} to ${hours.max} hours a week. Do not name other numbers.` : 'Do not state weekly hours; the evidence register has none.');
  }
  const unknown = unknownLinks(all, [...links, ...(jobText.match(LINK) ?? [])]);
  if (unknown.length > 0) problems.push(`Use only links that the evidence register has, exactly as they stand there: ${unknown.join(', ')}.`);
  for (const c of draft.claim_audit) {
    if (!evidenceIds.has(c.evidence_id)) problems.push(`Claim without a known evidence ID: "${c.claim}" (${c.evidence_id || 'none'}).`);
    if (c.level === 'L3') problems.push(`Unsupported claim: "${c.claim}".`);
  }
  return problems;
}
