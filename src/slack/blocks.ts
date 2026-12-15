import type { LiveBoost } from '../policy/money.ts';
import type { Settings } from '../settings.ts';
import type { DraftRow, JobRow, PreviewRow } from '../store.ts';
import type { PrepareResult } from '../submission.ts';
import type { ProposalNotice } from '../workflows/notifier.ts';
import { proposalTags, proposalUrl } from './job-card.ts';
import { actions, button, escape, escapeText, fields, link, modal, section, select, slackTime, tags, textInput, usd, words, type Block } from './kit.ts';

type Ready = Extract<PrepareResult, { type: 'ready' }>;

/** News or advice on submitted proposals, each with its own boost button when one makes sense. */
export function proposalBlocks(title: string, notices: ProposalNotice[]): Block[] {
  return [
    section(`*${title}*`),
    ...notices.flatMap(({ application: a, state, text, boost }) => [
      section(`*<https://www.upwork.com/jobs/~02${a.job_id}|${escape(a.job_title)}>*\n${escapeText(text)}`),
      tags(proposalTags(a, state)),
      actions(`notice:${a.proposal_id}`, [
        ...(boost === undefined ? [] : [button('prepare_boost', 'Prepare a boost', `${a.proposal_id}|${boost ?? ''}`, 'primary')]),
        link('Open the proposal', proposalUrl(a.proposal_id)),
      ]),
    ]),
  ];
}

/** The bids Upwork showed, as one sentence, or nothing. */
export function bidsLine(boost: LiveBoost | null): string {
  if (!boost?.available) return '';
  const bids = ((boost as any).current_top_bids ?? []).map((b: any) => (typeof b === 'object' ? (b.connects ?? JSON.stringify(b)) : b));
  return `Top bids: ${bids.join(', ') || 'none'}${boost.recommended_connects ? `; ${boost.recommended_connects} takes a top slot` : ''}`;
}

const confirmButtons = (preview: PreviewRow, label: string): Block =>
  actions(`preview:${preview.preview_id}`, [
    button('confirm', label, `${preview.preview_id}|${preview.terms_hash}`, 'primary'),
    button('cancel_preview', 'Cancel', preview.job_id),
  ]);

export function boostPreviewBlocks({ preview, balance, boost }: Ready, title: string, settings: Settings): Block[] {
  return [
    tags([['Boost preview', 'purple'], ['Nothing is spent yet', 'yellow']]),
    section(`*${escape(title)}*`),
    fields([
      ['Bid', `${preview.connects_boost} Connects (${usd(preview.connects_boost * settings.boost.usd_per_connect)})${balance === null ? '' : `, balance ${balance}`}`],
      ['Live bids', bidsLine(boost) || 'Not shown'],
      ['Valid until', slackTime(preview.expires_at)],
      ['Keep in mind', 'Upwork does not let this bid change later'],
    ]),
    confirmButtons(preview, `Boost with ${preview.connects_boost} Connects`),
  ];
}

export function previewBlocks({ preview, params, balance, boost, notes }: Ready, settings: Settings): Block[] {
  const total = (preview.connects_base ?? 0) + preview.connects_boost;
  const highlights = ['portfolio_project_ids', 'work_history_ids', 'certificate_ids'].flatMap((k) => params[k] ?? []).length;
  return [
    tags([['Upwork preview', 'blue'], ['Nothing has been sent', 'yellow']]),
    fields([
      ['Amount', `${usd(params.charged_amount)}${params.payment_mode ? ` fixed, ${words(String(params.payment_mode))}` : '/h'}`],
      ['Connects', `${preview.connects_base ?? 'unknown'} to apply + ${preview.connects_boost} boost = *${total}* (${usd(total * settings.boost.usd_per_connect)})${balance === null ? '' : `, balance ${balance}`}`],
      ['Boost bids', bidsLine(boost) || 'Not shown'],
      ['Answers, highlights', `${params.answers?.length ?? 0}, ${highlights}`],
      ['Files', 'None. To attach files, cancel and submit on upwork.com'],
      ['Valid until', slackTime(preview.expires_at)],
    ]),
    ...(notes.length > 0 ? [section(notes.join('\n'))] : []),
    confirmButtons(preview, `Submit and spend ${total} Connects`),
  ];
}

export function draftModal(draft: DraftRow): Block {
  return modal('edit_draft', 'Edit draft', draft.job_id, [
    textInput('letter', 'Cover letter', draft.output.cover_letter, { multiline: true, optional: false }),
    ...draft.output.screening_answers.map((a, i) => textInput(`answer_${i}`, a.question, a.answer, { multiline: true, optional: false })),
  ]);
}

const EXCLUDE = ['nothing_else', 'this_client', 'a_keyword'];
export const skipModal = (job: JobRow): Block =>
  modal('skip', 'Skip this job', job.id, [
    textInput('reason', 'Why? (helps tune the strategy)'),
    select('exclude', 'Also never show again', EXCLUDE.filter((x) => x !== 'this_client' || job.client_id).map((value) => ({ value, text: words(value) })), 'nothing_else'),
    textInput('keyword', 'Keyword'),
  ], 'Skip');
