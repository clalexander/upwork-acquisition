import { attachable, type Evidence } from '../policy/library.ts';
import { isArmed, type AutoBoost } from '../policy/bidding.ts';
import { boostMaximum, effectiveRate, grossRevenue } from '../policy/money.ts';
import type { Strategy } from '../policy/strategy.ts';
import { headlineOf, jobAsk, jobStep, jobUrgency, openQuestions, type Ask, type JobAsk } from '../policy/attention.ts';
import type { BoostState } from '../policy/proposals.ts';
import { isNewClient } from '../policy/client.ts';
import { proposalsOnArrival } from '../policy/competition.ts';
import { changedRatings, countedRatings, FACTOR_NAMES, FACTORS, jobPolicy, overrides, postingCost, scoreInput, weakRatings, type Factor } from '../policy/score.ts';
import type { Settings } from '../settings.ts';
import type { ApplicationRow, AssessmentRow, DraftRow, JobRow, PreviewRow, Stage } from '../store.ts';
import { RETRY_AFTER_MS, termsOf } from '../submission.ts';
import { usd } from '../text.ts';
import { HOUR_MS } from '../time.ts';
import { PROPOSALS_URL, stripTags, TIER_FLOORS, type ProposalState } from '../upwork/parse.ts';
import type { ReviewPeek } from '../workflows/review.ts';
import {
  actions, ago, bullets, busyLine, button, checkbox, context, divider, escape, fields, fold, left, link, opening, paginate, resultLine, section, slackTime, table, verbatim, words,
  type Block, type Color, type Pages, type Tag,
} from './kit.ts';
import { boostPreview, proposalPreview } from './preview.ts';

export interface CardData {
  job: JobRow;
  assessment: AssessmentRow | undefined;
  /** The full assessment before that one, to say what changed. */
  previous: AssessmentRow | undefined;
  draft: DraftRow | undefined;
  application: ApplicationRow | undefined;
  /** The last look at the submitted proposal. */
  state: ProposalState | null;
  /** Boost bids from the last official preview; Upwork shows them nowhere else. */
  bids: { text: string; at: Date } | null;
  /** The official preview that waits for Chris's confirmation. */
  preview: PreviewRow | undefined;
  boost: BoostState | null;
  /** What a tap has just started; it stands in for the buttons. */
  busy?: string | undefined;
  /** The rest of the stack, on the card that is being reviewed (FR-051). */
  review?: ReviewPeek | null | undefined;
  balance: number | null;
  strategies: Strategy[];
  evidence: Evidence[];
  settings: Settings;
}
type Assessed = CardData & { assessment: AssessmentRow };
type Drafted = CardData & { draft: DraftRow };

export const VERDICTS: Record<string, Tag> = {
  apply: ['Apply', 'green'],
  optional_apply: ['Optional', 'yellow'],
  conditional_apply: ['Needs something from you', 'orange'],
  skip: ['Skip', 'gray'],
  already_applied: ['Already applied', 'blue'],
  closed: ['Listing closed', 'gray'],
  expired: ['Expired', 'gray'],
  invitation_only: ['Waits for an invitation', 'purple'],
};
/** Stages in which Chris decides; the card is posted while the job is still in `notify_queued`. */
const UNDECIDED = ['notify_queued', 'awaiting_user', 'preview_ready'];
const SUPPORT: Record<string, Tag> = { met: ['met', 'green'], partial: ['partly', 'yellow'], gap: ['gap', 'red'], unknown: ['unknown', 'gray'] };
const ratingColor = (n: number): Color => (n >= 4 ? 'green' : n >= 3 ? 'yellow' : 'red');

const count = (n: number | null | undefined) => (n === null || n === undefined ? 'unknown' : String(n));
export const range = (min: number | null | undefined, max: number | null | undefined) =>
  [...new Set([min, max].filter((n) => n !== null && n !== undefined))].map(usd).join(' to ');
export const proposalUrl = (id: string) => `${PROPOSALS_URL}${id}`;

export function competition({ summary: s }: JobRow): { text: string; color: Color; floor: number | null } {
  const floor = s.proposals_count ?? (s.proposals_tier ? TIER_FLOORS[s.proposals_tier] : null);
  const text =
    s.proposals_count !== null ? `${s.proposals_count} proposals`
    : s.proposals_tier ? `${words(s.proposals_tier).replace(' plus', ' or more')} proposals`
    : 'Proposals unknown';
  return { text, floor, color: floor === null ? 'gray' : floor < 10 ? 'green' : floor < 20 ? 'yellow' : floor < 50 ? 'orange' : 'red' };
}

function matchTag(score: number | null, policy: Settings['policy']): Tag | null {
  if (score === null) return null;
  return [`Match ${score}`, score >= policy.boost_threshold ? 'green' : score >= policy.apply_threshold ? 'yellow' : 'orange'];
}

/** The labels with what tells a job apart at a glance: match, who leads, invitation, pay type, age and proposals. */
export function jobFacts(job: JobRow, settings: Settings, assessment: AssessmentRow | undefined): Tag[] {
  const row: Tag[] = [];
  const match = matchTag(job.score, jobPolicy(settings, job, assessment?.created_at));
  if (match) row.push(match);
  if (assessment?.output.delivery.lead_with === 'team') row.push(['Lead with the team', 'purple']);
  if (job.invitation_uid) row.push(['Invited', 'purple']);
  if (job.contract_type) row.push([job.contract_type === 'hourly' ? 'Hourly' : 'Fixed price', 'blue']);
  if (job.published_at) {
    const hours = (Date.now() - job.published_at.getTime()) / HOUR_MS;
    row.push([`Posted ${ago(job.published_at)}`, hours < 3 ? 'green' : hours < 24 ? 'yellow' : 'gray']);
  }
  const { text, color } = competition(job);
  row.push([text, color]);
  return row;
}

const facts = ({ job, settings, assessment }: CardData): Tag[] => jobFacts(job, settings, assessment);

/** Title and summary: enough to know again what the job is. */
export function aboutJob(job: JobRow, assessment: AssessmentRow | undefined): Block {
  const summary = assessment ? `\n${escape(assessment.output.summary.outcome)}\n${escape(assessment.output.summary.client)}` : '';
  return { ...section(`*<${job.url}|${escape(job.title)}>*${summary}`), accessory: link('Open on Upwork', job.url) };
}

const about = ({ job, assessment }: CardData): Block => aboutJob(job, assessment);

/** The next job of the review, on the card that is being reviewed, and how to get to it (FR-051). */
function reviewPart({ job, review }: CardData): Block[] {
  if (!review) return [];
  const { next, after, advance } = review;
  if (!next) return [context('⏹️ This is the last job of the review. Jobs that come later start a new one.')];
  const more = after === 0 ? 'the last one after this' : `then ${after} more`;
  return [
    context(`⏭️ *Next:* <${next.url}|${escape(next.title)}>, match ${next.score ?? 0}, ${more}`),
    actions(`review:${job.id}`, [checkbox('review_advance', 'Show it when I decide on this one', advance), button('review_next', 'Next job now', job.id)]),
  ];
}

const price = ({ output: { terms } }: DraftRow) => (terms.contract_type === 'hourly' ? `${usd(terms.amount)}/h` : `${usd(terms.amount)} fixed`);

/** Before there is a price, what the client offers times the hours the assessment expects. */
function expected({ job: { detail, summary }, assessment, settings: { policy } }: Assessed): string {
  const { expected_hours: hours } = assessment.output.facts;
  const [min, max] = [detail?.budget_min ?? summary.budget_min, detail?.budget_max ?? summary.budget_max];
  const time = hours > 0 ? `About ${hours} h of work` : 'Hours unknown';
  if ((detail?.contract_type ?? summary.contract_type) === 'fixed') return `*${max ? `${range(min, max)} fixed` : 'Price open'}*\n${time}`;
  if (hours <= 0) return time;
  const total = (rate: number) => Math.round((hours * rate) / 10) * 10;
  const rates = [Math.max(min ?? 0, policy.rate_floor), Math.max(max ?? policy.public_rate, policy.rate_floor)];
  return `*${range(total(rates[0]), total(rates[1]))}*\n${time}, estimated`;
}

function opportunity(draft: DraftRow): string {
  const { terms } = draft.output;
  const t = termsOf(draft);
  if (terms.contract_type === 'fixed') return `*${usd(terms.amount)} fixed*\n${terms.hours.base} h, ${usd(Math.round(effectiveRate(t)))}/h effective`;
  const revenue = grossRevenue(t, terms.hours);
  return `*About ${usd(revenue.base)}* (${usd(revenue.low)} to ${usd(revenue.high)})\n${terms.hours.base} h at ${usd(terms.amount)}/h, estimated`;
}

/** What a proposal costs in Connects, and the most for its boost. */
export function boostOf({ job, draft, balance, settings }: Drafted) {
  const base = job.detail?.connects_cost ?? null;
  const max = boostMaximum(job, draft.strategy_snapshot.bidding, balance, base ?? settings.boost.average_base_connects, settings);
  const text = max === 0 ? 'no boost' : `up to ${max} boost later`;
  const planned = max === 0 ? 'No boost planned.' : `It goes out without a boost. Once the client opens or answers proposals, I boost it by myself for at most ${max} Connects.`;
  return { base, text, planned, max, most: (base ?? 0) + max };
}

function overview(data: Assessed): Block {
  const { job, draft, balance, settings } = data;
  const { summary: s, detail: d } = job;
  const boost = draft && boostOf({ ...data, draft });
  const cost = boost
    ? `${boost.base ?? 'Unknown'} to apply + ${boost.text}\nAt most ${usd(boost.most * settings.boost.usd_per_connect)}`
    : d?.connects_cost ? `${d.connects_cost} to apply, ${usd(d.connects_cost * settings.boost.usd_per_connect)}` : 'Unknown until the job page opens';
  const budget = range(d?.budget_min ?? s.budget_min, d?.budget_max ?? s.budget_max);
  const spent = s.client.total_spent === null ? 'spend unknown' : `${usd(s.client.total_spent)} spent`;
  return fields([
    ['Opportunity', draft ? opportunity(draft) : expected(data)],
    ['Client budget', budget ? `${budget}${job.contract_type === 'hourly' ? '/h' : ' fixed'}` : 'Not stated'],
    ['Connects', `${cost}${balance === null ? '' : `, balance ${balance}`}`],
    ['Client', clientText(s.client, spent)],
  ]);
}

const PAYMENT: Record<string, string> = { true: 'payment verified', false: 'payment not verified', null: 'payment not known' };

/** A new client is called out, because Chris decides whether they may be real (DEC-077). */
function clientText(c: JobRow['summary']['client'], spent: string): string {
  if (!isNewClient(c)) return [c.rating ? `★ ${c.rating.toFixed(1)}` : 'No rating', spent, c.country ?? ''].filter(Boolean).join(', ');
  const posted = c.total_posted_jobs ? `${c.total_posted_jobs} ${c.total_posted_jobs === 1 ? 'job' : 'jobs'} posted` : '';
  return `🆕 *New client*: nothing spent or hired on Upwork yet, ${[PAYMENT[String(c.verified)], posted, c.country ?? ''].filter(Boolean).join(', ')}`;
}

const NOT_SENT: Tag = ['Not sent', 'gray'];

/** Everything that reaches the client, and nothing else. `null` is what Upwork does not say. */
interface Sent {
  price: string;
  duration: string | null;
  milestones: { description: string; amount: number }[];
  highlights: string[] | null;
  letter: string;
  answers: { question: string; answer: string }[];
}

function sentByDraft({ job, draft, evidence }: Drafted): Sent {
  const { terms, cover_letter, screening_answers, highlight_evidence_ids } = draft.output;
  return {
    price: price(draft), duration: terms.contract_type === 'fixed' ? words(terms.duration) : null, milestones: terms.milestones,
    // Upwork takes none with the answer to an invitation (DEC-088).
    highlights: job.invitation_uid ? [] : attachable(evidence, highlight_evidence_ids).map((e) => e.title), letter: cover_letter, answers: screening_answers,
  };
}

/** From the request that the official preview was made with. It is what Submit confirms. */
function sentByPreview({ details }: PreviewRow, evidence: Evidence[]): Sent {
  const p = details?.params ?? {};
  const ids: string[] = ['portfolio_project_ids', 'work_history_ids', 'certificate_ids'].flatMap((k) => p[k] ?? []);
  const title = (id: string) => evidence.find((e) => [e.portfolio_project_id, e.work_history_id, e.certificate_id].includes(id))?.title ?? `Highlight ${id}`;
  return {
    price: `${usd(p.charged_amount ?? p.bid ?? 0)}${p.payment_mode ? ' fixed' : '/h'}`, duration: p.estimated_duration ? words(p.estimated_duration) : null, milestones: p.milestones ?? [],
    highlights: ids.map(title), letter: p.cover_letter ?? '', answers: p.answers ?? [],
  };
}

/** As Upwork returns a submitted proposal, also one that Chris wrote there by hand. */
function sentByUpwork({ payload: p }: ApplicationRow): Sent | null {
  if (!p.proposalCoverLetter) return null;
  const answers = (p.questionsAnswers ?? []).map((a: Record<string, unknown>) => ({ question: stripTags(a.question), answer: stripTags(a.answer) }));
  return { price: usd(Number(p.terms?.chargeRate?.rawValue ?? 0)), duration: null, milestones: [], highlights: null, letter: stripTags(p.proposalCoverLetter), answers };
}

/** The proposal itself, apart from everything that is only for Chris. */
function sentFold(title: string, label: Tag, sent: Sent, open: boolean): Block {
  const { price, duration, milestones, highlights, letter, answers } = sent;
  return fold('outbox_tray', title, [label, [price, 'blue']], [
    fields([
      ['Price', price],
      ...(duration ? [['Duration', duration] satisfies [string, string]] : []),
      ...(highlights ? [['Highlights from your profile', highlights.length > 0 ? bullets(highlights) : 'None'] satisfies [string, string]] : []),
    ]),
    ...(milestones.length > 0 ? [table([['Milestone', 'Amount'], ...milestones.map((m) => [m.description, usd(m.amount)])])] : []),
    section('*Cover letter*'),
    ...verbatim(letter),
    ...(answers.length > 0 ? [section('*Answers to the questions of the client*'), ...verbatim(answers.map((a) => `${a.question}\n${a.answer}`).join('\n\n'))] : []),
  ], open);
}

function reasoningFold({ draft }: Drafted): Block {
  const { fit_rationale, approach, terms } = draft.output;
  const strategy = `${draft.strategy_snapshot.name}${draft.applicable_strategy_ids.includes(draft.strategy_id) ? '' : ' (no specific strategy matched)'}`;
  return fold('bulb', 'Why this approach', [NOT_SENT, [draft.strategy_snapshot.name, 'purple']], [
    section(
      ([
        ['Strategy', `${strategy}. ${fit_rationale}`],
        ['Opening', approach.opening],
        ['Price', approach.price_position],
        ['Question at the end', approach.client_question],
        ['Hours I expect', `${terms.hours.low} at least, ${terms.hours.base} likely, ${terms.hours.high} at most`],
      ] as const).filter(([, text]) => text).map(([label, text]) => `*${label}*\n${escape(text)}`).join('\n'),
    ),
  ]);
}

/** What helps Chris decide. */
function forChrisFold({ job, assessment, draft }: Assessed): Block[] {
  const a = assessment.output;
  const risks = [...a.soft_downsides, ...a.risks];
  const later = job.answered ? [...a.conditions, ...a.ai_gaps].map((q) => q.question) : [];
  const blocks = [
    ...(draft?.output.notes_for_chris ? [section(`*📌 Note*\n${escape(draft.output.notes_for_chris)}`)] : []),
    ...(a.reasons_to_apply.length > 0 ? [section(`*✅ Why it fits*\n${bullets(a.reasons_to_apply)}`)] : []),
    ...(risks.length > 0 ? [section(`*⚠️ Risks*\n${bullets(risks)}`)] : []),
    ...(later.length > 0 ? [section(`*❔ Still open*\n${bullets(later)}`)] : []),
    ...(job.detail ? [] : [section('*🔒 Not opened yet*\nUpwork limits how many job pages can be opened, so this comes from the search result. Look at the job before you send: it may have questions, and the Connects cost is unknown.')]),
  ];
  return blocks.length > 0 ? [fold('eyes', 'Only for you', [NOT_SENT], blocks)] : [];
}

function matchFold(data: Assessed): Block {
  const a = data.assessment.output;
  const input = scoreInput(data.job, a);
  const changed = overrides(input, data.settings.policy);
  const counted = countedRatings(input, data.settings.policy);
  const posting = postingCost(input, data.settings.policy);
  // Where code overrides a rating (DEC-070, DEC-077), the card says why, and what Claude had rated.
  const why = (f: Factor) => {
    const o = changed[f];
    return o ? `${o.why} Rated ${input.ratings[f]} without that: ${a.ratings[f].why}` : a.ratings[f].why;
  };
  return fold('dart', 'Match', [matchTag(data.job.score, jobPolicy(data.settings, data.job, data.assessment?.created_at)) ?? ['Not scored', 'gray']], [
    table([['Factor', '0 to 5', 'Why'], ...FACTORS.map((f) => [FACTOR_NAMES[f], [String(counted[f]), ratingColor(counted[f])] as Tag, why(f)])]),
    // A thin posting costs points outside the ratings (DEC-078).
    ...(posting.points > 0 ? [context(`Posting: ${posting.points} points off the score: ${posting.why.join(', ')}`)] : []),
    ...(a.requirements.length > 0
      ? [table([['Requirement', 'Importance', 'Support'], ...a.requirements.slice(0, 15).map((r) => [r.requirement, r.type, SUPPORT[r.support]])])]
      : []),
    section(`*The problem*\n${escape(a.summary.problem)}\n*Why now*\n${escape(a.summary.why_now)}\n*Who does the work*\n${a.delivery.lead_with === 'team' ? 'Lead with the team' : 'You personally'}: ${escape(a.delivery.why)}`),
  ]);
}

/** Upwork gives bid amounts without saying whether they are per hour or in total, so the card says that too. */
function bidAmounts({ detail }: JobRow): string {
  const b = detail?.bids;
  if (!b) return 'Not given by Upwork';
  return `${range(b.min, b.max)}${b.average === null ? '' : `, average ${usd(b.average)}`} (Upwork does not say if per hour or in total)`;
}

function competitionFold(data: CardData): Block {
  const { job, draft, bids, settings } = data;
  const { text, color } = competition(job);
  const seen = job.detail?.activity;
  const boost = draft && boostOf({ ...data, draft });
  const labels: Tag[] = [[text, color]];
  if (boost) labels.push([boost.text, boost.most > (boost.base ?? 0) ? 'purple' : 'gray']);
  return fold('bar_chart', 'Competition and boost', labels, [
    table([
      ['Activity on the job', 'Now'],
      ['Proposals', text],
      ...(UNDECIDED.includes(job.stage) ? [['When yours could arrive', `about ${proposalsOnArrival(job, settings.policy.competition)} proposals`]] : []),
      ['Bid amounts', bidAmounts(job)],
      ['Interviewing', count(seen?.interviewing)],
      ['Invitations sent', count(seen?.invites_sent)],
      ['Offers, hires', `${count(seen?.offered)}, ${count(seen?.hired)}`],
      ['Boost bids', bids ? `${bids.text} (${ago(bids.at)})` : 'Upwork shows them only in its preview: they are on the card before you submit'],
    ]),
    ...(draft && boost ? [section(`*Boost assessment*\n${escape(draft.output.boost_assessment)}\n_${boost.planned}_`)] : []),
    ...(job.detail_at ? [context(`Read from Upwork ${ago(job.detail_at)}`)] : []),
  ]);
}

function clientFold({ job }: CardData): Block {
  const { client: s } = job.summary;
  const c = job.detail?.client;
  const labels: Tag[] = [];
  if (s.rating) labels.push([`${s.rating.toFixed(1)} stars`, s.rating >= 4.5 ? 'green' : s.rating >= 4 ? 'yellow' : 'red']);
  if (c && c.hire_rate_percent !== null) labels.push([`${c.hire_rate_percent}% hire rate`, c.hire_rate_percent >= 60 ? 'green' : c.hire_rate_percent >= 30 ? 'yellow' : 'red']);
  if (s.verified === false) labels.push(['Payment not verified', 'red']);
  return fold('bust_in_silhouette', 'Client', labels, [
    table([
      ['Client', 'What Upwork shows'],
      ['Posted the job', job.published_at ? ago(job.published_at) : 'unknown'],
      ['Last viewed the job', 'Upwork does not share this with apps'],
      ['Place', [s.country, c?.timezone].filter(Boolean).join(', ') || 'unknown'],
      ['Payment verified', s.verified === null ? 'unknown' : s.verified ? 'yes' : 'no'],
      ['Rating', s.rating ? `${s.rating.toFixed(1)}${c?.feedback_count ? ` from ${c.feedback_count} reviews` : ''}` : 'none'],
      ['Spent', s.total_spent === null ? 'unknown' : usd(s.total_spent)],
      ['Hire rate', c && c.hire_rate_percent !== null ? `${c.hire_rate_percent}%` : 'unknown'],
      ['Jobs posted, open now', `${count(c?.jobs_posted ?? s.total_posted_jobs)}, ${count(c?.open_jobs)}`],
      ['Contracts, active now', `${count(c?.contracts_total ?? s.total_hires)}, ${count(c?.contracts_active)}`],
    ]),
  ]);
}

/** What the client wrote to Chris with the invitation, apart from the posting. */
const invitationFold = ({ job }: CardData): Block[] => (job.invitation_letter ? [fold('love_letter', 'Invitation', [], verbatim(job.invitation_letter))] : []);

const postingFold = ({ job }: CardData): Block => fold('page_facing_up', 'Job posting', [], verbatim(job.detail?.description || job.summary.description));

function checksFold({ draft }: Drafted): Block[] {
  const { review } = draft;
  const { claim_audit } = draft.output;
  const blocks = [
    ...(claim_audit.length > 0 ? [table([['Claim', 'Evidence', 'Level'], ...claim_audit.map((c) => [c.claim, c.evidence_id, c.level])])] : []),
    ...(review
      ? [section(`*Read as the client (before the last revision)*\n${bullets([...review.stands_out.map((x) => `Stands out: ${x}`), ...review.generic_parts.map((x) => `Generic: ${x}`), ...review.missing.map((x) => `Missing: ${x}`)])}`)]
      : []),
  ];
  return blocks.length > 0 ? [fold('mag_right', 'Claims and review', [NOT_SENT], blocks)] : [];
}

function activityTable(a: ApplicationRow, state: ProposalState | null): Block {
  const seen = (...numbers: (keyof ProposalState)[]) => (state ? numbers.map((k) => count(state[k] as number | null)).join(', ') : 'not read yet');
  return table([
    ['Your proposal', a.status],
    ['Submitted', a.submitted_at ? ago(a.submitted_at) : 'unknown'],
    ['Opened by the client', a.client_viewed === null ? 'unknown' : a.client_viewed ? 'yes' : 'not yet'],
    ['Proposals on the job, opened', seen('proposals_total', 'proposals_opened')],
    ['Shortlisted, messaged', seen('shortlisted', 'messaged')],
    ['Interviewing, offers, hires', seen('interviewing', 'offered', 'hired')],
    ['Boost', a.boosted ? `yes${a.connects_bid ? `, ${a.connects_bid} Connects` : ''}` : 'none'],
  ]);
}

/** Where a submitted proposal stands, as labels. */
export function proposalTags(a: ApplicationRow, state: ProposalState | null, boost: BoostState | null = null): Tag[] {
  const row: Tag[] = [[a.status, a.status === 'Declined' ? 'gray' : 'blue']];
  if (a.client_viewed) row.push(['Opened by the client', 'green']);
  if (state?.messaged) row.push([`${state.messaged} messaged`, 'orange']);
  if (state?.proposals_total) row.push([`${state.proposals_opened ?? 0} of ${state.proposals_total} opened`, state.proposals_opened ? 'yellow' : 'gray']);
  row.push(a.boosted ? ['Boosted', 'purple'] : ['Not boosted', 'gray']);
  if (!a.boosted && boost?.closed === null && boost.ends_at) row.push([boost.waiting ? 'Boost waits for the client' : `Boost possible for ${left(boost.ends_at)}`, 'gray']);
  return row;
}

/** What the card shows while no button would work. */
const WORKING: Partial<Record<Stage, string>> = {
  detail_queued: 'Opening the job page.',
  assess_queued: 'Assessing the job with what you told me. This takes a few minutes.',
  draft_queued: 'Writing the proposal. This takes a few minutes.',
  revise_queued: 'Working on what you asked for.',
  preview_pending: 'Asking Upwork for the official preview. Nothing is sent by that.',
};

const CLOSED: Partial<Record<string, string>> = { skip: 'You skipped this job', already_applied: 'You already applied to this job', closed: 'This job is closed', expired: 'This job is too old now', invitation_only: 'Set aside until you are invited' };

/** What is being done for a job, or why it waits. The stage is newer than what Chris last chose, except while that is being done. */
function workingOn({ job, busy }: CardData): string {
  if (job.retry_at && job.retry_at.getTime() > Date.now()) {
    return `This waits. ${job.attempts > 0 ? 'The last try did not work.' : escape(job.last_error ?? '')} I try again by myself at ${slackTime(job.retry_at)}.`;
  }
  const working = WORKING[job.stage];
  return (job.stage === 'preview_pending' ? (busy ?? working) : (working ?? busy)) ?? words(job.stage);
}

/** Chris does not have to wait for the service: they can stop it, or write something that takes the place of what it does. */
function whileWorking(data: CardData): Block[] {
  const { job, draft } = data;
  const line = busyLine(workingOn(data));
  if (!WORKING[job.stage]) return [line];
  return [
    line,
    actions(`job:${job.id}`, [button('stop', draft ? `Stop, go back to draft ${draft.version}` : 'Stop', job.id), button('skip', 'Skip', job.id)]),
    context('Write in the thread to add or change something. I then start over with that.'),
  ];
}

function cardAsk(data: CardData): { ask: Ask; step: JobAsk | null } {
  const { job, assessment, draft, settings } = data;
  const info = (title: string, icon: string) => ({ ask: { title, icon, urgency: 'info' } as const, step: null });
  if (job.stage === 'closed') return info(job.disposition === 'skip' && !job.closed_reason?.startsWith('you ') ? 'Skipped' : (CLOSED[job.disposition ?? ''] ?? 'This job is closed'), '🗂️');
  if (job.stage === 'submitted' || job.stage === 'monitoring') return info('Proposal submitted', '✅');
  if (!assessment || !UNDECIDED.includes(job.stage)) return info('Working on it', '⏳');
  const step = jobStep(job, assessment, draft);
  return { ask: jobAsk(step, jobUrgency(job, settings.policy)), step };
}

function closedCard(data: CardData, ask: Ask): Pages {
  const { job, assessment, busy } = data;
  return paginate(
    [
      ...opening(ask, facts(data)),
      about(data),
      ...resultLine(job.closed_reason ? `Why: ${escape(job.closed_reason)}` : null),
      busy ? busyLine(busy) : actions(`job:${job.id}`, [button('reopen', 'Reopen', job.id)]),
      ...reviewPart(data),
    ],
    [...(assessment ? [matchFold({ ...data, assessment })] : []), clientFold(data), postingFold(data)],
    [],
  );
}

/** The button for a boost that can still be added, or why there is none. */
export function boostChoice(a: ApplicationRow, boost: BoostState | null, auto: AutoBoost | null, style?: 'primary'): { buttons: Block[]; note: string | null } {
  if (a.boosted || !boost) return { buttons: [], note: null };
  if (boost.closed) return { buttons: [], note: `No boost: ${boost.closed}.` };
  const armed = isArmed(auto);
  const change = auto && !auto.outcome ? [button('change_boost', 'Change boost maximum', a.job_id)] : [];
  if (armed && !boost.too_dear) return { buttons: change, note: `I boost this by myself for at most ${auto.max} Connects, ${boost.waiting ? 'once the client opens or answers proposals' : 'at my next look, because the client is active'}.` };
  if (boost.waiting) return { buttons: change, note: `No boost yet: ${boost.waiting}. Upwork charges a top place even when nobody looks at it, so I wait for that.` };
  const check = (text: string, connects: number | '' = '') => button('prepare_boost', text, `${a.proposal_id}|${connects}`, style);
  // Upwork did not take it from the service, so Chris adds it on the page of the proposal.
  if (auto?.outcome?.type === 'refused') return { buttons: [button('work_out_bid', 'Work out a bid', a.job_id, style)], note: 'My boost did not go through. You can still try it on Upwork, on the page of the proposal.' };
  if (!boost.too_dear) return { buttons: [check('Check boost price'), ...change], note: null };
  const { needed, affordable } = a.boost_refusal!;
  return {
    buttons: [needed! <= (affordable ?? 0) ? check(`Go higher: check ${needed} Connects`, needed!) : check('Check the price again'), ...change],
    note: `At the last check ${ago(new Date(a.boost_refusal!.at))}, ${boost.too_dear}.`,
  };
}

function submittedCard(data: CardData, ask: Ask): Pages {
  const { job, assessment, draft, application: a, state, busy, boost, preview, settings } = data;
  const choice = a && !preview ? boostChoice(a, boost, job.auto_boost) : null;
  const sent = a ? sentByUpwork(a) : null;
  return paginate(
    [
      ...opening(ask, a ? proposalTags(a, state, boost) : [['Not listed by Upwork yet', 'gray']]),
      about(data),
      ...resultLine(job.last_result),
      ...(busy ? [busyLine(busy)]
        : preview?.type === 'boost' ? boostPreview(preview, settings)
        : a ? [actions(`job:${job.id}`, [link('Open the proposal', proposalUrl(a.proposal_id)), ...choice!.buttons]), ...(choice!.note ? [context(choice!.note)] : [])]
        : []),
      ...(a ? [activityTable(a, state)] : []),
      ...reviewPart(data),
    ],
    [...(sent ? [sentFold('What the client got', ['Sent', 'green'], sent, false)] : []), ...(draft ? [reasoningFold({ ...data, draft })] : []), ...(assessment ? [matchFold({ ...data, assessment })] : []), postingFold(data)],
    [],
  );
}

/** How well a job matches, and what made that change or speaks against it. */
export function matchText(assessment: AssessmentRow, previous: AssessmentRow | undefined): string {
  const changes = previous ? changedRatings(previous.output.ratings, assessment.output.ratings) : [];
  const weak = assessment.disposition === 'skip' ? weakRatings(assessment.output.ratings) : [];
  const was = previous && previous.score !== assessment.score ? `, it was ${previous.score}` : '';
  const lines = changes.length > 0 ? changes.map((c) => `${FACTOR_NAMES[c.factor]} ${c.before} to ${c.after}: ${c.why}`) : weak.map((r) => `${FACTOR_NAMES[r.factor]} ${r.rating}: ${r.why}`);
  const [then, now] = [previous?.output.ratings.timing_competition.proposals, assessment.output.ratings.timing_competition.proposals];
  if (typeof then === 'number' && typeof now === 'number' && now > then) lines.push(`Proposals went from ${then} to ${now} meanwhile. That alone changes nothing in what I suggest.`);
  // A rule that skips a job counts before its score, so a score that rose says so instead of looking like a contradiction (development note 22).
  const why = !assessment.reason ? '' : assessment.disposition === 'skip' && !/below the threshold/.test(assessment.reason)
    ? `, but ${escape(assessment.reason)}, and that skips a job whatever its score`
    : ` (${escape(assessment.reason)})`;
  return `The match is ${assessment.score}${was}${why}.${lines.length > 0 ? `\n${bullets(lines)}` : ''}`;
}

/** One question and one row of buttons for each step. Filling in happens in a window that a button opens. */
function decision(data: Assessed, step: JobAsk): Block[] {
  const { job, assessment, previous, draft, preview, settings } = data;
  const skip = button('skip', 'Skip', job.id);
  if (step === 'submit') {
    return preview ? [section('*Last step.* Submit sends exactly what is in *What the client gets* below, and nothing else. Nothing has been sent yet.'), ...proposalPreview(preview, settings, draft ? boostOf({ ...data, draft }).max : 0)] : [];
  }
  if (step === 'send_by_hand') {
    const { at, verified } = job.submit_failure!;
    const [url, way] = job.invitation_uid
      ? [PROPOSALS_URL, 'open your invitations on Upwork, accept this one']
      : [job.url, 'open the job on Upwork, tap *Apply now* there'];
    return [
      section(`*You confirmed it, and Upwork failed to submit it.* ${verified ? 'Nothing was sent and no Connects were spent.' : 'I could not read your proposals afterwards, so check there first that it was not sent.'}${job.detail ? '' : ' Upwork had not let me open the job page, so the client may ask for something that I could not see. *Apply now* on Upwork shows it.'}\nThe surest way now: ${way}, and copy what is in *What the client gets* below. I notice it within about an hour and follow it from there.`),
      actions(`job:${job.id}`, [
        { ...link('Submit it on Upwork', url), style: 'primary' },
        button('prepare', 'Try again here', job.id),
        ...(job.detail || job.pasted_page ? [] : [button('paste_page', 'Paste the questions', job.id)]),
        button('change', 'Change something', job.id),
        skip,
      ]),
      context(`Upwork asks not to repeat a failed request at once, so *Try again here* works from ${slackTime(new Date(Date.parse(at) + RETRY_AFTER_MS))} on.${job.detail || job.pasted_page ? '' : ' It opens the job page first; if Upwork refuses, paste the questions.'}`),
    ];
  }
  if (step === 'skip') {
    return [
      section(`*Why I would skip it*\n${matchText(assessment, previous)}`),
      actions(`job:${job.id}`, [
        button('skip', 'Yes, skip it', job.id, 'primary'),
        button('write', draft ? 'No, write a new draft' : 'No, write the proposal', job.id),
        ...(draft ? [button('keep_draft', `No, go on with draft ${draft.version}`, job.id)] : []),
      ]),
    ];
  }
  if (step === 'write') {
    return [
      actions(`job:${job.id}`, [button('write', 'Yes, write it', job.id, 'primary'), skip]),
      context('The letter and the price are here a few minutes later, for you to check and change. Nothing is sent by this.'),
    ];
  }
  if (step === 'set_aside') {
    return [
      section('*Upwork cannot read this job any more.* The client has probably made it private, so that only invited freelancers can apply. Open it on Upwork to be sure.'),
      actions(`job:${job.id}`, [button('set_aside', 'Wait for an invitation', job.id, 'primary'), button('prepare', 'Try again', job.id), skip]),
      context('Waiting takes it off your list. If the client invites you, it comes back here as it is now.'),
    ];
  }
  const questions = openQuestions(job, assessment);
  const n = questions.length === 1 ? '1 question' : `${questions.length} questions`;
  const prepare = button('prepare', step === 'reply' ? 'Yes, prepare my answer' : 'Yes, prepare it', job.id, 'primary');
  const byHand = step === 'reply' ? ` You can also answer by hand, under <${PROPOSALS_URL}|your invitations on Upwork>.` : '';
  if (step !== 'answer' && !job.detail && !job.pasted_page) {
    return [
      actions(`job:${job.id}`, [prepare, button('paste_page', 'Paste the questions', job.id), button('change', 'Change something', job.id), skip]),
      context(`I have not read this job page yet, so *Prepare* opens it first to see the client's questions. If Upwork does not open it for me, paste them with *Paste the questions*, and I prepare it from that. Nothing is sent by this.${byHand}`),
    ];
  }
  return [
    ...(step === 'answer'
      ? [section(`*My ${n} first, because the answers ${draft ? 'change' : 'go into'} the proposal*\n${bullets(questions.map((q) => q.question))}`)]
      : []),
    actions(`job:${job.id}`, [
      step === 'answer' ? button('answer', `Yes, answer ${n}`, job.id, 'primary') : prepare,
      ...(draft ? [button('change', 'Change something', job.id)] : []),
      skip,
    ]),
    context(step === 'answer' ? `You can leave questions open.${draft ? '' : ' Then I write the proposal, for you to check and change.'} Nothing is sent by this.` : `Next you see the official preview with the price in Connects. Nothing is sent by this.${byHand}`),
  ];
}

/** The whole suggestion: what is asked and the buttons on top, the reasons below, long parts folded. */
export function jobCard(data: CardData): Pages {
  const { job, assessment, draft, busy } = data;
  const { ask, step } = cardAsk(data);
  if (job.stage === 'closed') return closedCard(data, ask);
  if (job.stage === 'submitted' || job.stage === 'monitoring') return submittedCard(data, ask);
  const top = [
    ...opening(ask, facts(data), step && !busy ? undefined : ['Wait for me', 'blue']),
    about(data),
    ...resultLine(job.last_result),
  ];
  if (!assessment) return { main: [...top, busyLine(workingOn(data))], more: [] };

  // Drafts from before this was asked do not have it.
  const missing = draft?.output.missing_for_client ?? [];
  // Details stay folded, except what the client gets where Chris has to read or copy it now.
  const sent = draft && sentFold(
    'What the client gets', ['This is sent', 'green'],
    step === 'submit' && data.preview ? sentByPreview(data.preview, data.evidence) : sentByDraft({ ...data, draft }), step === 'submit' || step === 'send_by_hand',
  );
  return paginate(
    [
      ...top,
      ...(step !== 'submit' ? [overview({ ...data, assessment })] : []),
      ...(draft && draft.problems.length > 0 && step !== 'skip' ? [section(`*🚧 Fix before sending*\n${bullets(draft.problems)}`)] : []),
      ...(missing.length > 0 && step !== 'skip' ? [section(`*🧩 The client also asks for this, and the proposal leaves it out*\n${bullets(missing)}\n_Tell me with *Change something*, or send it without._`)] : []),
      ...(busy || !step ? whileWorking(data) : decision({ ...data, assessment }, step)),
      ...reviewPart(data),
      divider,
    ],
    [
      ...(sent ? [sent] : []),
      ...forChrisFold({ ...data, assessment }),
      ...(draft ? [reasoningFold({ ...data, draft })] : []),
      competitionFold(data),
      matchFold({ ...data, assessment }),
      clientFold(data),
      ...(draft ? checksFold({ ...data, draft }) : []),
      ...invitationFold(data),
      postingFold(data),
    ],
    [],
  );
}

/** The line Slack shows in a notification. */
export function cardTitle(data: CardData): string {
  const { job, draft } = data;
  return [headlineOf(cardAsk(data).ask), job.title, job.score === null ? '' : `match ${job.score}`, draft ? price(draft) : ''].filter(Boolean).join(' | ');
}

/** An earlier draft, folded, for the thread. */
export function earlierDraft(draft: DraftRow): Block {
  const answers = draft.output.screening_answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`).join('\n\n');
  return fold('scroll', `Draft ${draft.version}, replaced`, [NOT_SENT, [price(draft), 'gray']], [...verbatim(draft.output.cover_letter), ...(answers ? verbatim(answers) : [])]);
}
