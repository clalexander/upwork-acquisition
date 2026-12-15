import { createHash } from 'node:crypto';
import { boostCeiling, recommendedBoost, termProblems, type LiveBoost, type Terms } from './policy/money.ts';
import type { Settings } from './settings.ts';
import type { DraftRow, JobRow, PreviewRow, PreviewStatus, Stage } from './store.ts';

type Json = Record<string, any>;

/** Upwork may not state an expiry, so the Confirm button stops working after this time. */
const PREVIEW_LIFETIME_MS = 20 * 60_000;

export interface SubmissionStore {
  job(id: string): Promise<JobRow | undefined>;
  draft(id: string): Promise<DraftRow | undefined>;
  advance(id: string, from: Stage | Stage[], to: Stage, patch?: Partial<JobRow>): Promise<boolean>;
  savePreview(preview: PreviewRow): Promise<void>;
  preview(id: string): Promise<PreviewRow | undefined>;
  claimPreview(id: string, termsHash: string): Promise<PreviewRow | undefined>;
  finishPreview(id: string, status: PreviewStatus, result: unknown): Promise<void>;
  cancelPreviews(jobId: string): Promise<void>;
  recordAction(userId: string, type: string, jobId: string | null, payload?: unknown): Promise<void>;
}

export interface SubmissionUpwork {
  call(lane: 'interactive', tool: string, action: string, params?: Json): Promise<Json>;
  gate: { interactive<T>(action: () => Promise<T>): Promise<T>; cooldownLeft(lane: 'detail'): number };
}

export interface SubmissionDeps {
  userId: string;
  store: SubmissionStore;
  upwork: SubmissionUpwork;
  settings: () => Settings;
  highlights: (evidenceIds: string[]) => Record<string, string[]>;
  now?: () => number;
}

export type PrepareResult =
  | { type: 'ready'; preview: PreviewRow; params: Json; balance: number | null; boost: LiveBoost | null; notes: string[] }
  | { type: 'questions'; questions: string[] }
  | { type: 'unavailable'; reason: string }
  | { type: 'blocked'; reason: string };

export type ConfirmResult = { type: 'submitted'; proposal: Json | null } | { type: 'blocked'; reason: string };

/**
 * The only code that writes to Upwork. Chris's first tap creates the official preview,
 * the second confirms that exact preview, once (SUB cases).
 */
export class SubmissionService {
  private readonly deps: SubmissionDeps;
  private readonly now: () => number;

  constructor(deps: SubmissionDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  async prepare(actorId: string, jobId: string): Promise<PrepareResult> {
    const { store, upwork } = this.deps;
    if (actorId !== this.deps.userId) return { type: 'blocked', reason: 'Only Chris can do this.' };
    await store.recordAction(actorId, 'prepare_preview', jobId);
    const draft = await store.draft(jobId);
    if (!draft) return { type: 'blocked', reason: 'There is no draft for this job yet.' };
    const problems = termProblems(termsOf(draft), this.deps.settings().policy);
    if (problems.length > 0) return { type: 'blocked', reason: problems.join(' ') };
    if (!(await store.advance(jobId, ['awaiting_user', 'preview_ready'], 'preview_pending'))) {
      return { type: 'blocked', reason: 'This job is being worked on. Try again in a moment.' };
    }
    let next: Stage = 'awaiting_user';
    try {
      await store.cancelPreviews(jobId);
      const result = await upwork.gate.interactive(() => this.createPreview(jobId, draft));
      if (result.type === 'ready') next = 'preview_ready';
      return result;
    } catch (error) {
      return { type: 'blocked', reason: `Upwork refused: ${message(error)}` };
    } finally {
      await store.advance(jobId, 'preview_pending', next);
    }
  }

  private async createPreview(jobId: string, draft: DraftRow): Promise<PrepareResult> {
    const { store, upwork } = this.deps;
    const job = (await store.job(jobId))!;
    const notes: string[] = [];
    if (upwork.gate.cooldownLeft('detail') > 0) {
      notes.push('The eligibility refresh was skipped because Upwork is limiting job views right now.');
    } else {
      const fresh = await upwork.call('interactive', 'find_jobs', 'get', { id: jobId });
      const status = fresh.data?.marketplaceJobPosting?.workFlowState?.status;
      if (fresh.applied) return { type: 'unavailable', reason: 'You have already applied to this job.' };
      if (status && status !== 'ACTIVE') return { type: 'unavailable', reason: `The listing is no longer open (${status}).` };
      if (fresh.can_apply === false) return { type: 'unavailable', reason: 'Upwork says you cannot apply to this job.' };
    }
    const invitations = await upwork.call('interactive', 'list_freelancer_proposals', 'invitations', { job_posting_id: jobId });
    if (invitations.data?.invitations?.length > 0) {
      return { type: 'unavailable', reason: 'You have an invitation for this job, so Upwork only accepts a reply to it. Use the draft there.' };
    }

    const params = this.proposalParams(jobId, draft);
    const chosen = draft.output.boost_connects;
    let applied: Json = chosen ? { ...params, boost_connects: chosen } : params;
    let preview = await upwork.call('interactive', 'manage_proposals', 'create', applied);

    const answered = new Set(draft.output.screening_answers.map((a) => normalize(a.question)));
    const asked = pick(preview, 'screening_questions');
    const questions: string[] = (Array.isArray(asked) ? asked : []).map((q) => (typeof q === 'string' ? q : q.question));
    const open = questions.filter((q) => q && !answered.has(normalize(q)));
    if (open.length > 0) return { type: 'questions', questions };

    const balance: number | null = pick(preview, 'connects_balance') ?? null;
    const base: number | null = pick(preview, 'connects_cost') ?? null;
    const boost: LiveBoost | null = pick(preview, 'boost') ?? null;
    if (chosen === null) {
      const { bidding } = draft.strategy_snapshot;
      const ceiling = boostCeiling(job.score ?? 0, job.interest_level, balance, base ?? 0, this.deps.settings().boost);
      const limit = bidding.boost === 'never' ? 0 : Math.floor(ceiling * bidding.share_of_ceiling);
      const bid = recommendedBoost(limit, boost);
      if (bid > 0) {
        applied = { ...params, boost_connects: bid };
        preview = await upwork.call('interactive', 'manage_proposals', 'create', applied);
      } else if (limit > 0 && boost?.recommended_connects) {
        notes.push(`No boost: a top slot needs ${boost.recommended_connects} Connects and the limit for this job is ${limit}.`);
      }
    }

    const previewId = pick(preview, 'preview_id');
    if (!previewId) {
      return { type: 'blocked', reason: `Upwork needs something else first: ${pick(preview, 'message') ?? JSON.stringify(preview).slice(0, 600)}` };
    }
    const stated = Date.parse(pick(preview, 'expires_at') ?? '');
    const row: PreviewRow = {
      preview_id: String(previewId),
      job_id: jobId,
      draft_version: draft.version,
      terms_hash: hashTerms(applied),
      connects_base: base,
      connects_boost: applied.boost_connects ?? 0,
      status: 'ready',
      expires_at: new Date(Math.min(Number.isNaN(stated) ? Infinity : stated, this.now() + PREVIEW_LIFETIME_MS)),
      response: preview,
    };
    await store.savePreview(row);
    return { type: 'ready', preview: row, params: applied, balance, boost, notes };
  }

  private proposalParams(jobId: string, draft: DraftRow): Json {
    const d = draft.output;
    const fixed = d.terms.contract_type === 'fixed';
    return {
      job_reference: jobId,
      charged_amount: d.terms.amount,
      cover_letter: d.cover_letter,
      ...(d.screening_answers.length > 0 ? { answers: d.screening_answers } : {}),
      ...(fixed ? { estimated_duration: d.terms.duration, payment_mode: d.terms.milestones.length > 0 ? 'by_milestone' : 'by_project' } : {}),
      ...(fixed && d.terms.milestones.length > 0 ? { milestones: d.terms.milestones } : {}),
      ...this.deps.highlights(d.highlight_evidence_ids),
    };
  }

  async confirm(actorId: string, previewId: string, termsHash: string): Promise<ConfirmResult> {
    const { store, upwork } = this.deps;
    if (actorId !== this.deps.userId) return { type: 'blocked', reason: 'Only Chris can do this.' };
    const preview = await store.claimPreview(previewId, termsHash);
    if (!preview) return { type: 'blocked', reason: await this.whyNotConfirmable(previewId) };
    await store.recordAction(actorId, 'confirm_submit', preview.job_id, { preview_id: previewId });
    return upwork.gate.interactive(async () => {
      let result: Json | null = null;
      let failure: string | null = null;
      try {
        result = await upwork.call('interactive', 'confirm_preview', 'confirm', { type: 'proposal', preview_id: previewId });
        // A new preview or new bids to beat means Upwork did not submit this one.
        if (result.submitted === false || pick(result, 'preview_id') || pick(result, 'boost')?.recommended_connects) {
          failure = pick(result, 'message') ?? 'the boost no longer takes a top slot. Tap Prepare again for current bids';
        }
      } catch (error) {
        failure = message(error);
      }
      const proposal = await this.findSubmitted(preview.job_id);
      if (failure && !proposal) {
        await store.finishPreview(previewId, 'failed', result ?? { error: failure });
        await store.advance(preview.job_id, 'preview_ready', 'awaiting_user');
        return { type: 'blocked', reason: `Not submitted: ${failure}` };
      }
      await store.finishPreview(previewId, 'confirmed', result ?? { verified: true });
      await store.advance(preview.job_id, 'preview_ready', 'submitted');
      return { type: 'submitted', proposal };
    });
  }

  async cancel(actorId: string, jobId: string): Promise<void> {
    if (actorId !== this.deps.userId) return;
    await this.deps.store.recordAction(actorId, 'cancel_preview', jobId);
    await this.deps.store.cancelPreviews(jobId);
    await this.deps.store.advance(jobId, 'preview_ready', 'awaiting_user');
  }

  /** Reads Upwork back, so "submitted" never rests on the confirm response alone. */
  private async findSubmitted(jobId: string): Promise<Json | null> {
    try {
      const list = await this.deps.upwork.call('interactive', 'list_freelancer_proposals', 'list', { limit: 5 });
      const nodes: Json[] = (list.data?.vendorProposals?.edges ?? []).map((e: Json) => e.node);
      return nodes.find((n) => String(n.marketplaceJobPosting?.id) === jobId) ?? null;
    } catch {
      return null;
    }
  }

  private async whyNotConfirmable(previewId: string): Promise<string> {
    const preview = await this.deps.store.preview(previewId);
    if (!preview) return 'This preview is unknown.';
    if (preview.status === 'confirmed' || preview.status === 'confirming') return 'This proposal was already confirmed.';
    if (preview.status === 'ready' && preview.expires_at.getTime() <= this.now()) return 'This preview has expired. Tap Prepare again.';
    if (preview.status === 'ready') return 'The terms do not match the preview you were shown. Tap Prepare again.';
    return 'This preview is no longer valid because something changed. Tap Prepare again.';
  }
}

export function termsOf(draft: Pick<DraftRow, 'output'>): Terms {
  const { contract_type, amount, hours, milestones } = draft.output.terms;
  return { contract_type, amount, expected_hours: hours.base, milestones };
}

export function hashTerms(params: Json): string {
  return createHash('sha256').update(JSON.stringify(params)).digest('hex').slice(0, 32);
}

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Finds a key at any depth, because preview responses are nested differently per action. */
export function pick(value: unknown, key: string): any {
  if (value === null || typeof value !== 'object') return undefined;
  if (key in value && (value as Json)[key] !== null) return (value as Json)[key];
  for (const child of Object.values(value)) {
    const found = pick(child, key);
    if (found !== undefined) return found;
  }
  return undefined;
}
