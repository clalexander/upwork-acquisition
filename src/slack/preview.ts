import { topBids, type LiveBoost } from '../policy/bidding.ts';
import type { Settings } from '../settings.ts';
import type { PreviewRow } from '../store.ts';
import { usd } from '../text.ts';
import { actions, button, escapeText, fields, section, slackTime, type Block } from './kit.ts';

/** The bids Upwork showed, as one sentence, or nothing. */
export function bidsLine(boost: LiveBoost | null): string {
  if (!boost?.available) return '';
  return `Top bids: ${topBids(boost).join(', ') || 'none'}${boost.recommended_connects ? `; ${boost.recommended_connects} takes a top slot` : ''}`;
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

/**
 * What an official proposal preview costs, and what to check. What it sends is in its own part of the card. Submit also
 * approves one boost later, for at most `boostMax`, so its button says that (DEC-089).
 */
export function proposalPreview(preview: PreviewRow, settings: Settings, boostMax: number): Block[] {
  const { balance = null, boost = null, notes = [] } = preview.details ?? {};
  const total = preview.connects_base ?? 0;
  return [
    fields([
      ['Connects', `${preview.connects_base === null ? 'Unknown' : `*${cost(total, settings)}*`}${balance === null ? '' : `, balance ${balance}`}`],
      ['Automatic boost', boostMax > 0 ? `At most *${cost(boostMax, settings)}*, once the client opens or answers proposals` : 'None'],
      ['Boost bids now', bidsLine(boost) || 'Not shown'],
      ['Files', 'None. To attach files, go back and submit on upwork.com'],
      ['Valid until', slackTime(preview.expires_at)],
    ]),
    ...(notes.length > 0 ? [section(escapeText(notes.join('\n')))] : []),
    confirmRow(preview, `${preview.connects_base === null ? 'Submit, cost in Connects unknown' : `Submit for ${total} Connects`}${boostMax > 0 ? `, boost later for up to ${boostMax}` : ''}`, 'Go back', boostMax),
  ];
}

const confirmRow = (preview: PreviewRow, yes: string, no: string, boostMax?: number): Block =>
  actions(`preview:${preview.preview_id}`, [
    button('confirm', yes, `${preview.preview_id}|${preview.terms_hash}${boostMax ? `|${boostMax}` : ''}`, 'primary'),
    ...(boostMax === undefined || preview.details?.params.invitation_uid ? [] : [button('change_boost', 'Change boost maximum', preview.job_id)]),
    button('cancel_preview', no, preview.preview_id),
  ]);
