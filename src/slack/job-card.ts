import type { Evidence } from '../policy/library.ts';
import { boostPlan, effectiveRate, grossRevenue } from '../policy/money.ts';
import type { Strategy } from '../policy/strategy.ts';
import type { Settings } from '../settings.ts';
import type { ApplicationRow, AssessmentRow, DraftRow, JobRow } from '../store.ts';
import { termsOf } from '../submission.ts';
import type { ProposalState, ProposalsTier } from '../upwork/parse.ts';
import { formBlocks, TIMING_LABELS } from './card-form.ts';
import {
  actions, ago, bullets, button, context, escape, fields, fold, link, paginate, section, table, tags, usd, verbatim, words, type Block, type Color, type Pages, type Tag,
} from './kit.ts';

export interface CardData {
  job: JobRow;
  assessment: AssessmentRow | undefined;
  draft: DraftRow | undefined;
  application: ApplicationRow | undefined;
  /** The last look at the submitted proposal. */
  state: ProposalState | null;
  /** Boost bids from the last official preview; Upwork shows them nowhere else. */
  bids: { text: string; at: Date } | null;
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
  skip: ['Skipped', 'gray'],
  already_applied: ['Already applied', 'blue'],
  closed: ['Listing closed', 'gray'],
  expired: ['Expired', 'gray'],
};
/** Stages in which the card has forms and buttons; it is posted while the job is still in `notify_queued`. */
const UNDECIDED = ['notify_queued', 'awaiting_user', 'preview_ready'];
const SUPPORT: Record<string, Tag> = { met: ['met', 'green'], partial: ['partly', 'yellow'], gap: ['gap', 'red'], unknown: ['unknown', 'gray'] };
const ratingColor = (n: number): Color => (n >= 4 ? 'green' : n >= 3 ? 'yellow' : 'red');
const TIER_FLOORS: Record<ProposalsTier, number> = { fewer_than_5: 0, '5_to_10': 5, '10_to_15': 10, '15_to_20': 15, '20_to_50': 20, '50_plus': 50 };

const count = (n: number | null | undefined) => (n === null || n === undefined ? 'unknown' : String(n));
export const range = (min: number | null | undefined, max: number | null | undefined) =>
  [...new Set([min, max].filter((n) => n !== null && n !== undefined))].map(usd).join(' to ');
export const proposalUrl = (id: string) => `https://www.upwork.com/nx/proposals/${id}`;

export function competition({ summary: s }: JobRow): { text: string; color: Color; floor: number | null } {
  const floor = s.proposals_count ?? (s.proposals_tier ? TIER_FLOORS[s.proposals_tier] : null);
  const text =
    s.proposals_count !== null ? `${s.proposals_count} proposals`
    : s.proposals_tier ? `${words(s.proposals_tier).replace(' plus', ' or more')} proposals`
    : 'Proposals unknown';
  return { text, floor, color: floor === null ? 'gray' : floor < 10 ? 'green' : floor < 20 ? 'yellow' : floor < 50 ? 'orange' : 'red' };
}

function matchTag({ job: { score }, settings: { policy } }: CardData): Tag | null {
  if (score === null) return null;
  return [`Match ${Math.round(score)}`, score >= policy.boost_threshold ? 'green' : score >= policy.apply_threshold ? 'yellow' : 'orange'];
}

function headline(data: CardData): Block[] {
  const { job } = data;
  const row: Tag[] = [];
  if (job.disposition) row.push(VERDICTS[job.disposition]);
  const match = matchTag(data);
  if (match) row.push(match);
  if (data.assessment?.output.delivery.lead_with === 'team') row.push(['Lead with the team', 'purple']);
  if (job.invitation_uid) row.push(['Invited', 'purple']);
  if (job.contract_type) row.push([job.contract_type === 'hourly' ? 'Hourly' : 'Fixed price', 'blue']);
  if (job.published_at) {
    const hours = (Date.now() - job.published_at.getTime()) / 3_600_000;
    row.push([`Posted ${ago(job.published_at)}`, hours < 3 ? 'green' : hours < 24 ? 'yellow' : 'gray']);
  }
  const { text, color } = competition(job);
  row.push([text, color]);
  return [tags(row), { ...section(`*<${job.url}|${escape(job.title)}>*`), accessory: link('Open on Upwork', job.url) }];
}

const price = ({ output: { terms } }: DraftRow) => (terms.contract_type === 'hourly' ? `${usd(terms.amount)}/h` : `${usd(terms.amount)} fixed`);

function opportunity(draft: DraftRow): string {
  const { terms } = draft.output;
  const t = termsOf(draft);
  if (terms.contract_type === 'fixed') return `*${usd(terms.amount)} fixed*\n${terms.hours.base} h, ${usd(Math.round(effectiveRate(t)))}/h effective`;
  const revenue = grossRevenue(t, terms.hours);
  return `*About ${usd(revenue.base)}* (${usd(revenue.low)} to ${usd(revenue.high)})\n${terms.hours.base} h at ${usd(terms.amount)}/h, estimated`;
}

function boostOf({ job, draft, balance, settings }: Drafted) {
  const base = job.detail?.connects_cost ?? null;
  const plan = boostPlan(job, draft.strategy_snapshot.bidding, balance, base ?? settings.boost.average_base_connects, settings);
  const chosen = draft.output.boost_connects;
  const text =
    chosen !== null ? `${chosen} boost (yours)`
    : plan.limit === 0 ? 'no boost'
    : plan.timing === 'when_client_active' ? `up to ${plan.limit} boost later`
    : `up to ${plan.limit} boost`;
  const planned = chosen === null && plan.limit === 0 ? 'No boost planned.' : `${TIMING_LABELS[plan.timing]}, at most ${chosen ?? plan.limit} Connects.`;
  return { base, text, planned, most: (base ?? 0) + (chosen ?? plan.limit) };
}

function overview(data: Drafted): Block {
  const { job, draft, balance, settings } = data;
  const { summary: s, detail: d } = job;
  const boost = boostOf(data);
  const budget = range(d?.budget_min ?? s.budget_min, d?.budget_max ?? s.budget_max);
  const spent = s.client.total_spent === null ? 'spend unknown' : `${usd(s.client.total_spent)} spent`;
  return fields([
    ['Opportunity', opportunity(draft)],
    ['Client budget', budget ? `${budget}${job.contract_type === 'hourly' ? '/h' : ' fixed'}` : 'Not stated'],
    ['Connects', `${boost.base ?? 'Unknown'} to apply + ${boost.text}\nAt most ${usd(boost.most * settings.boost.usd_per_connect)}${balance === null ? '' : `, balance ${balance}`}`],
    ['Client', [s.client.rating ? `★ ${s.client.rating.toFixed(1)}` : 'No rating', spent, s.client.country ?? ''].filter(Boolean).join(', ')],
  ]);
}

function proposalFold({ draft, evidence }: Drafted): Block {
  const { output } = draft;
  const { terms } = output;
  const highlights = output.highlight_evidence_ids.map((id) => evidence.find((e) => e.id === id)?.title ?? id);
  const answers = output.screening_answers.map((a) => `*${escape(a.question)}*\n${escape(a.answer)}`).join('\n\n');
  return fold('memo', `Proposal draft ${draft.version}`, [[price(draft), 'blue'], [`${terms.hours.base} h`, 'gray'], [words(terms.duration), 'gray']], [
    fields([
      [terms.contract_type === 'hourly' ? 'Rate' : 'Price', price(draft)],
      ['Hours (low, likely, high)', `${terms.hours.low}, ${terms.hours.base}, ${terms.hours.high}`],
      ['Strategy', `${escape(draft.strategy_snapshot.name)}${draft.applicable_strategy_ids.includes(draft.strategy_id) ? '' : ' (no specific strategy matched)'}`],
      ['Highlights', highlights.length > 0 ? bullets(highlights) : 'None'],
    ]),
    ...(terms.milestones.length > 0 ? [table([['Milestone', 'Amount'], ...terms.milestones.map((m) => [m.description, usd(m.amount)])])] : []),
    section('*Cover letter*'),
    ...verbatim(output.cover_letter),
    ...(answers ? [section(`*Screening answers*\n\n${answers}`)] : []),
    section(`*Why this approach*\n${bullets([output.fit_rationale, output.approach.opening, output.approach.price_position, output.approach.client_question].filter(Boolean))}`),
  ]);
}

function matchFold(data: Assessed): Block {
  const a = data.assessment.output;
  return fold('dart', 'Match', [matchTag(data) ?? ['Not scored', 'gray']], [
    table([['Factor', '0 to 5', 'Why'], ...Object.entries(a.ratings).map(([k, r]) => [words(k), [String(r.rating), ratingColor(r.rating)] as Tag, r.why])]),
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
  const { job, draft, bids } = data;
  const { text, color } = competition(job);
  const seen = job.detail?.activity;
  const boost = draft && boostOf({ ...data, draft });
  const labels: Tag[] = [[text, color]];
  if (boost) labels.push([boost.text, boost.most > (boost.base ?? 0) ? 'purple' : 'gray']);
  return fold('bar_chart', 'Competition and boost', labels, [
    table([
      ['Activity on the job', 'Now'],
      ['Proposals', text],
      ['Bid amounts', bidAmounts(job)],
      ['Interviewing', count(seen?.interviewing)],
      ['Invitations sent', count(seen?.invites_sent)],
      ['Offers, hires', `${count(seen?.offered)}, ${count(seen?.hired)}`],
      ['Boost bids', bids ? `${bids.text} (${ago(bids.at)})` : 'Upwork shows them only in its preview: tap Prepare to see them'],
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
  return blocks.length > 0 ? [fold('mag_right', 'Claims and review', [], blocks)] : [];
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
export function proposalTags(a: ApplicationRow, state: ProposalState | null): Tag[] {
  const row: Tag[] = [[a.status, a.status === 'Declined' ? 'gray' : 'blue']];
  if (a.client_viewed) row.push(['Opened by the client', 'green']);
  if (state?.messaged) row.push([`${state.messaged} messaged`, 'orange']);
  if (state?.proposals_total) row.push([`${state.proposals_opened ?? 0} of ${state.proposals_total} opened`, state.proposals_opened ? 'yellow' : 'gray']);
  row.push(a.boosted ? ['Boosted', 'purple'] : ['Not boosted', 'gray']);
  return row;
}

function closedCard(data: CardData): Pages {
  const { job, assessment } = data;
  return paginate(
    [...headline(data), context(`Closed: ${escape(job.closed_reason ?? 'no reason recorded')}`)],
    [...(assessment ? [matchFold({ ...data, assessment })] : []), clientFold(data), postingFold(data)],
    [actions(`job:${job.id}`, [button('reopen', 'Reopen', job.id)])],
  );
}

function submittedCard(data: CardData): Pages {
  const { job, assessment, draft, application: a, state } = data;
  const boost = a && !a.boosted ? [button('prepare_boost', 'Prepare a boost', `${a.proposal_id}|`)] : [];
  return paginate(
    [...headline(data), ...(a ? [tags(proposalTags(a, state)), activityTable(a, state)] : [context('Submitted. Upwork does not list the proposal yet.')])],
    [...(draft ? [proposalFold({ ...data, draft })] : []), ...(assessment ? [matchFold({ ...data, assessment })] : []), postingFold(data)],
    a ? [actions(`job:${job.id}`, [link('Open the proposal', proposalUrl(a.proposal_id)), ...boost])] : [],
  );
}

/** The whole suggestion: the decision on top, long parts folded, and forms to answer with. */
export function jobCard(data: CardData): Pages {
  const { job, assessment, draft } = data;
  if (job.stage === 'closed') return closedCard(data);
  if (job.stage === 'submitted' || job.stage === 'monitoring') return submittedCard(data);
  if (!assessment || !draft) return { main: [...headline(data), context(`In progress: ${words(job.stage)}`)], more: [] };

  const a = assessment.output;
  const risks = [...a.soft_downsides, ...a.risks];
  const undecided = UNDECIDED.includes(job.stage);
  const [questions, ...changes] = undecided ? formBlocks({ ...data, assessment, draft }) : [];
  return paginate(
    [
      ...headline(data),
      ...(undecided ? [] : [tags([['Updating: the new version will replace this one', 'orange']])]),
      section(`${escape(a.summary.outcome)}\n${escape(a.summary.client)}`),
      overview({ ...data, draft }),
      ...(a.reasons_to_apply.length > 0 ? [section(`*✅ Why it fits*\n${bullets(a.reasons_to_apply)}`)] : []),
      ...(risks.length > 0 ? [section(`*⚠️ Risks*\n${bullets(risks)}`)] : []),
      ...(job.detail ? [] : [section('*🔒 Not opened yet*\nUpwork limits how many job pages can be opened, so this comes from the search result. Look at the job before you send: it may have questions, and the Connects cost is unknown.')]),
      ...(draft.problems.length > 0 ? [section(`*🚧 Fix before sending*\n${bullets(draft.problems)}`)] : []),
      ...(draft.output.notes_for_chris ? [section(`*📌 Note*\n${escape(draft.output.notes_for_chris)}`)] : []),
    ],
    [
      ...(questions ? [questions] : []),
      proposalFold({ ...data, draft }),
      competitionFold(data),
      ...changes,
      matchFold({ ...data, assessment }),
      clientFold(data),
      ...checksFold({ ...data, draft }),
      postingFold(data),
    ],
    undecided
      ? [
          actions(`job:${job.id}`, [
            button('prepare', 'Prepare on Upwork', job.id, 'primary'),
            button('edit_draft', 'Edit letter and answers', job.id),
            button('skip', 'Skip', job.id, 'danger'),
          ]),
        ]
      : [],
  );
}

/** The line Slack shows in a notification. */
export function cardTitle({ job, draft }: CardData): string {
  const verdict = VERDICTS[job.disposition ?? '']?.[0];
  return [verdict, job.score === null ? '' : `match ${Math.round(job.score)}`, job.title, draft ? price(draft) : ''].filter(Boolean).join(' | ');
}

/** The draft as plain text, so it can be copied exactly and earlier versions stay readable. */
export function draftText(draft: DraftRow): string {
  const answers = draft.output.screening_answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`);
  return [`Draft ${draft.version}`, draft.output.cover_letter, ...answers].join('\n\n');
}
