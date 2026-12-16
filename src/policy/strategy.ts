import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { PROPOSALS_TIERS, type ProposalsTier } from '../upwork/parse.ts';

export const CATEGORIES = [
  'aws', 'terraform', 'architecture', 'fractional_cto', 'saas_engineering', 'modernization', 'assessment', 'code_review',
  'security', 'identity', 'payments', 'integrations', 'ai_engineering', 'ai_stabilization', 'other',
] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * When Connects may be spent on a boost: not at all, or once the client is seen working through the proposals.
 * Never with the proposal itself: a boost in the top four is charged even when the client never looks at the job again.
 */
export const BOOST_TIMINGS = ['never', 'when_client_active'] as const;
export type BoostTiming = (typeof BOOST_TIMINGS)[number];

export const StrategySchema = z.strictObject({
  type: z.literal('strategy'),
  id: z.string().regex(/^[a-z0-9_]+$/),
  name: z.string(),
  status: z.enum(['active', 'retired']),
  revision: z.number().int().positive(),
  default: z.boolean(),
  applies_when: z.strictObject({
    contract_types: z.array(z.enum(['hourly', 'fixed'])),
    categories: z.union([z.literal('any'), z.array(z.enum(CATEGORIES))]),
    proposals_tiers: z.union([z.literal('any'), z.array(z.enum(PROPOSALS_TIERS))]),
    invitation: z.enum(['any', 'only', 'never']),
  }),
  pricing: z.strictObject({
    model: z.enum(['hourly', 'fixed', 'milestones', 'paid_discovery']),
    min_rate: z.number().positive(),
    max_rate: z.number().positive(),
  }),
  bidding: z.strictObject({ boost: z.enum(BOOST_TIMINGS), share_of_ceiling: z.number().min(0).max(1) }),
});

export interface Strategy extends z.infer<typeof StrategySchema> {
  body: string;
  hash: string;
}

export function parseStrategy(text: string): Strategy {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error('missing YAML front matter');
  return {
    ...StrategySchema.parse(parse(match[1])),
    body: match[2].trim(),
    hash: createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex').slice(0, 16),
  };
}

/** Loads every strategy file, or throws with all problems, so a bad edit never replaces a good catalog. */
export function loadStrategies(privateDir: string): Strategy[] {
  const dir = join(privateDir, 'strategies');
  const problems: string[] = [];
  const strategies: Strategy[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
    try {
      const strategy = parseStrategy(readFileSync(join(dir, file), 'utf8'));
      if (`${strategy.id}.md` !== file) throw new Error(`id "${strategy.id}" does not match the file name`);
      strategies.push(strategy);
    } catch (error) {
      problems.push(`${file}: ${error instanceof Error ? error.message : error}`);
    }
  }
  const active = strategies.filter((s) => s.status === 'active');
  if (active.filter((s) => s.default).length !== 1) problems.push('exactly one active strategy must have default: true');
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return active;
}

export interface StrategyJob {
  contract_type: 'hourly' | 'fixed';
  categories: readonly string[];
  proposals_tier: ProposalsTier | null;
  invited: boolean;
}

/** Active strategies whose conditions fit the job; the default one when none does (STRAT-001, STRAT-002). */
export function applicable(strategies: Strategy[], job: StrategyJob): Strategy[] {
  const fits = strategies.filter(({ applies_when: w }) => {
    const tier = job.proposals_tier;
    return (
      w.contract_types.includes(job.contract_type) &&
      (w.categories === 'any' || w.categories.some((c) => job.categories.includes(c))) &&
      (w.proposals_tiers === 'any' || tier === null || w.proposals_tiers.includes(tier)) &&
      (w.invitation === 'any' || (w.invitation === 'only') === job.invited)
    );
  });
  return fits.length > 0 ? fits : strategies.filter((s) => s.default);
}
