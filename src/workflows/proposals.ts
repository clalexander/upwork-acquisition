import { AdviceSchema } from '../claude/schemas.ts';
import { ClaudeUnavailableError, type ClaudeGateway } from '../claude/gateway.ts';
import { LoggedError } from '../claude/issues.ts';
import { trusted, untrusted } from '../claude/prompt.ts';
import { getValue, log, setValue, type Sql } from '../db.ts';
import type { PolicyLibrary } from '../policy/library.ts';
import type { Purpose } from '../policy/attention.ts';
import { isArmed, placeName } from '../policy/bidding.ts';
import { boostMaximum, lateBoostLimit } from '../policy/money.ts';
import { boostState, clientIsActive, detectEvents, hasOffer, LIVE, nextLook, taskEnded } from '../policy/proposals.ts';
import { isQuiet, type SettingsStore } from '../settings.ts';
import type { ApplicationRow, JobRow, ProposalEventRow, Store } from '../store.ts';
import { capitalized, cut, errorText } from '../text.ts';
import { DAY_MS, HOUR_MS } from '../time.ts';
import type { SubmissionService } from '../submission.ts';
import { UpworkError, type Json, type UpworkGateway } from '../upwork/gateway.ts';
import { parseDetail, parseProposal, type ProposalState } from '../upwork/parse.ts';
import type { Notifier, ProposalNews } from './notifier.ts';

const LISTED_STATUSES = ['Accepted', 'Activated', 'Offered', 'Hired', 'Declined'];
const PAGE = 25;
const DETAIL_FRESH_MS = 6 * HOUR_MS;
/** Upwork asks not to open a refused job again and again, and each refusal also holds up the other job pages. */
const REFUSED_MS = 12 * HOUR_MS;
const ADVICE_BATCH = 8;

/** Follows submitted proposals, spots client activity, and suggests what to do about them. The only change it starts is a boost that Chris approved. */
export class Proposals {
  private readonly sql: Sql;
  private readonly store: Store;
  private readonly upwork: UpworkGateway;
  private readonly claude: ClaudeGateway;
  private readonly policy: PolicyLibrary;
  private readonly settings: SettingsStore;
  private readonly notifier: Notifier;
  private readonly submission: Pick<SubmissionService, 'autoBoost'>;
  private adviseAfter = 0;
  /** Looks wait until then, because they were ahead of the pace of the day (DEC-081). */
  private lookAfter = 0;

  constructor(store: Store, upwork: UpworkGateway, claude: ClaudeGateway, policy: PolicyLibrary, settings: SettingsStore, notifier: Notifier, submission: Pick<SubmissionService, 'autoBoost'>) {
    this.sql = store.sql;
    this.store = store;
    this.upwork = upwork;
    this.claude = claude;
    this.policy = policy;
    this.settings = settings;
    this.notifier = notifier;
    this.submission = submission;
  }

  /** Reads the proposal lists, links them to jobs and records status changes. */
  sync = async (): Promise<void> => {
    const synced = await getValue<boolean>(this.sql, 'proposals_synced');
    for (const status of LISTED_STATUSES) {
      let cursor: Json = {};
      for (let page = 0; page < (synced ? 1 : 10); page++) {
        const response = await this.upwork.call('account', 'list_freelancer_proposals', 'list', { status, limit: PAGE, ...cursor });
        for (const { node } of (response.data?.vendorProposals?.edges ?? []) as Json[]) await this.save(node);
        // Upwork filters each page after cutting it, so pages can be short or empty, and `hasMore` stays true at the end.
        const total = Number(response.data?.vendorProposals?.totalCount ?? Infinity);
        if (!response.hasMore || !response.next_cursor || (page + 1) * PAGE >= total) break;
        cursor = { cursor: response.next_cursor };
      }
    }
    await setValue(this.sql, 'proposals_synced', true);
  };

  private async save(node: Json): Promise<void> {
    const before = await this.store.saveApplication(node);
    const application = (await this.store.application(String(node.id)))!;
    if (before && before !== application.status) {
      await this.store.addEvents(application.proposal_id, [{ type: 'status_changed', detail: `${before} to ${application.status}` }]);
    }
    const job = await this.store.job(application.job_id);
    if (!job) return;
    if (!job.applied) await this.store.patch(job.id, { applied: true });
    // A confirm in progress belongs to the submission service, and a closed job only matters while its proposal is live.
    const busy = job.stage === 'preview_pending' || job.stage === 'preview_ready';
    const moves = job.stage !== 'monitoring' && !busy && (job.stage !== 'closed' || LIVE.includes(application.status));
    if (moves) await this.store.advance(job.id, job.stage, 'monitoring');
    if (moves && job.stage === 'awaiting_user') {
      const result = '✅ I see your proposal on Upwork, so it was sent. I follow it from here.';
      await this.store.patch(job.id, { last_result: result });
      if (job.slack_ts) await this.notifier.note(job.id, result);
    }
    const changed = moves || (before !== null && before !== application.status);
    if (changed && job.slack_ts) await this.notifier.card(job.id);
  }

  /**
   * Looks at one proposal that is due and records what changed. The newest go first, and all of them keep to the pace of
   * the day, so that the reads of client messages and the account never run out (DEC-081).
   */
  watch = async (): Promise<boolean> => {
    if (Date.now() < this.lookAfter) return false;
    const { monitor } = this.settings.current;
    const [application] = await this.sql<ApplicationRow[]>`
      select * from application where status in ${this.sql(LIVE)} and submitted_at > now() - ${`${monitor.max_age_days} days`}::interval
        and (watch_at is null or watch_at <= now())
      order by submitted_at desc limit 1`;
    if (!application) return false;
    const wait = await this.upwork.monitorWait();
    if (wait > 0) {
      this.lookAfter = Date.now() + wait;
      return false;
    }
    const { proposal_id } = application;
    try {
      const response = await this.upwork.call('monitor', 'list_freelancer_proposals', 'get', { id: proposal_id });
      if (response.data?.vendorProposal) await this.store.saveApplication(response.data.vendorProposal);
      const [last] = await this.store.proposalStates(proposal_id);
      let job = await this.store.ensureMonitored(application.job_id, application.job_title);
      const fresh = application.submitted_at !== null && Date.now() - application.submitted_at.getTime() < monitor.fresh_days * DAY_MS;
      const active = clientIsActive(detectEvents(last?.state ?? null, parseProposal(response, job.detail)));
      if (fresh && (active || !job.detail)) job = await this.refreshed(job);
      const state = parseProposal(response, job.detail);
      const events = detectEvents(last?.state ?? null, state);
      await this.store.saveProposalState(proposal_id, state);
      await this.setNextLook(proposal_id, nextLook(application.submitted_at, monitor, await this.freshProposals()));
      // At every look, because the last one may have come while Upwork was busy.
      const boosted = await this.submission.autoBoost(proposal_id);
      if (boosted) log('automatic_boost', { proposal_id });
      if (events.length === 0) return true;
      log('proposal_events', { proposal_id, events });
      const offered = boosted || (clientIsActive(events) && (await this.offerPlannedBoost((await this.store.application(proposal_id))!, job, state, events.map((e) => e.detail))));
      await this.store.addEvents(proposal_id, events, offered);
    } catch (error) {
      if (error instanceof UpworkError && error.type === 'auth') await this.notifier.alert('upwork_auth', error.message, { urgency: 'now' });
      const minutes = error instanceof UpworkError && error.type !== 'rejected' ? Math.max(2, Math.ceil(error.retryAfterMs / 60_000)) : 60;
      log('watch_failed', { proposal_id, error: errorText(error).slice(0, 300) });
      await this.setNextLook(proposal_id, new Date(Date.now() + minutes * 60_000));
    }
    return true;
  };

  /** Tells Chris what came of a boost that the service made by itself. One of the night waits for the morning. */
  tellBoosts = async (): Promise<boolean> => {
    if (isQuiet(this.settings.current)) return false;
    const application = await this.store.untoldBoost();
    if (!application) return false;
    const job = (await this.store.job(application.job_id))!;
    const { max, outcome } = job.auto_boost!;
    const about = await this.reminder(job);
    // First, so that a message that fails is not sent again and again. The card shows the boost in any case.
    await this.store.boostTold(job.id);
    if (outcome?.type === 'boosted') {
      await this.notifier.news({
        application, purpose: 'boosted', about,
        headline: `Boosted with ${outcome.connects} Connects, for ${placeName(outcome.place)} place`,
        reason: `The client was going through the proposals, and you approved up to ${max} Connects when you submitted.`,
      });
    } else if (outcome) {
      const bid = outcome.connects ? `I suggest ${outcome.connects} Connects, for ${placeName(outcome.place)} place. If the bids have moved, use *Work out a bid*.` : 'Upwork did not show me the bids. Enter the ones you see with *Work out a bid*, and I tell you what to bid.';
      await this.notifier.news({
        application, purpose: 'boost', about,
        headline: 'The client is active, and my boost did not go through. Add it on Upwork?',
        reason: `${outcome.reason ?? ''} ${bid} Your maximum is ${max}.`.trim(),
      });
    } else {
      await this.notifier.news({
        application, purpose: 'boost', about,
        headline: 'The client is active, and a boost costs more than I may spend',
        reason: `I did not boost. You approved up to ${max} Connects, and I keep a reserve for new proposals. I try again by myself when you raise the maximum.`,
      });
    }
    if (job.slack_ts) await this.notifier.card(job.id);
    return true;
  };

  private async setNextLook(proposalId: string, at: Date): Promise<void> {
    await this.sql`update application set watch_at = ${at} where proposal_id = ${proposalId}`;
  }

  /** How many proposals share the looks of a day. */
  private async freshProposals(): Promise<number> {
    const { fresh_days } = this.settings.current.monitor;
    const [{ n }] = await this.sql`
      select count(*)::int as n from application where status in ${this.sql(LIVE)} and submitted_at > now() - ${`${fresh_days} days`}::interval`;
    return n;
  }

  /**
   * The job with its page read again. Upwork refuses job pages to everyone who opened too many, also to Chris on the way to
   * a new proposal, so this only happens when the client did something, or when the page was never read.
   */
  private async refreshed(job: JobRow): Promise<JobRow> {
    const known = job.detail_at && Date.now() - job.detail_at.getTime() < DETAIL_FRESH_MS;
    const refused = job.retry_at && job.retry_at.getTime() > Date.now();
    if (known || refused || this.upwork.gate.cooldownLeft('detail') > 0) return job;
    try {
      const response = await this.upwork.call('detail', 'find_jobs', 'get', { id: job.id });
      const detail = parseDetail(response);
      await this.store.observe(job.id, 'detail', 'watch', response);
      await this.store.patch(job.id, { detail, detail_at: new Date(), client_id: detail.client_id, contract_type: detail.contract_type ?? job.contract_type });
      return { ...job, detail };
    } catch (error) {
      // The proposal itself is still worth recording without its job page.
      log('job_refresh_failed', { job_id: job.id, error: errorText(error).slice(0, 300) });
      if (error instanceof UpworkError && error.type === 'throttled') await this.store.patch(job.id, { retry_at: new Date(Date.now() + REFUSED_MS) });
      return job;
    }
  }

  /**
   * For a proposal without an approved boost, such as one that Chris sent on Upwork: the first sign of activity goes
   * straight to Chris without waiting for advice.
   */
  private async offerPlannedBoost(application: ApplicationRow, job: JobRow, state: ProposalState, signs: string[]): Promise<boolean> {
    // At night nobody could act on it. The advice of the morning takes up what happened.
    if (isQuiet(this.settings.current) || job.auto_boost) return false;
    const facts = await this.store.boostCase(application, job);
    const limit = boostMaximum(job, application.strategy?.bidding ?? null, facts.balance, 0, this.settings.current);
    if (limit <= 0) return false;
    const { closed, waiting, too_dear } = boostState(facts, state, limit, this.settings.current.boost.client_active_within_hours);
    if (closed || waiting || too_dear) return false;
    await this.notifier.news({
      application,
      purpose: 'boost',
      headline: 'The client is going through the proposals now',
      about: await this.reminder(job),
      reason: `You planned a boost for this moment. ${capitalized(signs.join(', '))}. ${standing(state)} The limit for this job is ${limit} Connects.`,
    });
    return true;
  }

  /** What the job is, in the words of its assessment, or else the first words of the posting. */
  async reminder(job: JobRow): Promise<string> {
    const assessment = await this.store.assessment(job.id);
    const text = assessment?.output.summary.outcome ?? (job.detail?.description || job.summary.description);
    return cut(text.replace(/\s+/g, ' ').trim(), 200);
  }

  /** Asks Claude what the collected changes mean, and tells Chris what is worth knowing. */
  advise = async (): Promise<boolean> => {
    if (Date.now() < this.adviseAfter || isQuiet(this.settings.current)) return false;
    const events = await this.sql<ProposalEventRow[]>`select * from proposal_event where handled_at is null order by id`;
    if (events.length === 0) return false;
    const ids = [...new Set(events.map((e) => e.proposal_id))].slice(0, ADVICE_BATCH);
    const batch = events.filter((e) => ids.includes(e.proposal_id));
    const requested = batch.some((e) => e.type === 'review_requested');
    const balance = await this.store.connectsBalance();
    const cases = await Promise.all(ids.map((id) => this.caseFor(id, batch.filter((e) => e.proposal_id === id), balance)));
    const content = cases.map((c) => [trusted('proposal', c.facts), untrusted('job', c.job)].join('\n')).join('\n\n');
    try {
      const { value, trace } = await this.claude.ask('advise', null, AdviceSchema, this.policy.advise, content, { urgent: requested });
      const news: ProposalNews[] = [];
      for (const c of cases) {
        const advice = value.proposals.find((p) => p.proposal_id === c.application.proposal_id);
        if (!advice) {
          await this.claude.issues.record('incomplete_output', 'The advice left out a proposal', trace, { proposal_id: c.application.proposal_id });
          continue;
        }
        let purpose: Purpose = advice.action;
        let { reason } = advice;
        const impossible = c.facts.boost_not_possible_because ?? (c.facts.boost_limit_connects > 0 ? null : 'no Connects are set aside for it');
        if (purpose === 'boost' && impossible) {
          await this.claude.issues.record('failed_checks', 'The advice suggests a boost that is not possible', trace, { proposal_id: c.application.proposal_id, facts: c.facts });
          purpose = 'wait';
          reason += ` A boost is not possible: ${impossible}.`;
        }
        const ended = taskEnded(purpose, c.application);
        if (ended) {
          await this.claude.issues.record('failed_checks', 'The advice asks for something that has ended', trace, { proposal_id: c.application.proposal_id, action: purpose, facts: c.facts });
          purpose = 'wait';
          reason += ` ${ended.result}`;
        }
        if (purpose === 'wait' && !advice.worth_telling && !requested) continue;
        news.push({ application: c.application, purpose, headline: advice.headline, about: advice.about, reason });
      }
      if (requested) await this.notifier.review(news);
      else for (const item of news) await this.notifier.news(item);
    } catch (error) {
      if (error instanceof ClaudeUnavailableError) {
        await this.notifier.alert(`claude:${error.type}`, error.message, { urgency: 'info' });
        this.adviseAfter = Date.now() + error.retryMinutes * 60_000;
        return false;
      }
      log('advise_failed', { error: errorText(error) });
      if (!(error instanceof LoggedError)) {
        await this.claude.issues.record('step_failed', errorText(error), { step: 'advise', job_id: null }, { proposal_ids: ids, stack: error instanceof Error ? error.stack : null });
      }
      if (requested) await this.notifier.say('The review of your proposals failed. The details are in the issue log.');
    }
    await this.sql`update proposal_event set handled_at = now() where id in ${this.sql(batch.map((e) => e.id))}`;
    return true;
  };

  private async caseFor(proposalId: string, events: ProposalEventRow[], balance: number | null) {
    const application = (await this.store.application(proposalId))!;
    const job = await this.store.ensureMonitored(application.job_id, application.job_title);
    const states = await this.store.proposalStates(proposalId, 6);
    const state = states[0]?.state ?? null;
    const limit = lateBoostLimit(job, application, balance, this.settings.current);
    const boost = boostState(await this.store.boostCase(application, job), state, limit, this.settings.current.boost.client_active_within_hours);
    const [{ payload }] = await this.sql`select payload from application where proposal_id = ${proposalId}`;
    return {
      application,
      state,
      facts: {
        proposal_id: proposalId,
        status: application.status,
        offer_open: hasOffer(application),
        submitted_at: application.submitted_at,
        terms: payload.terms ?? null,
        cover_letter: payload.proposalCoverLetter ?? null,
        strategy: application.strategy?.name ?? null,
        our_score_for_the_job: job.score,
        changes_since_last_advice: events.map((e) => ({ type: e.type, detail: e.detail, at: e.created_at })),
        latest_looks_newest_first: states.map((s) => ({ at: s.observed_at, ...s.state })),
        boosted: application.boosted,
        boost_not_possible_because: isArmed(job.auto_boost) ? `the service adds the boost by itself, up to ${job.auto_boost.max} Connects, and tells Chris` : state ? (boost.closed ?? boost.waiting ?? boost.too_dear) : 'it was not looked at yet',
        boosting_ends_at: boost.ends_at,
        boost_limit_connects: limit,
        connects_balance: balance,
      },
      job: { title: job.title, description: (job.detail?.description || job.summary.description).slice(0, 2500) },
    };
  }

  /** Puts every live proposal up for advice. Returns how many there are. */
  async requestReview(): Promise<number> {
    const { monitor } = this.settings.current;
    const rows = await this.sql<{ proposal_id: string }[]>`
      select proposal_id from application a where status in ${this.sql(LIVE)} and submitted_at > now() - ${`${monitor.max_age_days} days`}::interval
        and exists (select 1 from proposal_snapshot s where s.proposal_id = a.proposal_id) order by submitted_at desc limit ${ADVICE_BATCH * 2}`;
    for (const { proposal_id } of rows) await this.store.addEvents(proposal_id, [{ type: 'review_requested', detail: 'Chris asked for a review' }]);
    this.adviseAfter = 0;
    return rows.length;
  }
}

export function standing(s: ProposalState): string {
  if (s.proposals_total === null) return s.viewed ? 'Yours was opened.' : 'Yours was not opened yet.';
  return `${s.proposals_opened ?? 0} of ${s.proposals_total} proposals opened, ${s.shortlisted ?? 0} shortlisted, ${s.messaged ?? 0} messaged. ${s.viewed ? 'Yours was opened.' : 'Yours was not opened yet.'}`;
}
