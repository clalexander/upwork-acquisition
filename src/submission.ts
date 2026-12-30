import { createHash } from 'node:crypto';
import type { IssueLog } from './claude/issues.ts';
import { missingParts } from './policy/draft-checks.ts';
import { boostPlan, lateBoostLimit, termProblems, type LiveBoost, type Terms } from './policy/money.ts';
import { boostRefusal, boostState, type BoostCase, type BoostRefusal } from './policy/proposals.ts';
import type { Settings } from './settings.ts';
import type { ApplicationRow, DraftRow, JobRow, Move, PreviewDetails, PreviewRow, PreviewStatus, Stage, SubmitFailure } from './store.ts';
import { errorText } from './text.ts';
import { UpworkError, type Json } from './upwork/gateway.ts';
import { stripTags, type JobDetail, type ProposalState } from './upwork/parse.ts';


/** For a proposal that was submitted so recently that nobody has looked at it yet. */
const NOT_LOOKED_AT: Omit<ProposalState, 'status'> = {
  viewed: null, proposals_total: null, proposals_opened: null, shortlisted: null, messaged: null, invites_sent: null, interviewing: null, offered: null, hired: null, job_open: null, computed_at: null,
};

/** How Upwork answers for a job that was public before and is private now. */
const UNREADABLE = /could not read this job/i;

/** Upwork asks not to repeat a request that failed on its side right away. */
export const RETRY_AFTER_MS = 60 * 60_000;

/** Upwork may not state an expiry, so the Confirm button stops working after this time. */
const PREVIEW_LIFETIME_MS = 20 * 60_000;

export interface SubmissionStore {
  job(id: string): Promise<JobRow | undefined>;
  draft(id: string): Promise<DraftRow | undefined>;
  application(proposalId: string): Promise<ApplicationRow | undefined>;
  hasApplication(jobId: string): Promise<boolean>;
  keepPage(job: JobRow, response: Json): Promise<JobDetail>;
  connectsBalance(): Promise<number | null>;
  boostCase(application: ApplicationRow, job: JobRow): Promise<BoostCase>;
  proposalStates(proposalId: string, limit: number): Promise<{ state: ProposalState }[]>;
  saveBoostRefusal(proposalId: string, refusal: BoostRefusal | null): Promise<void>;
  markBoosted(proposalId: string, connects: number): Promise<void>;
  advance(id: string, from: Stage | Stage[], to: Stage, patch?: Partial<JobRow>, move?: Move): Promise<boolean>;
  isCurrent(job: Pick<JobRow, 'id' | 'stage' | 'turn'>): Promise<boolean>;
  patch(id: string, patch: Partial<JobRow>): Promise<void>;
  savePreview(preview: PreviewRow): Promise<void>;
  preview(id: string): Promise<PreviewRow | undefined>;
  claimPreview(id: string, termsHash: string): Promise<PreviewRow | undefined>;
  finishPreview(id: string, status: PreviewStatus, result: unknown): Promise<void>;
  cancelPreviews(jobId: string): Promise<void>;
  recordAction(userId: string, type: string, jobId: string | null, payload?: Record<string, unknown>): Promise<void>;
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
  issues: Pick<IssueLog, 'record'>;
  now?: () => number;
}

export type PrepareResult =
  | { type: 'ready'; preview: PreviewRow }
  | { type: 'questions'; questions: string[] }
  /** Upwork did not open the job page, so Chris pastes the client's questions (DEC-073). */
  | { type: 'needs_page' }
  | { type: 'unavailable'; reason: string }
  /** Chris asked for something else meanwhile, so the preview does not count. */
  | { type: 'superseded' }
  | { type: 'blocked'; reason: string };

/** The questions in what Chris pasted: one per line, without numbers or bullets. "None" means that the job asks none. */
export function questionsIn(text: string): string[] {
  if (/^\s*(none|no questions?)\W*$/i.test(text)) return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*\u2022]|\(?\d+[.):])\s*/, '').trim())
    .filter((line) => line.length > 0);
}

/** Upwork's code for a job that was closed or made private: no proposal can go to it any more. */
const JOB_GONE = 'JOB_IS_NO_LONGER_AVAILABLE';

export type ConfirmResult =
  | { type: 'submitted'; preview: PreviewRow; proposal: Json | null }
  /** Upwork took the confirmation and then did not submit the proposal. */
  | { type: 'failed'; failure: SubmitFailure }
  /** The client closed the job or made it private between the preview and the confirmation. */
  | { type: 'unavailable'; reason: string; verified: boolean }
  | { type: 'blocked'; reason: string };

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
    const { store } = this.deps;
    if (actorId !== this.deps.userId) return { type: 'blocked', reason: 'Only Chris can do this.' };
    await store.recordAction(actorId, 'prepare_preview', jobId);
    // Read before the draft, so that a change of the draft after this shows in the turn.
    const job = (await store.job(jobId))!;
    const draft = await store.draft(jobId);
    if (!draft) return { type: 'blocked', reason: 'There is no draft for this job yet.' };
    const problems = termProblems(termsOf(draft), this.deps.settings().policy);
    if (problems.length > 0) return { type: 'blocked', reason: problems.join(' ') };
    // A window or an older draft may still have left one.
    const missing = missingParts(draft.output);
    if (missing.length > 0) return { type: 'blocked', reason: `The proposal still has a gap: ${missing.join(', ')}. Fill it in or take it out with "Change something". Nothing was sent.` };
    const failed = job.submit_failure;
    if (failed && this.now() - Date.parse(failed.at) < RETRY_AFTER_MS) {
      const minutes = Math.ceil((Date.parse(failed.at) + RETRY_AFTER_MS - this.now()) / 60_000);
      return { type: 'blocked', reason: `Upwork failed to submit this a short time ago, and trying again at once does not help. You can submit it on Upwork now, or try here again in ${minutes} minutes. Nothing was sent.` };
    }
    const turn = job.turn + 1;
    if (!(await store.advance(jobId, ['awaiting_user', 'preview_ready'], 'preview_pending', { turn }, { turn: job.turn }))) {
      return { type: 'blocked', reason: 'I am working on something else for this job. Wait for that, or stop it on the card first.' };
    }
    await store.cancelPreviews(jobId);
    const result = await this.tryPreview(jobId, draft, turn);
    const ready = result.type === 'ready';
    if (await store.advance(jobId, 'preview_pending', ready ? 'preview_ready' : 'awaiting_user', ready ? { is_private: false } : {}, { turn })) return result;
    if (ready) await store.finishPreview(result.preview.preview_id, 'cancelled', null);
    return { type: 'superseded' };
  }

  /** Keeps the client's questions that Chris pasted, because Upwork did not open the job page (DEC-073). */
  async pastePage(actorId: string, jobId: string, text: string): Promise<number> {
    if (actorId !== this.deps.userId) throw new Error('Only Chris can do this.');
    const questions = questionsIn(text);
    await this.deps.store.patch(jobId, { pasted_page: { questions, at: new Date(this.now()).toISOString() } });
    await this.deps.store.recordAction(actorId, 'paste_page', jobId, { questions: questions.length });
    return questions.length;
  }

  /** The job page, or null while Upwork refuses to open it. */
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

  private async tryPreview(jobId: string, draft: DraftRow, turn: number): Promise<PrepareResult> {
    const { store, upwork } = this.deps;
    try {
      return await upwork.gate.interactive(() => this.createPreview(jobId, draft, turn));
    } catch (error) {
      const invited = Boolean((await store.job(jobId))?.invitation_uid);
      if (invited || !UNREADABLE.test(errorText(error))) return { type: 'blocked', reason: `Upwork refused: ${errorText(error)}` };
      await store.patch(jobId, { is_private: true });
      return { type: 'blocked', reason: 'Upwork cannot read this job any more. The client has probably made it private, so that only invited freelancers can apply. Nothing was sent.' };
    }
  }

  private async createPreview(jobId: string, draft: DraftRow, turn: number): Promise<PrepareResult> {
    const { store, upwork } = this.deps;
    const outdated = async () => !(await store.isCurrent({ id: jobId, stage: 'preview_pending', turn }));
    const job = (await store.job(jobId))!;
    const notes: string[] = [];
    if (job.applied || (await store.hasApplication(jobId))) return { type: 'unavailable', reason: 'You have already applied to this job.' };
    // The client's questions must be known first: from the job page, opened now if it never was, or as Chris pasted them (DEC-073).
    let page = job.detail;
    if (!page && !job.pasted_page) {
      const fresh = await this.openJob(jobId);
      if (!fresh) return { type: 'needs_page' };
      page = await store.keepPage(job, fresh);
      if (page.applied) return { type: 'unavailable', reason: 'You have already applied to this job.' };
      if (!page.open) return { type: 'unavailable', reason: 'The listing is no longer open.' };
      if (page.can_apply === false) return { type: 'unavailable', reason: 'Upwork says you cannot apply to this job.' };
    }
    if (!page) notes.push('Upwork did not open the job page for me, so the client\'s questions are the ones you pasted.');
    const answered = new Set(draft.output.screening_answers.map((a) => normalize(a.question)));
    const unanswered = (questions: string[]) => questions.some((q) => q && !answered.has(normalize(q)));
    const invitations = await upwork.call('interactive', 'list_freelancer_proposals', 'invitations', { job_posting_id: jobId });
    // Upwork refuses an ordinary proposal to a client who invited Chris, and takes the same one as the answer to the invitation (DEC-088).
    const invitation: string | null = invitations.data?.invitations?.[0] ? String(invitations.data.invitations[0].id) : null;
    if (invitation) {
      if (invitation !== job.invitation_uid) await store.patch(jobId, { invitation_uid: invitation });
      if (draft.output.highlight_evidence_ids.length > 0) notes.push('Upwork takes no highlights from your profile with the answer to an invitation, so it goes out without them.');
    }

    const known = page?.screening_questions ?? job.pasted_page?.questions ?? [];
    if (unanswered(known)) return { type: 'questions', questions: known };

    const params = this.proposalParams(jobId, draft, invitation);
    if (await outdated()) return { type: 'superseded' };
    const preview = await upwork.call('interactive', 'manage_proposals', invitation ? 'accept_invitation' : 'create', params);
    if (await outdated()) return { type: 'superseded' };
    if (pick(preview, 'can_apply') === false) return { type: 'unavailable', reason: 'Upwork says you cannot apply to this job. Nothing was sent.' };

    const asked = pick(preview, 'screening_questions');
    const questions: string[] = (Array.isArray(asked) ? asked : []).map((q) => stripTags(typeof q === 'string' ? q : q.question));
    if (unanswered(questions)) return { type: 'questions', questions };

    if (pick(preview, 'qualification_check_unavailable')) notes.push("⚠️ Upwork could not check whether you meet this client's preferred qualifications. The job page on Upwork shows them.");
    const unmet = pick(preview, 'unmet_preferred_qualifications');
    if (unmet) notes.push(`⚠️ The client prefers something that your profile does not show: ${stripTags(typeof unmet === 'string' ? unmet : JSON.stringify(unmet)).slice(0, 500)}`);

    const balance: number | null = pick(preview, 'connects_balance') ?? null;
    // The page of a job that Chris is invited to already says when the answer is free.
    const base: number | null = pick(preview, 'connects_cost') ?? (invitation && page?.connects_cost === 0 ? 0 : null);
    const boost: LiveBoost | null = pick(preview, 'boost') ?? null;
    const { limit } = boostPlan(job, draft.strategy_snapshot.bidding, balance, base ?? 0, this.deps.settings());
    if (limit > 0) notes.push(`It goes out without a boost. When I see the client open or answer proposals, I offer you one, for at most ${limit} Connects.`);

    return this.ready(preview, params, { type: 'proposal', job_id: jobId, proposal_id: null, draft_version: draft.version, connects_base: base }, { balance, boost, notes });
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
    const { balance } = facts;
    const settings = this.deps.settings();
    const limit = lateBoostLimit(job, application, balance, settings);
    // What Upwork said about the price before does not matter here, because this asks for it again.
    const { closed, waiting } = boostState(
      { ...facts, refusal: null }, look?.state ?? { ...NOT_LOOKED_AT, status: application.status }, limit, settings.boost.client_active_within_hours, this.now(),
    );
    if (closed) return { type: 'unavailable', reason: `No boost: ${closed}. Nothing was spent.` };
    if (waiting) return { type: 'blocked', reason: `No boost yet: ${waiting}. Nothing was spent.` };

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
      const refusal = boostRefusal(errorText(error), this.now());
      return refusal ? refused(refusal) : { type: 'blocked', reason: `Upwork refused the boost: ${errorText(error)}` };
    }
  }

  /** What is sent: a new proposal, or the same as the answer to an invitation, for which Upwork has other names and no highlights. */
  private proposalParams(jobId: string, draft: DraftRow, invitation: string | null): Json {
    const d = draft.output;
    const fixed = d.terms.contract_type === 'fixed';
    return {
      ...(invitation ? { invitation_uid: invitation, bid: d.terms.amount } : { job_reference: jobId, charged_amount: d.terms.amount }),
      cover_letter: d.cover_letter,
      ...(d.screening_answers.length > 0 ? { answers: d.screening_answers } : {}),
      ...(fixed ? { estimated_duration: d.terms.duration, payment_mode: d.terms.milestones.length > 0 ? 'by_milestone' : 'by_project' } : {}),
      ...(fixed && d.terms.milestones.length > 0 ? { milestones: d.terms.milestones } : {}),
      ...(invitation ? {} : this.deps.highlights(d.highlight_evidence_ids)),
    };
  }

  async confirm(actorId: string, previewId: string, termsHash: string): Promise<ConfirmResult> {
    const { store, upwork } = this.deps;
    if (actorId !== this.deps.userId) return { type: 'blocked', reason: 'Only Chris can do this.' };
    const preview = await store.claimPreview(previewId, termsHash);
    if (!preview) return { type: 'blocked', reason: await this.whyNotConfirmable(previewId) };
    const boosting = preview.type === 'boost';
    const invited = Boolean(preview.details?.params.invitation_uid);
    const type = boosting ? 'proposal_edit_terms' : invited ? 'proposal_accept_invitation' : 'proposal';
    await store.recordAction(actorId, boosting ? 'confirm_boost' : 'confirm_submit', preview.job_id, { preview_id: previewId, ...(preview.proposal_id ? { proposal_id: preview.proposal_id } : {}) });
    return upwork.gate.interactive(async () => {
      let result: Json | null = null;
      let failure: string | null = null;
      let trace: string | null = null;
      let broken = false;
      try {
        result = await upwork.call('interactive', 'confirm_preview', 'confirm', { type, preview_id: previewId });
        // A new preview or new bids to beat means Upwork did not submit this one.
        if (result.submitted === false || ![undefined, previewId].includes(pick(result, 'preview_id')) || pick(result, 'boost')?.recommended_connects) {
          failure = pick(result, 'message') ?? 'the boost no longer takes a top slot. Start again for the current bids';
        }
      } catch (error) {
        failure = errorText(error);
        trace = error instanceof UpworkError ? (error.body?.trace_id ?? null) : null;
        broken = true;
      }
      const found = boosting ? await this.findBoosted(preview.proposal_id!) : await this.findSubmitted(preview.job_id, invited);
      const proposal = found ?? null;
      if (failure && !proposal && !boosting && failure.includes(JOB_GONE)) {
        // Not a fault to send by hand: the job is gone, so the card closes and says why.
        const reason = 'the client closed the job or made it private before the proposal went out';
        await store.finishPreview(previewId, 'failed', result ?? { error: failure, trace_id: trace });
        await store.advance(preview.job_id, 'preview_ready', 'closed', { closed_reason: reason, disposition: 'closed' });
        return { type: 'unavailable', reason, verified: found !== undefined };
      }
      if (failure && !proposal) {
        const details: SubmitFailure = { at: new Date(this.now()).toISOString(), error: failure, trace_id: trace, verified: found !== undefined };
        await store.finishPreview(previewId, 'failed', result ?? details);
        await this.deps.issues.record('submission_failed', failure, { step: 'submit', job_id: preview.job_id }, { ...details, type: preview.type, preview_id: previewId, params: preview.details?.params ?? null, response: result });
        const failed = broken && !boosting;
        await store.advance(preview.job_id, 'preview_ready', 'awaiting_user', failed ? { submit_failure: details } : {});
        if (failed) return { type: 'failed', failure: details };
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

  /** Reads Upwork back, so "submitted" never rests on the confirm response alone. Undefined when Upwork does not answer. */
  private async findSubmitted(jobId: string, invited: boolean): Promise<Json | null | undefined> {
    try {
      // Upwork lists the answer to an invitation under a status of its own.
      for (const params of invited ? [{ status: 'Activated', limit: 25 }, { limit: 5 }] : [{ limit: 5 }]) {
        const list = await this.deps.upwork.call('interactive', 'list_freelancer_proposals', 'list', params);
        const nodes: Json[] = (list.data?.vendorProposals?.edges ?? []).map((e: Json) => e.node);
        const found = nodes.find((n) => String(n.marketplaceJobPosting?.id) === jobId);
        if (found) return found;
      }
      return null;
    } catch {
      return undefined;
    }
  }

  private async findBoosted(proposalId: string): Promise<Json | null | undefined> {
    try {
      const { data } = await this.deps.upwork.call('interactive', 'list_freelancer_proposals', 'get', { id: proposalId });
      return data?.vendorProposal?.boosted ? data.vendorProposal : null;
    } catch {
      return undefined;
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
