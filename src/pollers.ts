import { getValue, setValue, type Sql } from './db.ts';
import type { SettingsStore } from './settings.ts';
import { REQUESTED_PRIORITY, type Store } from './store.ts';
import type { Json, UpworkGateway } from './upwork/gateway.ts';
import { parseRow, stripTags } from './upwork/parse.ts';

const PAGE_SIZE = 10;
const MAX_FEED_PAGES = 3;
/** After downtime the feed is read further back, up to the recency window. */
const MAX_CATCH_UP_PAGES = 12;

/** Background reads that bring new data in. Each method is one scheduled tick. */
export class Pollers {
  private readonly sql: Sql;
  private readonly store: Store;
  private readonly upwork: UpworkGateway;
  private readonly settings: SettingsStore;

  constructor(store: Store, upwork: UpworkGateway, settings: SettingsStore) {
    this.sql = store.sql;
    this.store = store;
    this.upwork = upwork;
    this.settings = settings;
  }

  async feed(): Promise<void> {
    const [state] = await this.sql`select last_success_at from source_state where source = 'feed'`;
    const gapMinutes = state?.last_success_at ? (Date.now() - state.last_success_at.getTime()) / 60_000 : Infinity;
    const pages = gapMinutes > 2 * this.settings.current.schedule.feed_minutes.night ? MAX_CATCH_UP_PAGES : MAX_FEED_PAGES;
    await this.pages(pages, 'feed', (cursor) =>
      this.upwork.call('discovery', 'find_jobs', 'smart_search', { mode: 'most_recent', days_posted: 2, limit: PAGE_SIZE, ...cursor }),
    );
  }

  /** One title search per tick, rotating through the configured list. */
  async search(): Promise<void> {
    const titles = this.settings.current.search_titles;
    const index = (await getValue<number>(this.sql, 'search_index')) ?? 0;
    const title = titles[index % titles.length];
    await setValue(this.sql, 'search_index', (index + 1) % titles.length);
    await this.pages(2, `search:${title}`, (cursor) =>
      this.upwork.call('discovery', 'find_jobs', 'search', { title, sort: 'recency', limit: PAGE_SIZE, include_full_details: true, ...cursor }),
    );
  }

  /** Reads pages, newest first, until one contains a job that is already known. */
  private async pages(max: number, source: string, fetch: (cursor: Json) => Promise<Json>): Promise<void> {
    let cursor: Json = {};
    for (let page = 0; page < max; page++) {
      const response = await fetch(cursor);
      const rows: Json[] = response.jobs ?? [];
      let unseen = 0;
      for (const row of rows) if (await this.store.upsertJob(parseRow(row), source, row)) unseen++;
      if (unseen < rows.length || rows.length === 0 || !response.next_cursor) return;
      cursor = { cursor: response.next_cursor };
    }
  }

  async account(): Promise<void> {
    const { data } = await this.upwork.call('account', 'get_freelancer_dashboard', 'check');
    await this.sql`
      insert into account_snapshot (connects_balance, can_submit)
      values (${data.connects?.balance?.connectsBalance ?? null}, ${data.identity_verification?.can_submit_proposals ?? null})`;
    if (data.invitations?.count > 0) await this.invitations();
  }

  private async invitations(): Promise<void> {
    const response = await this.upwork.call('account', 'list_freelancer_proposals', 'invitations', { limit: 25 });
    for (const invitation of (response.data?.invitations ?? []) as Json[]) {
      const posting = invitation.jobPosting ?? invitation.marketplaceJobPosting;
      if (!posting?.id) continue;
      const id = String(posting.id);
      const job = await this.store.job(id);
      if (job?.invitation_uid) continue;
      if (!job) await this.store.upsertJob(parseRow({ id, title: posting.title ?? posting.content?.title }), 'invitation', invitation);
      await this.store.patch(id, { invitation_uid: String(invitation.id), priority: REQUESTED_PRIORITY });
      await this.store.advance(id, ['new', 'triage_queued', 'closed'], 'detail_queued');
    }
  }

  /** Links submitted proposals to jobs and records status changes for the digest. */
  async proposals(): Promise<void> {
    const synced = await getValue<boolean>(this.sql, 'proposals_synced');
    for (const status of ['Accepted', 'Activated', 'Offered', 'Hired', 'Declined']) {
      let cursor: Json = {};
      for (let page = 0; page < (synced ? 1 : 10); page++) {
        const response = await this.upwork.call('account', 'list_freelancer_proposals', 'list', { status, limit: 25, ...cursor });
        for (const { node } of (response.data?.vendorProposals?.edges ?? []) as Json[]) await this.saveProposal(node);
        if (!response.hasMore || !response.next_cursor) break;
        cursor = { cursor: response.next_cursor };
      }
    }
    await setValue(this.sql, 'proposals_synced', true);
  }

  private async saveProposal(node: Json): Promise<void> {
    const jobId = String(node.marketplaceJobPosting?.id);
    const status = String(node.status?.status_label ?? node.status?.status);
    const submitted = Number(node.auditDetails?.createdDateTime?.rawValue);
    const [draft] = await this.sql`
      select d.strategy_snapshot from preview p join draft d on d.job_id = p.job_id and d.version = p.draft_version
      where p.job_id = ${jobId} and p.status = 'confirmed' order by p.confirmed_at desc limit 1`;
    await this.sql`
      insert into application (proposal_id, job_id, job_title, status, submitted_at, client_viewed, payload, strategy)
      values (${String(node.id)}, ${jobId}, ${stripTags(node.marketplaceJobPosting?.content?.title)}, ${status},
        ${submitted ? new Date(submitted) : null}, ${node.viewedByClient ?? null}, ${this.sql.json(node as never)},
        ${draft ? this.sql.json(draft.strategy_snapshot) : null})
      on conflict (proposal_id) do update set
        status = excluded.status, client_viewed = excluded.client_viewed, payload = excluded.payload,
        strategy = coalesce(application.strategy, excluded.strategy),
        updated_at = case when application.status <> excluded.status or application.client_viewed is distinct from excluded.client_viewed
          then now() else application.updated_at end`;
    const job = await this.store.job(jobId);
    if (!job) return;
    await this.store.patch(jobId, { applied: true });
    if (job.stage === 'submitted') await this.store.advance(jobId, 'submitted', 'monitoring');
    else if (job.stage !== 'monitoring' && job.stage !== 'closed') await this.store.close(job, 'already_applied', 'already applied');
  }
}
