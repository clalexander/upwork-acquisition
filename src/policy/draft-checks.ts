export interface CheckableDraft {
  cover_letter: string;
  screening_answers: { question: string; answer: string }[];
  claim_audit: { claim: string; evidence_id: string; level: string }[];
}

/** There is no fixed length. These only catch a letter that says nothing and one that a client would not finish. */
const WORDS = { min: 50, max: 350 };

/** Style and honesty rules that code can check. An empty list means the draft passes. */
export function draftProblems(draft: CheckableDraft, evidenceIds: ReadonlySet<string>, clientSetsLength = false): string[] {
  const problems: string[] = [];
  const letter = draft.cover_letter.trim();
  const all = [letter, ...draft.screening_answers.map((a) => a.answer)].join('\n');
  const words = letter.split(/\s+/).filter(Boolean).length;
  if (!clientSetsLength && words < WORDS.min) problems.push(`The cover letter has only ${words} words, which is too short to show understanding.`);
  if (!clientSetsLength && words > WORDS.max) problems.push(`The cover letter has ${words} words, which is too long. Keep what the client needs to decide.`);
  if (letter.length > 5000) problems.push('The cover letter is over Upwork\'s 5,000-character limit.');
  if (/—|\s–\s|\s--\s/.test(all)) problems.push('Remove em dashes.');
  if (/\bnot only\b[\s\S]{0,120}\bbut\b/i.test(all)) problems.push('Remove the "not only X, but also Y" construction.');
  const body = letter.replace(/^(hi|hello|hey|dear)\b[^\n,!.]*[,!.]?\s*/i, '');
  if (/^(i am|i'm|i have|i've|as an?|with (over |more than )?\d+|my name)\b/i.test(body)) {
    problems.push('Open with the client\'s situation, not with credentials.');
  }
  if (/\b(i am|i'm|i can be|my) (currently |immediately )?(available|availability)\b|\bhours (per|a|each) week\b/i.test(letter)) {
    problems.push('Do not state availability; Chris has not confirmed it.');
  }
  for (const c of draft.claim_audit) {
    if (!evidenceIds.has(c.evidence_id)) problems.push(`Claim without a known evidence ID: "${c.claim}" (${c.evidence_id || 'none'}).`);
    if (c.level === 'L3') problems.push(`Unsupported claim: "${c.claim}".`);
  }
  return problems;
}
