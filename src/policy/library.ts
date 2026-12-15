import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { loadStrategies, parseStrategy, type Strategy } from './strategy.ts';

const EvidenceSchema = z.array(
  z.strictObject({
    id: z.string(),
    title: z.string(),
    supports: z.string(),
    limits: z.string().optional(),
    portfolio_project_id: z.string().optional(),
    work_history_id: z.string().optional(),
    certificate_id: z.string().optional(),
  }),
);
export type Evidence = z.infer<typeof EvidenceSchema>[number];

interface Content {
  triage: string;
  assess: string;
  write: string;
  advise: string;
  evidence: Evidence[];
}

/** Policy prose, evidence and strategies from the private repository. A failed reload keeps the last good version. */
export class PolicyLibrary {
  private readonly dir: string;
  private content!: Content;
  strategies: Strategy[] = [];
  strategyProblem: string | null = null;

  constructor(dir: string) {
    this.dir = dir;
  }

  reload(): void {
    const read = (name: string) => readFileSync(join(this.dir, 'policy', name), 'utf8').trim();
    const evidenceText = read('evidence.yaml');
    const evidence = EvidenceSchema.parse(parse(evidenceText));
    const shared = [read('profile.md'), `# Evidence register\n\n${evidenceText}`];
    this.content = {
      triage: [read('profile.md'), read('triage.md')].join('\n\n'),
      assess: [...shared, read('qualification.md'), read('commercial.md')].join('\n\n'),
      write: [...shared, read('commercial.md'), read('writing.md')].join('\n\n'),
      advise: [read('profile.md'), read('monitoring.md')].join('\n\n'),
      evidence,
    };
    try {
      this.strategies = loadStrategies(this.dir);
      this.strategyProblem = null;
    } catch (error) {
      this.strategyProblem = error instanceof Error ? error.message : String(error);
    }
  }

  /** Strategies waiting for Chris's decision; the pipeline never uses these. */
  proposed(): Strategy[] {
    const dir = join(this.dir, 'strategies/proposed');
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .sort()
      .map((f) => parseStrategy(readFileSync(join(dir, f), 'utf8')));
  }

  /** Moves a proposed strategy into the active catalog, or to the rejected folder. */
  settle(id: string, accepted: boolean): void {
    if (!this.proposed().some((s) => s.id === id)) throw new Error('this proposal was already settled');
    const target = join(this.dir, 'strategies', accepted ? '' : 'rejected');
    mkdirSync(target, { recursive: true });
    renameSync(join(this.dir, 'strategies/proposed', `${id}.md`), join(target, `${id}.md`));
    this.reload();
  }

  get triage(): string {
    return this.content.triage;
  }
  get assess(): string {
    return this.content.assess;
  }
  get write(): string {
    return this.content.write;
  }
  get advise(): string {
    return this.content.advise;
  }
  get evidence(): Evidence[] {
    return this.content.evidence;
  }
  get evidenceIds(): Set<string> {
    return new Set(this.content.evidence.map((e) => e.id));
  }

  /** Upwork highlight parameters for the chosen evidence, at most four in total. */
  highlights(ids: string[]): Record<string, string[]> {
    const params: Record<string, string[]> = { portfolio_project_ids: [], work_history_ids: [], certificate_ids: [] };
    const chosen = this.content.evidence.filter((e) => ids.includes(e.id) && (e.portfolio_project_id ?? e.work_history_id ?? e.certificate_id)).slice(0, 4);
    for (const e of chosen) {
      if (e.portfolio_project_id) params.portfolio_project_ids.push(e.portfolio_project_id);
      else if (e.work_history_id) params.work_history_ids.push(e.work_history_id);
      else if (e.certificate_id) params.certificate_ids.push(e.certificate_id);
    }
    return Object.fromEntries(Object.entries(params).filter(([, v]) => v.length > 0));
  }
}
