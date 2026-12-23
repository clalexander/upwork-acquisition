import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { readYaml } from '../private-file.ts';
import { errorText } from '../text.ts';
import { loadStrategies, type Strategy } from './strategy.ts';
import { UPWORK_RULES } from './upwork-rules.ts';

const EvidenceSchema = z.array(
  z.strictObject({
    id: z.string(),
    title: z.string(),
    supports: z.string(),
    limits: z.string().optional(),
    portfolio_project_id: z.string().optional(),
    work_history_id: z.string().optional(),
    certificate_id: z.string().optional(),
    /** How many hours a week a proposal may offer. Only on the entry about availability. */
    weekly_hours: z.strictObject({ min: z.number().positive(), max: z.number().positive() }).optional(),
    /** Public pages that a letter may link to, such as a repository. */
    links: z.array(z.url()).optional(),
  }),
);
export type Evidence = z.infer<typeof EvidenceSchema>[number];
export type WeeklyHours = NonNullable<Evidence['weekly_hours']>;

/** The most highlights that Upwork attaches to a proposal. */
const MAX_HIGHLIGHTS = 4;

/** The Upwork highlights among the chosen evidence, as they go to the client. Evidence without one cannot be attached. */
export const attachable = (evidence: Evidence[], ids: string[]): Evidence[] =>
  evidence.filter((e) => ids.includes(e.id) && (e.portfolio_project_id ?? e.work_history_id ?? e.certificate_id)).slice(0, MAX_HIGHLIGHTS);

interface Content {
  triage: string;
  assess: string;
  write: string;
  advise: string;
  reply: string;
  evidence: Evidence[];
  evidenceIds: Set<string>;
}

const FOLDERS = ['config', 'policy', 'background', 'voice', 'strategies'];

/** Changes whenever a file that the service reads changes. */
export function fingerprint(privateDir: string): string {
  const files = FOLDERS.map((f) => join(privateDir, f))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => readdirSync(dir).sort().map((name) => join(dir, name)));
  return createHash('sha256').update(files.map((f) => `${f} ${statSync(f).mtimeMs} ${statSync(f).size}`).join('\n')).digest('hex');
}

/**
 * Policy prose, evidence, documents about Chris and strategies from the private repository.
 * A failed reload keeps the last good version.
 */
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
    const evidence = readYaml(join(this.dir, 'policy/evidence.yaml'), EvidenceSchema);
    const background = this.documents('background');
    const evidenceIds = new Set([...evidence.map((e) => e.id), ...background.map((d) => d.id)]);
    if (evidenceIds.size !== evidence.length + background.length) throw new Error('a background document has the same ID as an entry of the evidence register');
    const shared = [
      read('profile.md'),
      `# Evidence register\n\n${evidenceText}`,
      ...background.map((d) => `# Background document, evidence ID "${d.id}"\n\n${d.text}`),
    ];
    const voice = this.documents('voice').map((d) => `# Voice: ${d.id}\n\n${d.text}`);
    this.content = {
      triage: [read('profile.md'), read('triage.md')].join('\n\n'),
      assess: [...shared, read('qualification.md'), read('commercial.md')].join('\n\n'),
      write: [...shared, read('commercial.md'), read('writing.md'), ...voice].join('\n\n'),
      advise: [read('profile.md'), read('monitoring.md'), UPWORK_RULES].join('\n\n'),
      reply: [...shared, read('commercial.md'), read('client_messages.md'), ...voice].join('\n\n'),
      evidence,
      evidenceIds,
    };
    try {
      this.strategies = loadStrategies(this.dir);
      this.strategyProblem = null;
    } catch (error) {
      this.strategyProblem = errorText(error);
    }
  }

  /** The markdown files of a folder. The file name is the document's ID. */
  private documents(folder: string): { id: string; text: string }[] {
    const dir = join(this.dir, folder);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .sort()
      .map((f) => ({ id: f.slice(0, -3), text: readFileSync(join(dir, f), 'utf8').trim() }));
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
  get reply(): string {
    return this.content.reply;
  }
  get evidence(): Evidence[] {
    return this.content.evidence;
  }
  get evidenceIds(): Set<string> {
    return this.content.evidenceIds;
  }

  get weeklyHours(): WeeklyHours | null {
    return this.content.evidence.find((e) => e.weekly_hours)?.weekly_hours ?? null;
  }

  get links(): string[] {
    return this.content.evidence.flatMap((e) => e.links ?? []);
  }

  /** Upwork highlight parameters for the chosen evidence, at most four in total. */
  highlights(ids: string[]): Record<string, string[]> {
    const params: Record<string, string[]> = { portfolio_project_ids: [], work_history_ids: [], certificate_ids: [] };
    for (const e of attachable(this.content.evidence, ids)) {
      if (e.portfolio_project_id) params.portfolio_project_ids.push(e.portfolio_project_id);
      else if (e.work_history_id) params.work_history_ids.push(e.work_history_id);
      else if (e.certificate_id) params.certificate_ids.push(e.certificate_id);
    }
    return Object.fromEntries(Object.entries(params).filter(([, v]) => v.length > 0));
  }
}
