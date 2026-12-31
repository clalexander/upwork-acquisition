import { createHash } from 'node:crypto';
import type { StepName } from './claude/gateway.ts';
import type { Assessment, Draft, Review } from './claude/schemas.ts';
import { getValue, setValue, type Sql } from './db.ts';
import { ClientMessages } from './client-messages.ts';
import { MessageLog, newsKey } from './messages.ts';
import { isRequested, jobStep, REQUESTED_PRIORITY, type NewsPlace, type Purpose } from './policy/attention.ts';
import { activeSince, boostState, type BoostCase, type BoostRefusal, type BoostState, type ProposalEvent, type ProposalEventType } from './policy/proposals.ts';
import type { Strategy } from './policy/strategy.ts';
import type { AutoBoost, LiveBoost } from './policy/bidding.ts';
import { lateBoostLimit } from './policy/money.ts';
import type { Disposition, ScoredVerdict } from './policy/score.ts';
import type { Settings } from './settings.ts';
import type { Json } from './upwork/gateway.ts';
import { createdAt, parseDetail, parseRow, proposalStatus, stripTags, TIER_FLOORS, tierOf, type JobDetail, type JobSummary, type ProposalState } from './upwork/parse.ts';

export type Stage =
  | 'new' | 'triage_queued' | 'detail_queued' | 'assess_queued' | 'draft_queued' | 'notify_queued' | 'awaiting_user'
  | 'revise_queued' | 'preview_pending' | 'preview_ready' | 'submitted' | 'monitoring' | 'closed';

/** Stages in which a job waits on its way to a card, after the code-only rules. */
export const QUEUED_STAGES = ['triage_queued', 'detail_queued', 'assess_queued', 'draft_queued', 'notify_queued'] as const satisfies Stage[];

/** Stages in which a step of the analysis works on a job, or is about to. */
export const WORK_STAGES = ['detail_queued', 'assess_queued', 'draft_queued', 'revise_queued'] as const satisfies Stage[];

/** A job that would be news to Chris: nobody asked for it, no client invited them, and no card shows it yet. */
export const isNewSuggestion = (job: Pick<JobRow, 'priority' | 'notified_at'>): boolean => !isRequested(job) && !job.notified_at;
/** `isNewSuggestion` in SQL. */
export const newSuggestion = (sql: Sql) => sql`(priority < ${REQUESTED_PRIORITY} and notified_at is null)`;

/** Sources whose rows hold the whole description; the feed only gives the first lines. */
const FULL_TEXT_SOURCE = /^(search|market):/;

/** Whether the posting can be judged without opening it at Upwork. */
export const hasFullText = (job: Pick<JobRow, 'detail' | 'sources'>): boolean => job.detail !== null || job.sources.some((s) => FULL_TEXT_SOURCE.test(s));

export interface JobRow {
  id: string;
  url: string;
  title: string;
  published_at: Date | null;
  first_seen_at: Date;
  /** When a search or the feed last showed it, with its number of proposals. */
  last_seen_at: Date;
  contract_type: 'hourly' | 'fixed' | null;
  client_id: string | null;
  applied: boolean | null;
  summary: JobSummary;
  /** Where it was seen, such as `feed` or `market:software`. */
  sources: string[];
  detail: JobDetail | null;
  detail_at: Date | null;
  stage: Stage;
  disposition: Disposition | null;
  score: number | null;
  closed_reason: string | null;
  priority: number;
  interest_level: number;
  invitation_uid: string | null;
  /** What the client wrote to Chris with the invitation. */
  invitation_letter: string | null;
  /** Upwork could not read it when Chris wanted to apply, so probably only invited freelancers can. */
  is_private: boolean;
  /** What Chris told about the job. It only grows, with `told` in `advance`. */
  facts: string[];
  /** Goes up with everything new that Chris says about the job, so that a step can tell whether its work still counts. */
  turn: number;
  fixed_strategy_id: string | null;
  /** The most Connects for a boost, as Chris set it. Null goes by the score and the strategy. */
  boost_max: number | null;
  /** What Chris approved by submitting. Null when they submitted elsewhere, or without a boost. */
  auto_boost: AutoBoost | null;
  attempts: number;
  retry_at: Date | null;
  /** Why it waits until `retry_at`. */
  last_error: string | null;
  slack_channel: string | null;
  slack_ts: string | null;
  notified_at: Date | null;
  updated_at: Date;
  /** What came of Chris's last action, for the card. */
  last_result: string | null;
  /** Chris has seen the questions of the assessment. */
  answered: boolean;
  /** Chris asked for a proposal. Without that, a suggestion comes without a letter. */
  wants_letter: boolean;
  /** Upwork's last failure to submit a proposal that Chris had confirmed. */
  submit_failure: SubmitFailure | null;
  /** The client's questions as Chris pasted them, because Upwork would not open the job page (DEC-073). */
  pasted_page: PastedPage | null;
  /** When Upwork's text of the job gave way to the service's own summary (DEC-074). */
  forgotten_at: Date | null;
}

/** What goes along when a job moves on. */
export interface Move {
  /** Only while this is still the turn of the job. */
  turn?: number;
  /** New facts from Chris. */
  told?: string[];
  /** A new message in the conversation about its draft. */
  said?: { author: 'chris' | 'claude'; text: string } | null;
}

export interface PastedPage {
  /** Empty when Chris said that the job asks none. */
  questions: string[];
  at: string;
}

export interface SubmitFailure {
  at: string;
  error: string;
  /** Upwork Support finds the request by this. */
  trace_id: string | null;
  /** Upwork's own list was read afterwards, and the proposal is not on it. */
  verified: boolean;
}

/** What the service suggested at the moment Chris did something, kept with that action for later analysis. */
export type Advice =
  | {
      type: 'job';
      step: string | null;
      stage: Stage;
      disposition: Disposition;
      score: number;
      reason: string | null;
      closed_reason: string | null;
      assessment_version: number;
      draft_version: number | null;
      strategy_id: string | null;
      contract_type: string | null;
      amount: number | null;
      invited: boolean;
    }
  | { type: 'proposal'; proposal_id: string; purpose: Purpose; headline: string; status: string };

/** The cheap first pass, or the full assessment that only promising jobs get. */
export type AssessmentStep = Extract<StepName, 'quick_assess' | 'assess'>;

export interface AssessmentRow {
  version: number;
  output: Assessment;
  score: number;
  disposition: Disposition;
  reason: string | null;
  step: AssessmentStep;
  created_at: Date;
}

export type StrategySnapshot = Omit<Strategy, 'body'>;

export interface DraftRow {
  job_id: string;
  version: number;
  /** The assessment it was written from. */
  assessment_version: number;
  author: 'claude' | 'chris';
  strategy_id: string;
  strategy_snapshot: StrategySnapshot;
  strategy_chosen_by: 'claude' | 'chris';
  applicable_strategy_ids: string[];
  output: Draft;
  problems: string[];
  review: Review | null;
}

export type PreviewStatus = 'ready' | 'confirming' | 'confirmed' | 'cancelled' | 'expired' | 'failed';

export interface PreviewRow {
  preview_id: string;
  /** A new proposal, or a boost for one that is already submitted. */
  type: 'proposal' | 'boost';
  job_id: string;
  proposal_id: string | null;
  draft_version: number | null;
  terms_hash: string;
  connects_base: number | null;
  connects_boost: number;
  status: PreviewStatus;
  expires_at: Date;
  response: Record<string, unknown>;
  /** What Chris was shown next to it. */
  details: PreviewDetails | null;
}

export interface PreviewDetails {
  params: Record<string, any>;
  balance: number | null;
  boost: LiveBoost | null;
  notes: string[];
}

export interface ApplicationRow {
  proposal_id: string;
  job_id: string;
  job_title: string;
  status: string;
  submitted_at: Date | null;
  client_viewed: boolean | null;
  boosted: boolean;
  connects_bid: number | null;
  strategy: StrategySnapshot | null;
  boost_refusal: BoostRefusal | null;
  /** The proposal as Upwork returns it. */
  payload: Record<string, any>;
}

export interface ProposalEventRow extends ProposalEvent {
  id: number;
  proposal_id: string;
  type: ProposalEventType;
  created_at: Date;
}

/** More than one look every hour until the auction ends. */
const AUCTION_LOOKS = 200;
const json = (sql: Sql, value: unknown) => sql.json(value as never);
/** Columns of a job that hold JSON. `facts` is left out, because it is never replaced. */
const JOB_JSON: readonly (keyof JobRow)[] = ['summary', 'detail', 'submit_failure', 'pasted_page', 'auto_boost'];

/** Which assessment and draft a card shows, and whether it says that the client invited Chris. */
export interface CardVersions {
  assessment: number;
  draft: number;
  invited?: boolean;
}

export class Store {
  readonly sql: Sql;
  readonly messages: MessageLog;
  readonly clientMessages: ClientMessages;

  constructor(sql: Sql) {
    this.sql = sql;
    this.messages = new MessageLog(sql);
    this.clientMessages = new ClientMessages(sql);
  }

  /** Saves one discovered job; returns true when it had not been seen before. */
  async upsertJob(row: JobSummary, source: string, raw: unknown): Promise<boolean> {
    const known = await this.job(row.id);
    const summary = known ? mergeSummary(known.summary, row) : row;
    const [saved] = await this.sql`
      insert into job (id, url, title, published_at, contract_type, applied, summary, sources)
      values (${row.id}, ${row.url}, ${row.title}, ${row.published_at}, ${row.contract_type}, ${row.applied}, ${json(this.sql, summary)}, ${[source]})
      on conflict (id) do update set
        last_seen_at = now(),
        summary = excluded.summary,
        applied = coalesce(excluded.applied, job.applied),
        contract_type = coalesce(job.contract_type, excluded.contract_type),
        sources = (select array_agg(distinct s) from unnest(job.sources || excluded.sources) s)
      returning (xmax = 0) as inserted`;
    await this.observe(row.id, FULL_TEXT_SOURCE.test(source) ? 'search_row' : 'feed_row', source, raw);
    return saved.inserted;
  }

  /** Stores a job page that Upwork opened, with what it says about the job. */
  async keepPage(job: JobRow, response: Json): Promise<JobDetail> {
    const detail = parseDetail(response);
    await this.observe(job.id, 'detail', 'get', response);
    await this.patch(job.id, {
      detail,
      detail_at: new Date(),
      client_id: detail.client_id,
      contract_type: detail.contract_type ?? job.contract_type,
      title: detail.title || job.title,
      url: detail.url || job.url,
      applied: detail.applied,
    });
    return detail;
  }

  async observe(jobId: string, type: string, source: string, payload: unknown): Promise<void> {
    const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    await this.sql`
      insert into observation (job_id, type, source, payload, payload_hash)
      values (${jobId}, ${type}, ${source}, ${json(this.sql, payload)}, ${hash}) on conflict do nothing`;
  }

  async job(id: string): Promise<JobRow | undefined> {
    const [row] = await this.sql<JobRow[]>`select * from job where id = ${id}`;
    return row;
  }

  /** The boost bids that the last official preview of a job showed. */
  async lastBids(jobId: string): Promise<{ boost: Record<string, unknown> | null; at: Date } | undefined> {
    const [row] = await this.sql<{ boost: Record<string, unknown> | null; at: Date }[]>`
      select response->'boost' as boost, created_at as at from preview where job_id = ${jobId} order by created_at desc limit 1`;
    return row;
  }

  /** The job a thread is about, whether it started with its card or with news about its proposal. */
  async jobByThread(ts: string): Promise<JobRow | undefined> {
    const [row] = await this.sql<JobRow[]>`
      select * from job where slack_ts = ${ts} or id = (select job_id from slack_message where ts = ${ts} limit 1) limit 1`;
    return row;
  }

  /** The next jobs waiting in a stage, most important and newest first. With `withoutNew`, it leaves out new suggestions (`isNewSuggestion`). */
  async waiting(stage: Stage, limit = 1, withoutNew = false): Promise<JobRow[]> {
    return this.sql<JobRow[]>`
      select * from job where stage = ${stage} and (retry_at is null or retry_at <= now())
        ${withoutNew ? this.sql`and not ${newSuggestion(this.sql)}` : this.sql``}
      order by priority desc, published_at desc nulls last limit ${limit}`;
  }

  /** The stack: new suggestions that are judged and wait for Chris's review, best match first (FR-051). */
  async stack(): Promise<JobRow[]> {
    return this.sql<JobRow[]>`
      select * from job where stage = 'notify_queued' and ${newSuggestion(this.sql)} and (retry_at is null or retry_at <= now())
      order by score desc nulls last, published_at desc nulls last limit 200`;
  }

  /** Moves a job only if it is still in the expected stage and turn, so no step runs twice and no outdated one counts. */
  async advance(id: string, from: Stage | Stage[], to: Stage, patch: Partial<JobRow> = {}, { turn, told = [], said }: Move = {}): Promise<boolean> {
    const { sql } = this;
    const values: Record<string, unknown> = { ...patch, stage: to, attempts: 0, retry_at: null, last_error: null, updated_at: new Date() };
    for (const key of JOB_JSON) if (key in values) values[key] = json(sql, values[key]);
    const move = sql`update job set ${sql(values)} ${told.length > 0 ? sql`, facts = facts || ${json(sql, told)}` : sql``}
      where id = ${id} and stage in ${sql([from].flat())} ${turn === undefined ? sql`` : sql`and turn = ${turn}`} returning id`;
    const rows = said
      ? await sql`with moved as (${move}) insert into thread_message (job_id, author, text) select id, ${said.author}, ${said.text} from moved returning job_id`
      : await move;
    return rows.length > 0;
  }

  /** Whether a job is still where a step found it, so that the result of the step counts. */
  async isCurrent({ id, stage, turn }: Pick<JobRow, 'id' | 'stage' | 'turn'>): Promise<boolean> {
    return (await this.sql`select 1 from job where id = ${id} and stage = ${stage} and turn = ${turn}`).length > 0;
  }

  /** What Chris and the drafting step wrote about the draft of a job, oldest first. */
  async conversation(jobId: string, limit = 20): Promise<{ author: 'chris' | 'claude'; text: string }[]> {
    return this.sql<{ author: 'chris' | 'claude'; text: string }[]>`
      select author, text from (select id, author, text from thread_message where job_id = ${jobId} order by id desc limit ${limit}) m order by id`;
  }

  async close(job: Pick<JobRow, 'id' | 'stage'>, disposition: Disposition, reason: string | null, score: number | null = null): Promise<boolean> {
    return this.advance(job.id, job.stage, 'closed', { disposition, closed_reason: reason, ...(score === null ? {} : { score }) });
  }

  async patch(id: string, patch: Partial<JobRow>): Promise<void> {
    const values: Record<string, unknown> = { ...patch, updated_at: new Date() };
    for (const key of JOB_JSON) if (key in values) values[key] = json(this.sql, values[key]);
    await this.sql`update job set ${this.sql(values)} where id = ${id}`;
  }

  /**
   * Records a failed step. When the job has run out of attempts, returns where it went: closed, or back to Chris when they
   * already have its card.
   */
  async failed(job: JobRow, error: string, maxAttempts = 3): Promise<Extract<Stage, 'closed' | 'awaiting_user'> | null> {
    const attempts = job.attempts + 1;
    if (attempts >= maxAttempts) {
      const stage = job.notified_at ? 'awaiting_user' : 'closed';
      await this.sql`
        update job set stage = ${stage}, closed_reason = ${job.notified_at ? null : 'needs_manual_review'}, attempts = ${attempts}, last_error = ${error}, updated_at = now()
        where id = ${job.id} and stage = ${job.stage} and turn = ${job.turn}`;
      return stage;
    }
    await this.sql`
      update job set attempts = ${attempts}, last_error = ${error}, retry_at = now() + ${`${2 ** attempts} minutes`}::interval
      where id = ${job.id} and stage = ${job.stage} and turn = ${job.turn}`;
    return null;
  }

  /** Lets a job wait, without counting that as a failure. */
  async defer({ id, stage, turn }: Pick<JobRow, 'id' | 'stage' | 'turn'>, minutes: number, reason: string): Promise<void> {
    await this.sql`
      update job set retry_at = now() + ${`${minutes} minutes`}::interval, last_error = ${reason} where id = ${id} and stage = ${stage} and turn = ${turn}`;
  }

  /** Jobs that Chris waits for and that have not moved for a while, without a known reason. */
  async stuck(minutes: number): Promise<JobRow[]> {
    return this.sql<JobRow[]>`
      select * from job where stage in ${this.sql(WORK_STAGES)} and priority >= ${REQUESTED_PRIORITY}
        and updated_at < now() - ${`${minutes} minutes`}::interval and (retry_at is null or retry_at < now() - ${`${minutes} minutes`}::interval)`;
  }

  async exclusionFor(summary: JobSummary, clientId: string | null): Promise<string | null> {
    const rows = await this.sql`select type, value from exclusion`;
    const text = `${summary.title}\n${summary.description}`.toLowerCase();
    const hit = rows.find(
      (r) =>
        (r.type === 'job' && r.value === summary.id) ||
        (r.type === 'client' && r.value === clientId) ||
        (r.type === 'keyword' && text.includes(r.value.toLowerCase())),
    );
    return hit ? `${hit.type} ${hit.type === 'keyword' ? `"${hit.value}"` : ''}`.trim() : null;
  }

  async exclude(type: 'job' | 'client' | 'keyword', value: string, reason: string): Promise<void> {
    await this.sql`insert into exclusion (type, value, reason) values (${type}, ${value}, ${reason}) on conflict (type, value) do nothing`;
  }

  /** Takes back that a job was never to be shown again. */
  async allowAgain(jobId: string): Promise<void> {
    await this.sql`delete from exclusion where type = 'job' and value = ${jobId}`;
  }

  /** Whether only Chris may close this job: they did something with it, asked for it, or a client invited them. */
  async chrisDecides(job: Pick<JobRow, 'id' | 'priority'>): Promise<boolean> {
    return job.priority >= REQUESTED_PRIORITY || (await this.sql`select 1 from user_action where job_id = ${job.id} limit 1`).length > 0;
  }

  async hasApplication(jobId: string): Promise<boolean> {
    return (await this.sql`select 1 from application where job_id = ${jobId}`).length > 0;
  }

  async saveAssessment(jobId: string, step: AssessmentStep, output: Assessment, verdict: ScoredVerdict, settingsVersion: number): Promise<void> {
    await this.sql`
      insert into assessment (job_id, version, step, output, score, disposition, reason, settings_version)
      values (${jobId}, (select coalesce(max(version), 0) + 1 from assessment where job_id = ${jobId}), ${step},
        ${json(this.sql, output)}, ${verdict.score}, ${verdict.disposition}, ${verdict.reason}, ${settingsVersion})`;
  }

  /** The full assessment before the current one, to say what changed. */
  async previousAssessment(jobId: string): Promise<AssessmentRow | undefined> {
    const [, row] = await this.sql<AssessmentRow[]>`select * from assessment where job_id = ${jobId} and step = 'assess' order by version desc limit 2`;
    return row;
  }

  async assessment(jobId: string): Promise<AssessmentRow | undefined> {
    const [row] = await this.sql<AssessmentRow[]>`select * from assessment where job_id = ${jobId} order by version desc limit 1`;
    return row;
  }

  /** How competition was rated when Chris got the card of this job, or null when they have none. */
  async suggestedCompetition(job: Pick<JobRow, 'id' | 'notified_at'>): Promise<number | null> {
    if (!job.notified_at) return null;
    const [row] = await this.sql<{ rating: number | null }[]>`
      select (output->'ratings'->'timing_competition'->>'rating')::float as rating from assessment
      where job_id = ${job.id} and created_at <= ${job.notified_at} order by version desc limit 1`;
    return row?.rating ?? null;
  }

  /** Saves a new current draft and cancels any preview made from an older one (SUB-007). */
  async saveDraft(d: Omit<DraftRow, 'version' | 'assessment_version'>, settingsVersion: number): Promise<void> {
    await this.sql.begin(async (tx) => {
      await tx`
        insert into draft (job_id, version, author, assessment_version, settings_version, strategy_id, strategy_revision, strategy_hash,
          strategy_snapshot, strategy_chosen_by, applicable_strategy_ids, output, problems, review)
        values (${d.job_id}, (select coalesce(max(version), 0) + 1 from draft where job_id = ${d.job_id}), ${d.author},
          (select coalesce(max(version), 0) from assessment where job_id = ${d.job_id}), ${settingsVersion}, ${d.strategy_id},
          ${d.strategy_snapshot.revision}, ${d.strategy_snapshot.hash}, ${tx.json(d.strategy_snapshot as never)}, ${d.strategy_chosen_by},
          ${d.applicable_strategy_ids}, ${tx.json(d.output as never)}, ${d.problems}, ${d.review ? tx.json(d.review as never) : null})`;
      await tx`update preview set status = 'cancelled' where job_id = ${d.job_id} and status = 'ready'`;
    });
  }

  async draft(jobId: string): Promise<DraftRow | undefined> {
    const [row] = await this.sql<DraftRow[]>`select * from draft where job_id = ${jobId} order by version desc limit 1`;
    return row;
  }

  /** What the card of a job showed when Chris was last told about it. */
  async shownOnCard(jobId: string): Promise<CardVersions | undefined> {
    return getValue<CardVersions>(this.sql, `card_versions:${jobId}`);
  }

  async saveShownOnCard(jobId: string, versions: CardVersions): Promise<void> {
    await setValue(this.sql, `card_versions:${jobId}`, versions);
  }

  /** Whether a job gets a new letter after its assessment: Chris asked for one, or it has one that is now outdated. */
  async needsLetter(jobId: string): Promise<boolean> {
    return (await this.sql`select 1 from job where id = ${jobId} and (wants_letter or exists (select 1 from draft where job_id = job.id))`).length > 0;
  }

  async draftVersion(jobId: string, version: number): Promise<DraftRow | undefined> {
    const [row] = await this.sql<DraftRow[]>`select * from draft where job_id = ${jobId} and version = ${version}`;
    return row;
  }

  async savePreview(p: PreviewRow): Promise<void> {
    await this.cancelPreviews(p.job_id);
    await this.sql`
      insert into preview (preview_id, type, job_id, proposal_id, draft_version, terms_hash, connects_base, connects_boost, status, expires_at, response, details)
      values (${p.preview_id}, ${p.type}, ${p.job_id}, ${p.proposal_id}, ${p.draft_version}, ${p.terms_hash}, ${p.connects_base}, ${p.connects_boost}, ${p.status}, ${p.expires_at}, ${json(this.sql, p.response)}, ${json(this.sql, p.details)})`;
  }

  async preview(id: string): Promise<PreviewRow | undefined> {
    const [row] = await this.sql<PreviewRow[]>`select * from preview where preview_id = ${id}`;
    return row;
  }

  async readyPreview(jobId: string): Promise<PreviewRow | undefined> {
    const [row] = await this.sql<PreviewRow[]>`select * from preview where job_id = ${jobId} and status = 'ready' and expires_at > now()`;
    return row;
  }

  /** Previews that ran out before Chris confirmed them. Each one is returned once. */
  async expirePreviews(): Promise<PreviewRow[]> {
    return this.sql.begin(async (tx) => {
      const rows = await tx<PreviewRow[]>`update preview set status = 'expired' where status = 'ready' and expires_at <= now() returning *`;
      for (const { job_id } of rows) await tx`update job set stage = 'awaiting_user', updated_at = now() where id = ${job_id} and stage = 'preview_ready'`;
      return rows;
    }) as unknown as Promise<PreviewRow[]>;
  }

  /** Takes a ready preview for confirmation exactly once (SUB-004 to SUB-006, SR-009). */
  async claimPreview(id: string, termsHash: string): Promise<PreviewRow | undefined> {
    const [row] = await this.sql<PreviewRow[]>`
      update preview set status = 'confirming', confirmed_at = now()
      where preview_id = ${id} and terms_hash = ${termsHash} and status = 'ready' and expires_at > now() returning *`;
    return row;
  }

  async finishPreview(id: string, status: PreviewStatus, result: unknown): Promise<void> {
    await this.sql`update preview set status = ${status}, result = ${json(this.sql, result ?? null)} where preview_id = ${id}`;
  }

  async cancelPreviews(jobId: string): Promise<void> {
    await this.sql`update preview set status = 'cancelled' where job_id = ${jobId} and status = 'ready'`;
  }

  /** Whether Upwork is being told to submit right now, which nothing can stop. */
  async isSubmitting(jobId: string): Promise<boolean> {
    return (await this.sql`select 1 from preview where job_id = ${jobId} and status = 'confirming'`).length > 0;
  }

  /** Makes sure a submitted proposal has a job row to hang previews, details and messages on. */
  async ensureMonitored(jobId: string, title: string): Promise<JobRow> {
    const stub = parseRow({ id: jobId, title });
    await this.sql`
      insert into job (id, url, title, applied, summary, sources, stage)
      values (${jobId}, ${stub.url}, ${stub.title}, true, ${json(this.sql, stub)}, ${['proposal']}, 'monitoring') on conflict do nothing`;
    return (await this.job(jobId))!;
  }

  /** Saves a proposal as Upwork lists it. Returns the status it had before, if it was known. */
  async saveApplication(node: Record<string, any>): Promise<string | null> {
    const id = String(node.id);
    const jobId = String(node.marketplaceJobPosting?.id);
    const submitted = Number(node.auditDetails?.createdDateTime?.rawValue);
    const bid = node.terms?.connectsBid;
    const known = await this.application(id);
    // Chris may also send a draft by hand on Upwork, and then the newest one at that time counts.
    const [draft] = await this.sql`
      select d.strategy_snapshot from draft d
      left join preview p on p.job_id = d.job_id and p.draft_version = d.version and p.type = 'proposal' and p.status = 'confirmed'
      where d.job_id = ${jobId} and (p.preview_id is not null or d.created_at <= ${submitted ? new Date(submitted) : new Date()})
      order by p.confirmed_at desc nulls last, d.version desc limit 1`;
    await this.sql`
      insert into application (proposal_id, job_id, job_title, status, submitted_at, client_viewed, boosted, connects_bid, payload, strategy)
      values (${id}, ${jobId}, ${stripTags(node.marketplaceJobPosting?.content?.title)}, ${proposalStatus(node)},
        ${submitted ? new Date(submitted) : null}, ${node.viewedByClient ?? null}, ${node.boosted ?? false}, ${bid === undefined ? null : Number(bid?.rawValue ?? bid)},
        ${json(this.sql, node)}, ${draft ? json(this.sql, draft.strategy_snapshot) : null})
      on conflict (proposal_id) do update set
        status = excluded.status, client_viewed = excluded.client_viewed, boosted = application.boosted or excluded.boosted, connects_bid = coalesce(excluded.connects_bid, application.connects_bid),
        payload = application.payload || excluded.payload, strategy = coalesce(application.strategy, excluded.strategy),
        updated_at = case when application.status <> excluded.status or application.client_viewed is distinct from excluded.client_viewed
          then now() else application.updated_at end`;
    return known?.status ?? null;
  }

  async application(proposalId: string): Promise<ApplicationRow | undefined> {
    const [row] = await this.sql<ApplicationRow[]>`select * from application where proposal_id = ${proposalId}`;
    return row;
  }

  async saveBoostRefusal(proposalId: string, refusal: BoostRefusal | null): Promise<void> {
    await this.sql`update application set boost_refusal = ${refusal && json(this.sql, refusal)} where proposal_id = ${proposalId}`;
  }

  /** Upwork accepted the bid; the next look at the proposal confirms it. */
  async markBoosted(proposalId: string, connects: number): Promise<void> {
    await this.sql`update application set boosted = true, connects_bid = ${connects} where proposal_id = ${proposalId}`;
  }

  /** Changes the approved boost of a job, unless it was tried already. Returns whether it did. */
  async changeAutoBoost(jobId: string, patch: Partial<AutoBoost>): Promise<boolean> {
    const rows = await this.sql`
      update job set auto_boost = auto_boost || ${json(this.sql, patch)} where id = ${jobId} and jsonb_typeof(auto_boost->'outcome') = 'null' returning id`;
    // A new maximum counts at once, not only at the next look.
    if (rows.length > 0 && patch.max !== undefined) await this.sql`update application set watch_at = now() where job_id = ${jobId}`;
    return rows.length > 0;
  }

  /** A proposal whose automatic boost Chris has not heard about. */
  async untoldBoost(): Promise<ApplicationRow | undefined> {
    const [row] = await this.sql<ApplicationRow[]>`
      select a.* from application a join job j on j.id = a.job_id where j.auto_boost->'tell' = 'true'::jsonb order by a.submitted_at limit 1`;
    return row;
  }

  async boostTold(jobId: string): Promise<void> {
    await this.sql`update job set auto_boost = auto_boost || '{"tell": false}'::jsonb where id = ${jobId}`;
  }

  /** What decides whether a proposal can still get a boost. */
  async boostCase(a: ApplicationRow, job: Pick<JobRow, 'published_at'> | undefined): Promise<BoostCase> {
    const posted_at = job?.published_at ?? createdAt(a.job_id) ?? a.submitted_at;
    const [balance, looks] = await Promise.all([this.connectsBalance(), this.proposalStates(a.proposal_id, AUCTION_LOOKS)]);
    return { boosted: a.boosted, posted_at, refusal: a.boost_refusal, balance, active_since: activeSince(looks) };
  }

  /** Whether a proposal can still get a boost, for a limit that depends on the job. */
  async boostState(a: ApplicationRow, job: JobRow | undefined, state: ProposalState | null, settings: Settings): Promise<BoostState> {
    const facts = await this.boostCase(a, job);
    const limit = job ? lateBoostLimit(job, a, facts.balance, settings) : 0;
    return boostState(facts, state, limit, settings.boost.client_active_within_hours);
  }

  /** The application whose letter opens a conversation, which is how Upwork starts one. */
  async applicationByLetter(letter: string): Promise<ApplicationRow | undefined> {
    const [row] = await this.sql<ApplicationRow[]>`
      select * from application where position(${letter.trim().slice(0, 200)} in payload->>'proposalCoverLetter') > 0 order by submitted_at desc nulls last limit 1`;
    return row;
  }

  async applicationForJob(jobId: string): Promise<ApplicationRow | undefined> {
    const [row] = await this.sql<ApplicationRow[]>`select * from application where job_id = ${jobId} order by submitted_at desc limit 1`;
    return row;
  }

  async proposalStates(proposalId: string, limit = 1): Promise<{ state: ProposalState; observed_at: Date }[]> {
    return this.sql<{ state: ProposalState; observed_at: Date }[]>`
      select state, observed_at from proposal_snapshot where proposal_id = ${proposalId} order by id desc limit ${limit}`;
  }

  async saveProposalState(proposalId: string, state: ProposalState): Promise<void> {
    await this.sql`insert into proposal_snapshot (proposal_id, state) values (${proposalId}, ${json(this.sql, state)})`;
  }

  async addEvents(proposalId: string, events: ProposalEvent[], handled = false): Promise<void> {
    for (const e of events) {
      await this.sql`
        insert into proposal_event (proposal_id, type, detail, handled_at) values (${proposalId}, ${e.type}, ${e.detail}, ${handled ? new Date() : null})`;
    }
  }

  async connectsBalance(): Promise<number | null> {
    const [row] = await this.sql`select connects_balance from account_snapshot where connects_balance is not null order by id desc limit 1`;
    return row?.connects_balance ?? null;
  }

  /** Keeps what Chris did, together with what was suggested. To be called before the action changes anything. */
  async recordAction(userId: string, type: string, jobId: string | null, payload: { job_id?: string; proposal_id?: string } & Record<string, unknown> = {}): Promise<void> {
    const advice = await this.adviceFor(payload.job_id ?? jobId, payload.proposal_id);
    await this.sql`
      insert into user_action (job_id, type, payload, slack_user_id, advice)
      values (${jobId}, ${type}, ${json(this.sql, payload)}, ${userId}, ${advice ? json(this.sql, advice) : null})`;
  }

  private async adviceFor(jobId: string | null, proposalId: string | undefined): Promise<Advice | null> {
    if (proposalId) {
      const news = await this.messages.current(newsKey(proposalId));
      return news?.purpose ? { type: 'proposal', proposal_id: proposalId, purpose: news.purpose, headline: news.content.headline, status: news.status } : null;
    }
    const [job, assessment, draft] = jobId ? await Promise.all([this.job(jobId), this.assessment(jobId), this.draft(jobId)]) : [];
    if (!job || !assessment) return null;
    const open = job.stage === 'awaiting_user' || job.stage === 'preview_ready';
    return {
      type: 'job', step: open ? jobStep(job, assessment, draft) : null, stage: job.stage, disposition: assessment.disposition, score: assessment.score, reason: assessment.reason, closed_reason: job.closed_reason,
      assessment_version: assessment.version, draft_version: draft?.version ?? null, strategy_id: draft?.strategy_id ?? null,
      contract_type: draft?.output.terms.contract_type ?? null, amount: draft?.output.terms.amount ?? null, invited: job.invitation_uid !== null,
    };
  }

  /** Keeps every piece of advice about a proposal, also one that only updated a message or was not shown again. */
  async saveAdvice(proposalId: string, a: { purpose: Purpose; headline: string; reason: string; connects: number | null }, shown: NewsPlace): Promise<void> {
    await this.sql`
      insert into proposal_advice (proposal_id, purpose, headline, reason, connects, shown)
      values (${proposalId}, ${a.purpose}, ${a.headline}, ${a.reason}, ${a.connects}, ${shown})`;
  }
}

/** New values win, but a known value is never replaced by null and a full description never by a snippet. */
export function mergeSummary(old: JobSummary, next: JobSummary): JobSummary {
  const known = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null)) as Partial<JobSummary>;
  // The feed gives only a range. One that starts above the known count makes that count outdated; any other says less than it.
  const count = next.proposals_count ?? old.proposals_count;
  const outdated = next.proposals_count === null && next.proposals_tier !== null && count !== null && TIER_FLOORS[next.proposals_tier] > count;
  return {
    ...old,
    ...known,
    proposals_count: outdated ? null : count,
    proposals_tier: outdated || count === null ? (next.proposals_tier ?? old.proposals_tier) : tierOf(null, count),
    published_at: old.published_at ?? next.published_at,
    description: next.description.length > old.description.length ? next.description : old.description,
    client: { ...old.client, ...(Object.fromEntries(Object.entries(next.client).filter(([, v]) => v !== null)) as Partial<JobSummary['client']>) },
  };
}
