import { errorText, getValue, log, setValue, type Sql } from '../db.ts';

/** Independent workflows. They share the database, never call each other, and can be paused one by one. */
export const WORKFLOWS = ['discovery', 'analysis', 'proposals', 'messages'] as const;
export type Workflow = (typeof WORKFLOWS)[number];

/** Each regular read of Upwork, and the workflow it belongs to. */
export const SOURCES = { market: 'discovery', feed: 'discovery', search: 'discovery', account: 'discovery', proposals: 'proposals', messages: 'messages' } as const satisfies Record<string, Workflow>;
export type Source = keyof typeof SOURCES;

const RETRY_MINUTES = 5;
const STEP_PAUSE_MS = 2000;
const TICK_PAUSE_MS = 5000;

export async function pausedWorkflows(sql: Sql): Promise<Workflow[]> {
  return (await getValue<Workflow[]>(sql, 'paused_workflows')) ?? [];
}

/** Pauses or resumes one workflow, or all of them. */
export async function setPaused(sql: Sql, which: Workflow | 'all', paused: boolean): Promise<void> {
  const chosen: readonly Workflow[] = which === 'all' ? WORKFLOWS : [which];
  const now = new Set(await pausedWorkflows(sql));
  for (const w of chosen) paused ? now.add(w) : now.delete(w);
  await setValue(sql, 'paused_workflows', [...now]);
}

/** Makes a source due, so its loop reads it within seconds. */
export async function readNow(sql: Sql, source: Source): Promise<void> {
  await sql`update source_state set last_run_at = null where source = ${source}`;
}

export class Runner {
  stopping = false;
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  private async active(workflow: Workflow | null): Promise<boolean> {
    return !this.stopping && (workflow === null || !(await pausedWorkflows(this.sql)).includes(workflow));
  }

  /** Runs a step for as long as it finds work, then checks again every few seconds. `null` can never be paused. */
  async work(workflow: Workflow | null, name: string, step: () => Promise<boolean>): Promise<void> {
    while (!this.stopping) {
      try {
        if ((await this.active(workflow)) && (await step())) continue;
      } catch (error) {
        log('worker_error', { name, error: errorText(error) });
      }
      await this.sleep(STEP_PAUSE_MS);
    }
  }

  /** Runs a read on its cadence. It goes by the clock, so it catches up after sleep or a restart. */
  async poll(source: Source, minutes: () => number, tick: () => Promise<void>, failed: (error: unknown, lastSuccess: Date | null, minutes: number) => Promise<void>): Promise<void> {
    await this.sql`insert into source_state (source) values (${source}) on conflict do nothing`;
    // A read cut off by a restart left neither a success nor an error. It runs again now instead of at its next turn.
    await this.sql`
      update source_state set last_run_at = null
      where source = ${source} and last_error is null and last_run_at > coalesce(last_success_at, '-infinity')`;
    while (!this.stopping) {
      try {
        const [state] = await this.sql`select last_run_at, last_success_at, last_error from source_state where source = ${source}`;
        const wait = state.last_error ? Math.min(minutes(), RETRY_MINUTES) : minutes();
        const due = !state.last_run_at || Date.now() - state.last_run_at.getTime() >= wait * 60_000;
        if (due && (await this.active(SOURCES[source]))) await this.run(source, tick, (error) => failed(error, state.last_success_at, minutes()));
      } catch (error) {
        log('poll_error', { source, error: errorText(error) });
      }
      await this.sleep(TICK_PAUSE_MS);
    }
  }

  private async run(source: Source, tick: () => Promise<void>, failed: (error: unknown) => Promise<void>): Promise<void> {
    await this.sql`update source_state set last_run_at = now() where source = ${source}`;
    try {
      await tick();
      await this.sql`update source_state set last_success_at = now(), last_error = null where source = ${source}`;
    } catch (error) {
      const text = errorText(error).slice(0, 500);
      log('poll_failed', { source, error: text });
      await this.sql`update source_state set last_error = ${text} where source = ${source}`;
      await failed(error);
    }
  }
}
