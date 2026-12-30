import { getValue, setValue, type Sql } from '../db.ts';
import { REQUESTED_PRIORITY } from '../policy/attention.ts';
import { minutesBetween, type SettingsStore } from '../settings.ts';
import type { Store } from '../store.ts';
import { HOUR_MS } from '../time.ts';
import type { Json, UpworkGateway } from '../upwork/gateway.ts';
import { parseRow, stripTags } from '../upwork/parse.ts';

const PAGE_SIZE = 10;
const MAX_FEED_PAGES = 3;
const MAX_SEARCH_PAGES = 2;
/** After downtime the feed and the marketplace are read further back, up to the recency window. */
const MAX_CATCH_UP_PAGES = 30;
/** Upwork puts promoted jobs first whatever their age, so a few known jobs do not mean that the rest is known. */
const PROMOTED_ROWS = 2;

/**
 * Brings new jobs in and stores them as "new". What happens to them next is not its concern.
 * Each method is one scheduled tick, and can also be run on request.
 */
export class Discovery {
  private readonly sql: Sql;
  private readonly store: Store;
  private readonly upwork: UpworkGateway;
  private readonly settings: SettingsStore;
  private readonly searchedAt = new Map<string, number>();

  constructor(store: Store, upwork: UpworkGateway, settings: SettingsStore) {
    this.sql = store.sql;
    this.store = store;
    this.upwork = upwork;
    this.settings = settings;
  }

  async feed(): Promise<void> {
    await this.pages(await this.pageLimit('feed', MAX_FEED_PAGES), 'feed', (cursor) =>
      this.upwork.call('discovery', 'find_jobs', 'smart_search', { mode: 'most_recent', days_posted: 2, limit: PAGE_SIZE, ...cursor }),
    );
  }

  /** New jobs of whole categories, so a good job is found whatever its title says. */
  async market(): Promise<void> {
    const limit = await this.pageLimit('market', MAX_SEARCH_PAGES);
    for (const { name, params, every_minutes = 0 } of this.settings.current.market_searches) {
      if (Date.now() - (this.searchedAt.get(name) ?? 0) < every_minutes * 60_000) continue;
      await this.pages(limit, `market:${name}`, (cursor) =>
        this.upwork.call('discovery', 'find_jobs', 'search', { ...params, sort: 'recency', limit: PAGE_SIZE, include_full_details: true, ...cursor }),
      );
      this.searchedAt.set(name, Date.now());
    }
  }

  /** One title search per tick, rotating through the configured list. */
  async search(): Promise<void> {
    const titles = this.settings.current.search_titles;
    const index = (await getValue<number>(this.sql, 'search_index')) ?? 0;
    await setValue(this.sql, 'search_index', (index + 1) % titles.length);
    await this.searchTitle(titles[index % titles.length]);
  }

  /** Searches job titles now; returns how many jobs were new. */
  async searchTitle(title: string): Promise<number> {
    return this.pages(MAX_SEARCH_PAGES, `search:${title}`, (cursor) =>
      this.upwork.call('discovery', 'find_jobs', 'search', { title, sort: 'recency', limit: PAGE_SIZE, include_full_details: true, ...cursor }),
    );
  }

  private async pageLimit(source: 'feed' | 'market', usual: number): Promise<number> {
    const [state] = await this.sql`select last_success_at from source_state where source = ${source}`;
    const gapMinutes = state?.last_success_at ? (Date.now() - state.last_success_at.getTime()) / 60_000 : Infinity;
    return gapMinutes > 2 * minutesBetween(this.settings.current, source, new Date(), 'night') ? MAX_CATCH_UP_PAGES : usual;
  }

  /** Reads pages, newest first, until one shows jobs that are already known or too old. */
  private async pages(max: number, source: string, fetch: (cursor: Json) => Promise<Json>): Promise<number> {
    const oldest = Date.now() - this.settings.current.policy.max_age_hours * HOUR_MS;
    let cursor: Json = {};
    let found = 0;
    for (let page = 0; page < max; page++) {
      const response = await fetch(cursor);
      const rows: Json[] = response.jobs ?? [];
      let unseen = 0;
      let last = Infinity;
      for (const raw of rows) {
        const job = parseRow(raw);
        if (await this.store.upsertJob(job, source, raw)) unseen++;
        if (job.published_at) last = Date.parse(job.published_at);
      }
      found += unseen;
      if (rows.length - unseen > PROMOTED_ROWS || last < oldest || rows.length === 0 || !response.next_cursor) break;
      cursor = { cursor: response.next_cursor };
    }
    return found;
  }

  async account(): Promise<void> {
    const { data } = await this.upwork.call('account', 'get_freelancer_dashboard', 'check');
    await this.sql`
      insert into account_snapshot (connects_balance, can_submit)
      values (${data.connects?.balance?.connectsBalance ?? null}, ${data.identity_verification?.can_submit_proposals ?? null})`;
    if (data.invitations?.count > 0) await this.invitations();
  }

  /**
   * An invitation brings a job back, whatever became of it before. One that qualified returns to Chris at once as it was;
   * any other goes through the analysis, because an invitation changes the odds.
   */
  private async invitations(): Promise<void> {
    const response = await this.upwork.call('account', 'list_freelancer_proposals', 'invitations', { limit: 25 });
    for (const invitation of (response.data?.invitations ?? []) as Json[]) {
      const posting = invitation.jobPosting ?? invitation.marketplaceJobPosting;
      if (!posting?.id) continue;
      const id = String(posting.id);
      const job = await this.store.job(id);
      if (job?.invitation_uid) continue;
      if (!job) await this.store.upsertJob(parseRow({ id, title: posting.title ?? posting.content?.title }), 'invitation', invitation);
      await this.store.patch(id, {
        invitation_uid: String(invitation.id), invitation_letter: stripTags(invitation.invitationLetter) || null, priority: REQUESTED_PRIORITY,
        // Whatever kept Chris from applying before, the invitation is a new way in.
        is_private: false, submit_failure: null,
      });
      await this.store.cancelPreviews(id);
      await this.store.allowAgain(id);
      const assessment = await this.store.assessment(id);
      const ready = assessment?.step === 'assess' && assessment.disposition !== 'skip';
      await this.store.advance(id, ['new', 'triage_queued', 'closed', 'awaiting_user', 'preview_ready'], ready ? 'notify_queued' : 'detail_queued', {
        closed_reason: null,
        ...(ready ? { disposition: assessment.disposition, score: assessment.score } : {}),
      });
    }
  }
}
