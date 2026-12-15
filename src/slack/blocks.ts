import type { PrepareResult } from '../submission.ts';
import { boostPlan, effectiveRate, grossRevenue, type LiveBoost } from '../policy/money.ts';
import { BOOST_TIMINGS, type BoostTiming, type Strategy } from '../policy/strategy.ts';
import type { Settings } from '../settings.ts';
import type { ApplicationRow, AssessmentRow, DraftRow, JobRow, PreviewRow } from '../store.ts';
import { termsOf } from '../submission.ts';
import type { ProposalNotice } from '../workflows/notifier.ts';
import { DURATIONS } from '../claude/schemas.ts';

export type Block = Record<string, any>;

export interface CardData {
  job: JobRow;
  assessment: AssessmentRow | undefined;
  draft: DraftRow | undefined;
  application: ApplicationRow | undefined;
  balance: number | null;
  strategies: Strategy[];
  settings: Settings;
}

const TIMING_LABELS: Record<BoostTiming, string> = {
  never: 'No boost',
  when_eligible: 'Boost when submitting',
  when_client_active: 'Boost when the client is active',
};

const LABELS: Record<string, string> = {
  apply: ':large_green_circle: Apply',
  optional_apply: ':large_yellow_circle: Optional',
  conditional_apply: ':large_orange_circle: Needs something from you',
  skip: ':white_circle: Skipped',
  already_applied: ':white_check_mark: Already applied',
  closed: ':white_circle: Listing closed',
  expired: ':white_circle: Expired',
};

export const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** Our own formatting stays; anything that could be a mention or a link from a client does not. */
const escapeText = (s: string) => s.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
export const section = (text: string): Block => ({ type: 'section', text: { type: 'mrkdwn', text: cut(text, 2900) } });
const context = (text: string): Block => ({ type: 'context', elements: [{ type: 'mrkdwn', text: cut(text, 2900) }] });
const plain = (text: string, max = 75) => ({ type: 'plain_text', text: cut(text, max) });
const button = (action_id: string, text: string, value: string, style?: 'primary' | 'danger'): Block => ({
  type: 'button', action_id, text: plain(text), value, ...(style ? { style } : {}),
});
const bullets = (items: string[]) => items.map((i) => `• ${escape(i)}`).join('\n');

function age(job: JobRow): string {
  if (!job.published_at) return 'age unknown';
  const minutes = Math.round((Date.now() - job.published_at.getTime()) / 60_000);
  return minutes < 90 ? `${minutes} min old` : `${Math.round(minutes / 60)} h old`;
}

function priceLine(draft: DraftRow): string {
  const { terms } = draft.output;
  const t = termsOf(draft);
  const revenue = grossRevenue(t, terms.hours);
  return terms.contract_type === 'hourly'
    ? `*${usd(terms.amount)}/h*, about ${terms.hours.base} h (${usd(revenue.low)} to ${usd(revenue.high)}, likely ${usd(revenue.base)})`
    : `*${usd(terms.amount)} fixed*, about ${terms.hours.base} h (${usd(Math.round(effectiveRate(t)))}/h effective)${terms.milestones.length > 0 ? `, ${terms.milestones.length} milestones` : ''}`;
}

export function jobCard({ job, assessment, draft, application, balance, strategies, settings }: CardData): Block[] {
  const s = job.summary;
  const budget = [job.detail?.budget_min ?? s.budget_min, job.detail?.budget_max ?? s.budget_max].filter((n) => n !== null);
  const facts = [
    age(job),
    `${s.proposals_count ?? s.proposals_tier?.replaceAll('_', ' ') ?? 'unknown number of'} proposals`,
    budget.length > 0 ? `budget ${[...new Set(budget)].map((n) => usd(n!)).join(' to ')}${job.contract_type === 'hourly' ? '/h' : ' fixed'}` : 'no budget stated',
    s.client.country ?? 'country unknown',
    s.client.total_spent === null ? 'spend unknown' : `${usd(s.client.total_spent)} spent`,
    s.client.rating ? `rated ${s.client.rating.toFixed(1)}` : 'no rating',
  ];
  const blocks: Block[] = [
    section(`${LABELS[job.disposition ?? ''] ?? job.stage}${job.score === null ? '' : `  *${job.score}*`}${job.invitation_uid ? '  :envelope: Invited' : ''}\n*<${job.url}|${escape(job.title)}>*`),
    context(facts.join('  |  ')),
  ];
  if (job.stage === 'closed') {
    blocks.push(context(`Closed: ${escape(job.closed_reason ?? 'no reason recorded')}`));
    blocks.push({ type: 'actions', block_id: `job:${job.id}`, elements: [button('reopen', 'Reopen', job.id), button('details', 'Details', job.id)] });
    return blocks;
  }
  if (job.stage === 'submitted' || job.stage === 'monitoring') {
    const status = application ? `${application.status}${application.client_viewed ? ', opened by the client' : ''}${application.boosted ? ', boosted' : ''}` : 'Submitted';
    blocks.push(section(`:outbox_tray: *${escape(status)}*`));
    const boost = application && !application.boosted ? [button('prepare_boost', 'Prepare a boost', `${application.proposal_id}|`)] : [];
    blocks.push({ type: 'actions', block_id: `job:${job.id}`, elements: [...boost, button('details', 'Details', job.id)] });
    return blocks;
  }
  if (assessment) {
    const { summary, conditions, ai_gaps, soft_downsides } = assessment.output;
    blocks.push(section(`${escape(summary.outcome)}\n${escape(summary.client)}`));
    if (conditions.length + ai_gaps.length > 0) blocks.push(section(`*Needs you*\n${bullets([...conditions, ...ai_gaps])}`));
    if (soft_downsides.length > 0) blocks.push(section(`*Downsides*\n${bullets(soft_downsides)}`));
  }
  if (draft) {
    const base = job.detail?.connects_cost ?? null;
    const { timing, limit } = boostPlan(job, draft.strategy_snapshot.bidding, balance, base ?? settings.boost.average_base_connects, settings);
    const boost = draft.output.boost_connects !== null
      ? `boost ${draft.output.boost_connects} (yours)`
      : limit === 0 ? 'no boost'
      : timing === 'when_client_active' ? `no boost at first; up to ${limit} once the client is active`
      : `boost up to ${limit}, set from live bids when you tap Prepare`;
    const most = (base ?? 0) + (draft.output.boost_connects ?? limit);
    blocks.push(
      section(`*Strategy:* ${escape(draft.strategy_snapshot.name)}${draft.applicable_strategy_ids.includes(draft.strategy_id) ? '' : ' (no specific strategy matched)'}\n${escape(draft.output.fit_rationale)}`),
      section(`*Price:* ${priceLine(draft)}\n*Connects:* ${base ?? 'unknown'} to apply, ${boost}. At most ${usd(most * settings.boost.usd_per_connect)}${balance === null ? '' : `, balance ${balance}`}`),
    );
    if (draft.problems.length > 0) blocks.push(section(`:warning: *Checks*\n${bullets(draft.problems)}`));
    if (draft.output.notes_for_chris) blocks.push(context(`Note: ${escape(draft.output.notes_for_chris)}`));
    blocks.push({
      type: 'actions',
      block_id: `job:${job.id}`,
      elements: [
        button('prepare', 'Prepare on Upwork', job.id, 'primary'),
        button('edit_terms', 'Edit terms', job.id),
        button('edit_draft', 'Edit draft', job.id),
        button('provide_fact', 'Add a fact', job.id),
        button('details', 'Details', job.id),
        button('skip', 'Skip', job.id, 'danger'),
      ],
    });
    const options = strategies.map((x) => ({
      text: plain(draft.applicable_strategy_ids.includes(x.id) ? x.name : `${x.name} (not matched)`),
      value: x.id,
    }));
    const interest = [1, 2, 3, 4, 5].map((n) => ({ text: plain(`Interest ${n}`), value: String(n) }));
    blocks.push({
      type: 'actions',
      block_id: `choose:${job.id}`,
      elements: [
        ...(options.length > 0 ? [{ type: 'static_select', action_id: 'switch_strategy', placeholder: plain('Switch strategy'), options }] : []),
        { type: 'static_select', action_id: 'interest', options: interest, initial_option: interest[job.interest_level - 1] },
        timingSelect(job),
      ],
    });
  }
  return blocks;
}

function timingSelect(job: JobRow): Block {
  const options = [
    { text: plain('Boost: as the strategy says'), value: 'strategy' },
    ...BOOST_TIMINGS.map((t) => ({ text: plain(TIMING_LABELS[t]), value: t })),
  ];
  return { type: 'static_select', action_id: 'boost_timing', options, initial_option: options.find((o) => o.value === job.boost_timing) ?? options[0] };
}

/** News or advice on submitted proposals, each with its own boost button when one makes sense. */
export function proposalBlocks(title: string, notices: ProposalNotice[]): Block[] {
  return [
    section(`*${title}*`),
    ...notices.flatMap(({ application: a, text, boost }) => [
      section(`*<https://www.upwork.com/jobs/~02${a.job_id}|${escape(a.job_title)}>*\n${escapeText(text)}`),
      ...(boost === undefined
        ? []
        : [{ type: 'actions', block_id: `boost:${a.proposal_id}`, elements: [button('prepare_boost', 'Prepare a boost', `${a.proposal_id}|${boost ?? ''}`, 'primary')] }]),
    ]),
  ];
}

export function boostPreviewBlocks(result: Extract<PrepareResult, { type: 'ready' }>, title: string, settings: Settings): Block[] {
  const { preview, balance, boost } = result;
  const cost = usd(preview.connects_boost * settings.boost.usd_per_connect);
  return [
    section(
      [
        `*Boost preview ready for ${escape(title)}. Nothing is spent yet.*`,
        `Bid: *${preview.connects_boost} Connects* (${cost})${balance === null ? '' : `, balance ${balance}`}. ${bidsLine(boost)}`,
        `Upwork does not let this bid change later. Valid until ${slackTime(preview.expires_at)}.`,
      ].join('\n'),
    ),
    confirmButtons(preview, `Boost with ${preview.connects_boost} Connects`),
  ];
}

const bidsLine = (boost: LiveBoost | null) =>
  boost?.available ? `Current top bids: ${((boost as any).current_top_bids ?? []).map((b: any) => (typeof b === 'object' ? (b.connects ?? JSON.stringify(b)) : b)).join(', ') || 'none'}.` : '';

const confirmButtons = (preview: PreviewRow, label: string): Block => ({
  type: 'actions',
  block_id: `preview:${preview.preview_id}`.slice(0, 255),
  elements: [button('confirm', label, `${preview.preview_id}|${preview.terms_hash}`, 'primary'), button('cancel_preview', 'Cancel', preview.job_id)],
});

/** The draft as plain text, so it can be copied exactly. */
export function draftText(draft: DraftRow): string {
  const answers = draft.output.screening_answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`);
  return [`Draft ${draft.version}`, draft.output.cover_letter, ...answers].join('\n\n');
}

export function draftNotes(draft: DraftRow): string {
  const audit = draft.output.claim_audit.map((c) => `${c.level} ${c.claim} (${c.evidence_id})`);
  const parts = [`*Why this approach*\n${escape(draft.output.approach.opening)}\n${escape(draft.output.approach.price_position)}`];
  if (audit.length > 0) parts.push(`*Claims and their evidence*\n${bullets(audit)}`);
  if (draft.output.highlight_evidence_ids.length > 0) parts.push(`*Highlights to attach:* ${draft.output.highlight_evidence_ids.join(', ')}`);
  if (draft.review) {
    const { stands_out, generic_parts, missing } = draft.review;
    parts.push(`*Read as the client (before the last revision)*\n${bullets([...stands_out.map((x) => `Stands out: ${x}`), ...generic_parts.map((x) => `Generic: ${x}`), ...missing.map((x) => `Missing: ${x}`)])}`);
  }
  return parts.join('\n\n');
}

export function previewBlocks(result: Extract<PrepareResult, { type: 'ready' }>, settings: Settings): Block[] {
  const { preview, params, balance, boost, notes } = result;
  const total = (preview.connects_base ?? 0) + preview.connects_boost;
  const highlights = ['portfolio_project_ids', 'work_history_ids', 'certificate_ids'].flatMap((k) => params[k] ?? []).length;
  const lines = [
    '*Upwork preview ready. Nothing has been sent.*',
    `Amount: *${usd(params.charged_amount)}*${params.payment_mode ? ` fixed, ${String(params.payment_mode).replace('_', ' ')}` : '/h'}`,
    `Connects: *${preview.connects_base ?? 'unknown'}* to apply + *${preview.connects_boost}* boost = ${total} (${usd(total * settings.boost.usd_per_connect)})${balance === null ? '' : `, balance ${balance}`}. ${bidsLine(boost)}`,
    `Answers: ${params.answers?.length ?? 0}. Highlights: ${highlights}. No files are attached; to attach files, cancel and submit on upwork.com.`,
    `Valid until ${slackTime(preview.expires_at)}.`,
    ...notes,
  ];
  return [
    section(lines.join('\n')),
    confirmButtons(preview, `Submit and spend ${total} Connects`),
  ];
}

export const slackTime = (d: Date) => `<!date^${Math.floor(d.getTime() / 1000)}^{time}|${d.toISOString()}>`;

const input = (block_id: string, label: string, initial: string, extra: Block = {}, optional = false): Block => ({
  type: 'input',
  block_id,
  optional,
  label: plain(label, 2000),
  element: { type: 'plain_text_input', action_id: 'value', ...(initial ? { initial_value: initial } : {}), ...extra },
});

const select = (block_id: string, label: string, options: readonly string[], initial: string): Block => ({
  type: 'input',
  block_id,
  label: plain(label),
  element: {
    type: 'static_select',
    action_id: 'value',
    options: options.map((value) => ({ text: plain(value.replaceAll('_', ' ')), value })),
    initial_option: { text: plain(initial.replaceAll('_', ' ')), value: initial },
  },
});

function modal(callback_id: string, title: string, metadata: string, blocks: Block[], submit = 'Save'): Block {
  return { type: 'modal', callback_id, private_metadata: metadata, title: plain(title, 24), submit: plain(submit), close: plain('Cancel'), blocks };
}

export function termsModal(draft: DraftRow): Block {
  const { terms, boost_connects } = draft.output;
  const hourly = terms.contract_type === 'hourly';
  return modal('edit_terms', 'Edit terms', draft.job_id, [
    input('amount', hourly ? 'Hourly rate (USD)' : 'Total price (USD)', String(terms.amount)),
    input('hours', 'Realistic total hours', String(terms.hours.base)),
    select('duration', 'Duration', DURATIONS, terms.duration),
    ...(hourly
      ? []
      : [input('milestones', 'Milestones, one per line: amount | description', terms.milestones.map((m) => `${m.amount} | ${m.description}`).join('\n'), { multiline: true }, true)]),
    input('boost', 'Boost Connects (0 for none, empty to use live bids)', boost_connects === null ? '' : String(boost_connects), {}, true),
  ]);
}

export function draftModal(draft: DraftRow): Block {
  return modal('edit_draft', 'Edit draft', draft.job_id, [
    input('letter', 'Cover letter', draft.output.cover_letter.slice(0, 3000), { multiline: true }),
    ...draft.output.screening_answers.map((a, i) => input(`answer_${i}`, a.question, a.answer.slice(0, 3000), { multiline: true })),
  ]);
}

export const factModal = (jobId: string): Block =>
  modal('provide_fact', 'Add a fact', jobId, [input('fact', 'What should the assessment and the draft know?', '', { multiline: true })]);

export const skipModal = (job: JobRow): Block =>
  modal('skip', 'Skip this job', job.id, [
    input('reason', 'Why? (helps tune the strategy)', '', {}, true),
    select('exclude', 'Also never show again', job.client_id ? ['nothing_else', 'this_client', 'a_keyword'] : ['nothing_else', 'a_keyword'], 'nothing_else'),
    input('keyword', 'Keyword', '', {}, true),
  ], 'Skip');

export const settingsModal = (yaml: string): Block =>
  modal('settings', 'Settings', '', [input('yaml', 'Settings (YAML)', yaml, { multiline: true })]);

export function detailsModal({ job, assessment }: CardData): Block {
  const a = assessment?.output;
  const blocks = a
    ? [
        section(`*Problem*\n${escape(a.summary.problem)}\n*Why now*\n${escape(a.summary.why_now)}`),
        section(`*Ratings*\n${Object.entries(a.ratings).map(([k, r]) => `• ${k.replaceAll('_', ' ')} *${r.rating}*: ${escape(r.why)}`).join('\n')}`),
        section(`*Requirements*\n${a.requirements.map((r) => `• ${r.support} (${r.type}): ${escape(r.requirement)}`).join('\n') || 'None listed'}`),
      ]
    : [section('Not assessed yet.')];
  const description = escape(job.detail?.description || job.summary.description);
  return {
    type: 'modal',
    title: plain('Details'),
    close: plain('Close'),
    blocks: [...blocks, section(`*Posting*\n${description}`)],
  };
}

export function strategyBlocks(strategy: Strategy): Block[] {
  const w = strategy.applies_when;
  const list = (v: 'any' | readonly string[]) => (v === 'any' ? 'any' : v.join(', ').replaceAll('_', ' '));
  return [
    section(`*Proposed strategy: ${escape(strategy.name)}*${strategy.default ? ' (default)' : ''}\nApplies to: ${list(w.contract_types)} jobs; categories: ${list(w.categories)}; proposals: ${list(w.proposals_tiers)}\nPricing: ${strategy.pricing.model.replaceAll('_', ' ')}, ${usd(strategy.pricing.min_rate)} to ${usd(strategy.pricing.max_rate)}/h. ${TIMING_LABELS[strategy.bidding.boost]}${strategy.bidding.boost === 'never' ? '' : `, at most ${strategy.bidding.share_of_ceiling * 100}% of the limit`}`),
    section(escape(strategy.body).replace(/^#+ (.*)$/gm, '*$1*')),
    {
      type: 'actions',
      block_id: `strategy:${strategy.id}`,
      elements: [button('accept_strategy', 'Accept', strategy.id, 'primary'), button('reject_strategy', 'Reject', strategy.id, 'danger')],
    },
  ];
}
