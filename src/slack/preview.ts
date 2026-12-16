import type { LiveBoost } from '../policy/money.ts';
import type { Settings } from '../settings.ts';
import type { PreviewRow } from '../store.ts';
import { actions, button, escapeText, fields, section, slackTime, usd, words, type Block } from './kit.ts';

/** The bids Upwork showed, as one sentence, or nothing. */
export function bidsLine(boost: LiveBoost | null): string {
  if (!boost?.available) return '';
  const bids = ((boost as any).current_top_bids ?? []).map((b: any) => (typeof b === 'object' ? (b.connects ?? JSON.stringify(b)) : b));
  return `Top bids: ${bids.join(', ') || 'none'}${boost.recommended_connects ? `; ${boost.recommended_connects} takes a top slot` : ''}`;
}

const cost = (connects: number, settings: Settings) => `${connects} Connects (${usd(connects * settings.boost.usd_per_connect)})`;

/** The facts of an official boost preview. */
export function boostPreview(preview: PreviewRow, settings: Settings): Block[] {
  const d = preview.details;
  return [
    fields([
      ['Your bid', `${cost(preview.connects_boost, settings)}${d?.balance == null ? '' : `, balance ${d.balance}`}`],
      ['Bids now', bidsLine(d?.boost ?? null) || 'Not shown'],
      ['Valid until', slackTime(preview.expires_at)],
      ['Keep in mind', 'You cannot change this bid later. In the top four at the end of the auction it is charged, even if the client does nothing more'],
    ]),
    confirmRow(preview, `Boost with ${preview.connects_boost} Connects`, "Don't boost"),
  ];
}

/** The facts of an official proposal preview: what Upwork would send, and what it costs. */
export function proposalPreview(preview: PreviewRow, settings: Settings): Block[] {
  const { params = {}, balance = null, boost = null, notes = [] } = preview.details ?? {};
  const total = preview.connects_base ?? 0;
  const highlights = ['portfolio_project_ids', 'work_history_ids', 'certificate_ids'].flatMap((k) => params[k] ?? []).length;
  return [
    fields([
      ['Amount', `${usd(params.charged_amount ?? 0)}${params.payment_mode ? ` fixed, ${words(String(params.payment_mode))}` : '/h'}`],
      ['Connects', `${preview.connects_base === null ? 'Unknown' : `*${cost(total, settings)}*`}, without a boost${balance === null ? '' : `, balance ${balance}`}`],
      ['Boost bids now', bidsLine(boost) || 'Not shown'],
      ['Answers, highlights', `${params.answers?.length ?? 0}, ${highlights}`],
      ['Files', 'None. To attach files, go back and submit on upwork.com'],
      ['Valid until', slackTime(preview.expires_at)],
    ]),
    ...(notes.length > 0 ? [section(escapeText(notes.join('\n')))] : []),
    confirmRow(preview, `Submit and spend ${total} Connects`, 'Go back'),
  ];
}

const confirmRow = (preview: PreviewRow, yes: string, no: string): Block =>
  actions(`preview:${preview.preview_id}`, [
    button('confirm', yes, `${preview.preview_id}|${preview.terms_hash}`, 'primary'),
    button('cancel_preview', no, preview.preview_id),
  ]);
