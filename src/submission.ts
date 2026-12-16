import { createHash } from 'node:crypto';
import { boostPlan, lateBoostLimit, recommendedBoost, termProblems, type LiveBoost, type Terms } from './policy/money.ts';
import { boostClosed, boostRefusal, type BoostCase, type BoostRefusal } from './policy/proposals.ts';
import type { Settings } from './settings.ts';
import type { ApplicationRow, DraftRow, JobRow, PreviewDetails, PreviewRow, PreviewStatus, Stage } from './store.ts';
import { UpworkError } from './upwork/gateway.ts';
import { stripTags, type ProposalState } from './upwork/parse.ts';

type Json = Record<string, any>;

/** For a proposal that was submitted so recently that nobody has looked at it yet. */
const NOT_LOOKED_AT: Omit<ProposalState, 'status'> = {
  viewed: null, proposals_total: null, proposals_opened: null, shortlisted: null, messaged: null, invites_sent: null, interviewing: null, offered: null, hired: null, job_open: null, computed_at: null,
};

/** Upwork may not state an expiry, so the Confirm button stops working after this time. */
const PREVIEW_LIFETIME_MS = 20 * 60_000;

export interface SubmissionStore {
  job(id: string): Promise<JobRow | undefined>;
  draft(id: string): Promise<DraftRow | undefined>;
  application(proposalId: string): Promise<ApplicationRow | undefined>;
  connectsBalance(): Promise<number | null>;
  boostCase(application: ApplicationRow, job: JobRow): Promise<BoostCase>;
  proposalStates(proposalId: string, limit: number): Promise<{ state: ProposalState }[]>;
  saveBoostRefusal(proposalId: string, refusal: BoostRefusal | null): Promise<void>;
  markBoosted(proposalId: string, connects: number): Promise<void>;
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
  | { type: 'ready'; preview: PreviewRow }
  | { type: 'questions'; questions: string[] }
  | { type: 'unavailable'; reason: string }
  | { type: 'blocked'; reason: string };

export type ConfirmResult = { type: 'submitted'; preview: PreviewRow; proposal: Json | null } | { type: 'blocked'; reason: string };

/**
 * The only code that writes to Upwork: new proposals, and boosts for submitted ones. Chris's first tap
 * creates the official preview, the second confirms that exact preview, once (SUB cases).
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

  /** The job page, or null while Upwork refuses to open more of them. */
  private async openJob(jobId: string): Promise<Json | null> {
    const { upwork } = this.deps;
    if (upwork.gate.cooldownLeft('detail') > 0) return null;
    try {
      return await upwork.call('interactive', 'find_jobs', 'get', { id: jobId });
    } catch (error) {
      if (error instanceof UpworkError && error.type === 'throttled') return null;
      throw error;
    }
  }

  private async createPreview(jobId: string, draft: DraftRow): Promise<PrepareResult> {
    const { store, upwork } = this.deps;
    const job = (await store.job(jobId))!;
    const notes: string[] = [];
    const fresh = await this.openJob(jobId);
    if (!fresh) {
      notes.push('The eligibility refresh was skipped because Upwork is limiting job views right now.');
    } else {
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
    let preview: Json;
    try {
      preview = await upwork.call('interactive', 'manage_proposals', 'create', applied);
    } catch (error) {
      // A boost that Upwork does not take must not hold up the proposal.
      const refusal = chosen ? boostRefusal(message(error), this.now()) : null;
      if (!refusal) throw error;
      notes.push(refusal.needed ? `No boost: your ${chosen} Connects take no top slot, which needs at least ${refusal.needed} now.` : 'No boost: Upwork does not offer one for this job.');
      applied = params;
      preview = await upwork.call('interactive', 'manage_proposals', 'create', applied);
    }

    const answered = new Set(draft.output.screening_answers.map((a) => normalize(a.question)));
    const asked = pick(preview, 'screening_questions');
    const questions: string[] = (Array.isArray(asked) ? asked : []).map((q) => stripTags(typeof q === 'string' ? q : q.question));
    const open = questions.filter((q) => q && !answered.has(normalize(q)));
    if (open.length > 0) return { type: 'questions', questions };

    const balance: number | null = pick(preview, 'connects_balance') ?? null;
    const base: number | null = pick(preview, 'connects_cost') ?? null;
    const boost: LiveBoost | null = pick(preview, 'boost') ?? null;
    if (chosen === null) {
      const { timing, limit } = boostPlan(job, draft.strategy_snapshot.bidding, balance, base ?? 0, this.deps.settings());
      const bid = timing === 'when_eligible' ? recommendedBoost(limit, boost) : 0;
      if (timing === 'when_client_active') {
        notes.push(`No boost now. You get a message to add one (at most ${limit} Connects) as soon as the client starts working through the proposals.`);
      } else if (bid > 0) {
        applied = { ...params, boost_connects: bid };
        preview = await upwork.call('interactive', 'manage_proposals', 'create', applied);
      } else if (limit > 0 && boost?.recommended_connects) {
        notes.push(`No boost: a top slot needs ${boost.recommended_connects} Connects and the limit for this job is ${limit}.`);
      }
    }

    return this.ready(preview, applied, { type: 'proposal', job_id: jobId, proposal_id: null, draft_version: draft.version, connects_base: base }, { balance, boost, notes });
  }

  /** Stores the official preview, so that only this one can be confirmed. */
  private async ready(
    response: Json,
    params: Json,
    about: Pick<PreviewRow, 'type' | 'job_id' | 'proposal_id' | 'draft_version' | 'connects_base'>,
    facts: Omit<PreviewDetails, 'params'>,
  ): Promise<PrepareResult> {
    const previewId = pick(response, 'preview_id');
    if (!previewId) {
      return { type: 'blocked', reason: `Upwork needs something else first: ${pick(response, 'message') ?? JSON.stringify(response).slice(0, 600)}` };
    }
    const stated = Date.parse(pick(response, 'expires_at') ?? '');
    const preview: PreviewRow = {
      ...about,
      preview_id: String(previewId),
      terms_hash: hashTerms(params),
      connects_boost: params.boost_connects ?? 0,
      status: 'ready',
      expires_at: new Date(Math.min(Number.isNaN(stated) ? Infinity : stated, this.now() + PREVIEW_LIFETIME_MS)),
      response,
      details: { params, ...facts },
    };
    await this.deps.store.savePreview(preview);
    return { type: 'ready', preview };
  }

  /**
   * The first tap for adding a boost to a proposal that was submitted without one. Without an amount from Chris,
   * the first request offers the whole limit and shows the live bids; the second lowers it to what a top slot needs.
   */
  async prepareBoost(actorId: string, proposalId: string, connects: number | null = null): Promise<PrepareResult> {
    const { store, upwork } = this.deps;
    if (actorId !== this.deps.userId) return { type: 'blocked', reason: 'Only Chris can do this.' };
    const application = await store.application(proposalId);
    const job = application && (await store.job(application.job_id));
    if (!job) return { type: 'blocked', reason: 'This proposal has not been read from Upwork yet. Try again in a minute.' };
    await store.recordAction(actorId, 'prepare_boost', job.id, { proposal_id: proposalId, connects });
    const facts = await store.boostCase(application, job);
    const [look] = await store.proposalStates(proposalId, 1);
    // What Upwork said about the price before does not matter here, because this asks for it again.
    const closed = boostClosed({ ...facts, refusal: null }, look?.state ?? { ...NOT_LOOKED_AT, status: application.status }, this.now());
    if (closed) return { type: 'unavailable', reason: `Too late for a boost: ${closed}. Nothing was spent.` };

    const { balance } = facts;
    const limit = lateBoostLimit(job, application, balance, this.deps.settings());
    const most = connects ?? limit;
    const refused = async (refusal: BoostRefusal): Promise<PrepareResult> => {
      await store.saveBoostRefusal(proposalId, refusal);
      const { needed, affordable } = refusal;
      if (!needed) return { type: 'unavailable', reason: 'Upwork does not offer a boost for this job. Nothing was spent.' };
      const why = affordable !== null && needed > affordable ? `you have ${affordable}` : connects === null ? `the limit for this job is ${most}` : `you named ${most}`;
      return { type: 'blocked', reason: `A top slot needs at least ${needed} Connects right now, and ${why}. Nothing was spent.` };
    };
    const edit = (boost_connects: number) => upwork.call('interactive', 'manage_proposals', 'edit', { proposal_id: proposalId, boost_connects });
    try {
      return await upwork.gate.interactive(async () => {
        await store.cancelPreviews(job.id);
        // Without a limit to offer, the smallest bid still shows what a slot costs, and Chris can then choose to pay that.
        let bid = Math.max(1, most);
        let preview = await edit(bid);
        const boost: LiveBoost | null = pick(preview, 'boost') ?? null;
        const needed = boost?.recommended_connects;
        if (needed && needed > most) {
          return refused({ at: new Date(this.now()).toISOString(), needed, affordable: boost.max_boost_connects ?? balance, message: pick(preview, 'message') ?? '' });
        }
        if (bid > most) return { type: 'blocked', reason: 'No Connects are set aside for a boost of this job, because of its score or the reserve for new proposals. Write me an amount to use it anyway.' };
        if (connects === null && needed && needed < bid) preview = await edit((bid = needed));
        await store.saveBoostRefusal(proposalId, null);
        const about = { type: 'boost', job_id: job.id, proposal_id: proposalId, draft_version: null, connects_base: 0 } as const;
        return this.ready(preview, { proposal_id: proposalId, boost_connects: bid }, about, { balance, boost, notes: [] });
      });
    } catch (error) {
      const refusal = boostRefusal(message(error), this.now());
      return refusal ? refused(refusal) : { type: 'blocked', reason: `Upwork refused the boost: ${message(error)}` };
    }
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
    const boosting = preview.type === 'boost';
    await store.recordAction(actorId, boosting ? 'confirm_boost' : 'confirm_submit', preview.job_id, { preview_id: previewId });
    return upwork.gate.interactive(async () => {
      let result: Json | null = null;
      let failure: string | null = null;
      try {
        result = await upwork.call('interactive', 'confirm_preview', 'confirm', { type: boosting ? 'proposal_edit_terms' : 'proposal', preview_id: previewId });
        // A new preview or new bids to beat means Upwork did not submit this one.
        if (result.submitted === false || pick(result, 'preview_id') || pick(result, 'boost')?.recommended_connects) {
          failure = pick(result, 'message') ?? 'the boost no longer takes a top slot. Start again for the current bids';
        }
      } catch (error) {
        failure = message(error);
      }
      const proposal = boosting ? await this.findBoosted(preview.proposal_id!) : await this.findSubmitted(preview.job_id);
      if (failure && !proposal) {
        await store.finishPreview(previewId, 'failed', result ?? { error: failure });
        await store.advance(preview.job_id, 'preview_ready', 'awaiting_user');
        return { type: 'blocked', reason: `${boosting ? 'The boost was not added' : 'Not submitted'}: ${failure}` };
      }
      await store.finishPreview(previewId, 'confirmed', result ?? { verified: true });
      if (boosting) await store.markBoosted(preview.proposal_id!, preview.connects_boost);
      await store.advance(preview.job_id, 'preview_ready', 'submitted');
      return { type: 'submitted', preview, proposal };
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

  private async findBoosted(proposalId: string): Promise<Json | null> {
    try {
      const { data } = await this.deps.upwork.call('interactive', 'list_freelancer_proposals', 'get', { id: proposalId });
      return data?.vendorProposal?.boosted ? data.vendorProposal : null;
    } catch {
      return null;
    }
  }

  private async whyNotConfirmable(previewId: string): Promise<string> {
    const preview = await this.deps.store.preview(previewId);
    if (!preview) return 'This preview is unknown.';
    if (preview.status === 'confirmed' || preview.status === 'confirming') return 'This was already confirmed.';
    if (preview.status === 'ready' && preview.expires_at.getTime() <= this.now()) return 'You missed the window: this preview has run out. Nothing was sent or spent. Start again for a new one.';
    if (preview.status === 'ready') return 'The terms do not match the preview you were shown. Start again for a new one.';
    return 'This preview does not count any more, because it ran out or something changed. Nothing was sent or spent. Start again for a new one.';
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
