import type { Settings } from '../settings.ts';
import type { AssessmentRow, DraftRow, JobRow } from '../store.ts';
import { HOUR_MS } from '../time.ts';

/** `now`: worth less with every hour. `decide`: needs Chris, in their own time. `info`: nothing to do. */
export type Urgency = 'now' | 'decide' | 'info';

/** What a message wants from Chris, in one line at its top. */
export interface Ask {
  title: string;
  urgency: Urgency;
  /** Only for messages that ask nothing: every urgent one carries the same mark. */
  icon?: string;
}

export const headlineOf = ({ title, urgency, icon = 'ℹ️' }: Ask): string => `${{ now: '🚨', decide: '👉', info: icon }[urgency]} ${title}`;

/** What a message about a submitted proposal wants from Chris. */
export const ADVICE = ['boost', 'prepare_for_call', 'answer_offer', 'consider_withdrawing', 'stop_following', 'wait'] as const;
/** What a message about a proposal is for: an advice, or the report of a boost that the service made by itself. */
export const PURPOSES = [...ADVICE, 'boosted'] as const;
export type Purpose = (typeof PURPOSES)[number];

export const PURPOSE_ASKS: Record<Purpose, Ask> = {
  boost: { title: 'Boost this proposal now?', urgency: 'now' },
  answer_offer: { title: 'You have an offer. Answer it on Upwork', urgency: 'now' },
  prepare_for_call: { title: 'Get ready for a call', urgency: 'now' },
  consider_withdrawing: { title: 'Withdraw this proposal?', urgency: 'decide' },
  boosted: { title: 'I boosted this proposal', urgency: 'info', icon: '🚀' },
  stop_following: { title: 'This one is over', urgency: 'info', icon: '🏁' },
  wait: { title: 'News, nothing to do', urgency: 'info', icon: '👀' },
};

/** Jobs Chris asked for, or was invited to, skip the age limit and go first. */
export const REQUESTED_PRIORITY = 100;
/** Chris asked for this job or answered something about it, or a client invited them. */
export const isRequested = (job: Pick<JobRow, 'priority'>): boolean => job.priority >= REQUESTED_PRIORITY;

/** The step a job is at for Chris: first decide whether to apply, then check what Upwork would send. */
export type JobAsk = 'apply' | 'answer' | 'write' | 'skip' | 'submit' | 'send_by_hand' | 'set_aside' | 'reply';
const JOB_TITLES: Record<JobAsk, string> = {
  apply: 'Apply to this job?',
  answer: 'Apply to this job? I have questions first',
  write: 'Apply to this job? Then I write the proposal',
  skip: 'I would skip this job. Your call',
  submit: 'Ready to submit. Check it and send',
  send_by_hand: 'Upwork failed to send it. Submit it by hand?',
  set_aside: 'This job looks private now. Wait for an invitation?',
  reply: 'You are invited. Answer the client?',
};

/** Questions that Chris has not been asked yet. Each job asks once; what stays open is only shown after that. */
export const openQuestions = (job: Pick<JobRow, 'answered'>, { output }: Pick<AssessmentRow, 'output'>) =>
  job.answered ? [] : [...output.conditions, ...output.ai_gaps].slice(0, 8);

export function jobStep(
  job: Pick<JobRow, 'stage' | 'disposition' | 'answered' | 'invitation_uid' | 'is_private' | 'submit_failure'>,
  assessment: Pick<AssessmentRow, 'output' | 'version'>,
  draft: Pick<DraftRow, 'assessment_version'> | undefined,
): JobAsk {
  if (job.stage === 'preview_ready') return 'submit';
  if (job.is_private && !job.invitation_uid) return 'set_aside';
  // A draft written after the assessment means that Chris wanted it in spite of the suggestion.
  if (job.disposition === 'skip' && (!draft || draft.assessment_version < assessment.version)) return 'skip';
  const questions = openQuestions(job, assessment).length > 0;
  if (!draft) return questions ? 'answer' : 'write';
  if (job.submit_failure) return 'send_by_hand';
  if (questions) return 'answer';
  return job.invitation_uid ? 'reply' : 'apply';
}

export const jobAsk = (step: JobAsk, urgency: Urgency): Ask => ({ title: JOB_TITLES[step], urgency: step === 'skip' || step === 'set_aside' ? 'decide' : step === 'submit' || step === 'send_by_hand' ? 'now' : urgency });

const FRESH_MS = HOUR_MS;
const STRONG_FRESH_MS = 3 * HOUR_MS;
const FEW_PROPOSALS = 10;

/**
 * Whether a suggested job cannot wait: the client asked for Chris, or it is so new that answering within the hour
 * still means being among the first. Good jobs collect dozens of proposals within minutes.
 */
export function jobUrgency(
  job: Pick<JobRow, 'invitation_uid' | 'published_at' | 'score' | 'disposition' | 'summary'>,
  policy: Pick<Settings['policy'], 'boost_threshold'>,
  now = Date.now(),
): Urgency {
  if (job.disposition === 'skip') return 'decide';
  if (job.invitation_uid) return 'now';
  const age = job.published_at ? now - job.published_at.getTime() : Infinity;
  const proposals = job.summary.proposals_count;
  const early = age < FRESH_MS && proposals !== null && proposals < FEW_PROPOSALS;
  const strong = age < STRONG_FRESH_MS && (job.score ?? 0) >= policy.boost_threshold;
  return early || strong ? 'now' : 'decide';
}

export type NewsPlace = 'new' | 'update' | 'reply' | 'none';

/**
 * Where news about a proposal goes, so that Chris never gets the same message twice. `update` changes the message that
 * is already there without a sound, `reply` adds to its thread, and `none` drops what Chris has already answered.
 * A boost offer that `lapsed` because the client went quiet was not answered, so it may come back.
 */
export function placeNews(
  current: { purpose: Purpose | null; status: 'open' | 'done' | 'replaced'; content?: { lapsed?: boolean } } | undefined,
  next: Purpose,
): NewsPlace {
  if (!current?.purpose) return 'new';
  const open = current.status === 'open';
  if (current.purpose !== next) return next === 'wait' && open ? 'reply' : 'new';
  if (next === 'boost') return open ? 'update' : current.content?.lapsed ? 'new' : 'none';
  if (next === 'stop_following') return 'none';
  return open ? 'update' : 'new';
}
