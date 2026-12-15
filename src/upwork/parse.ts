// Turns Upwork's loosely formatted job rows into one shape. Unknown values stay null.

export const PROPOSALS_TIERS = ['fewer_than_5', '5_to_10', '10_to_15', '15_to_20', '20_to_50', '50_plus'] as const;
export type ProposalsTier = (typeof PROPOSALS_TIERS)[number];

export interface JobSummary {
  id: string;
  url: string;
  title: string;
  description: string;
  published_at: string | null;
  contract_type: 'hourly' | 'fixed' | null;
  budget_min: number | null;
  budget_max: number | null;
  duration: string | null;
  engagement: string | null;
  experience_level: string | null;
  proposals_tier: ProposalsTier | null;
  proposals_count: number | null;
  applied: boolean | null;
  skills: string[];
  activity: Record<string, number> | null;
  client: {
    country: string | null;
    verified: boolean | null;
    rating: number | null;
    total_spent: number | null;
    total_hires: number | null;
    total_posted_jobs: number | null;
  };
}

type Json = Record<string, any>;

export function stripTags(text: unknown): string {
  return String(text ?? '')
    .replace(/<\/?untrusted_participant_content>/g, '')
    .trim();
}

export function cleanUrl(url: string): string {
  return url.split('?')[0];
}

export function numbersIn(text: unknown): number[] {
  return (String(text ?? '').match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replaceAll(',', '')));
}

export function tierOf(tier: unknown, count?: number | null): ProposalsTier | null {
  const n = count ?? (typeof tier === 'string' ? tierFloor(tier) : null);
  if (n === null || n === undefined) return null;
  if (n < 5) return 'fewer_than_5';
  if (n < 10) return '5_to_10';
  if (n < 15) return '10_to_15';
  if (n < 20) return '15_to_20';
  if (n < 50) return '20_to_50';
  return '50_plus';
}

function tierFloor(tier: string): number | null {
  if (/less|fewer/i.test(tier)) return 0;
  return numbersIn(tier)[0] ?? null;
}

const num = (v: unknown): number | null => (typeof v === 'number' ? v : (numbersIn(v)[0] ?? null));

function contractType(value: unknown): JobSummary['contract_type'] {
  if (/hourly/i.test(String(value))) return 'hourly';
  if (/fixed/i.test(String(value))) return 'fixed';
  return null;
}

/** A row from `find_jobs` search or smart_search. */
export function parseRow(row: Json): JobSummary {
  const budget = numbersIn(row.budget);
  const client = row.client ?? {};
  return {
    id: String(row.id),
    url: cleanUrl(row.url ?? `https://www.upwork.com/jobs/~02${row.id}`),
    title: stripTags(row.title),
    description: stripTags(row.description ?? row.description_snippet),
    published_at: row.published_date ?? row.created_date ?? null,
    contract_type: contractType(row.job_type),
    budget_min: budget[0] ?? null,
    budget_max: budget.at(-1) ?? null,
    duration: row.duration ?? null,
    engagement: row.engagement ?? null,
    experience_level: row.experience_level ?? null,
    proposals_tier: tierOf(row.proposals_tier, row.proposal_count),
    proposals_count: row.proposal_count ?? null,
    applied: row.applied ?? null,
    skills: row.skills ?? [],
    activity: row.job_activity ?? null,
    client: {
      country: client.country ?? null,
      verified: client.verification_status ? client.verification_status === 'VERIFIED' : null,
      rating: client.rating ?? null,
      total_spent: num(client.total_spent),
      total_hires: client.total_hires ?? null,
      total_posted_jobs: client.total_posted_jobs ?? null,
    },
  };
}

export interface JobDetail {
  title: string;
  url: string;
  description: string;
  contract_type: JobSummary['contract_type'];
  budget_min: number | null;
  budget_max: number | null;
  open: boolean;
  applied: boolean | null;
  can_apply: boolean | null;
  connects_cost: number | null;
  connects_balance: number | null;
  client_id: string | null;
  /** Everything Upwork returned that helps judgment, without notes, links and trace fields. */
  raw: Json;
}

/** The response of `find_jobs` get. */
export function parseDetail(response: Json): JobDetail {
  const posting = response.data?.marketplaceJobPosting ?? {};
  const terms = posting.contractTerms ?? {};
  const hourly = terms.hourlyContractTerms;
  const fixed = num(terms.fixedPriceContractTerms?.amount?.rawValue);
  const { trace_id, status, plan, ...raw } = response;
  return {
    title: stripTags(posting.content?.title),
    url: cleanUrl(posting.url ?? ''),
    description: stripTags(posting.content?.description),
    contract_type: contractType(terms.contractType),
    budget_min: hourly?.hourlyBudgetMin ?? fixed,
    budget_max: hourly?.hourlyBudgetMax ?? fixed,
    open: (posting.workFlowState?.status ?? 'ACTIVE') === 'ACTIVE',
    applied: response.applied ?? null,
    can_apply: response.can_apply ?? null,
    connects_cost: response.connects_cost ?? null,
    connects_balance: response.connects_balance ?? null,
    client_id: posting.clientCompanyPublic?.id ?? null,
    raw: withoutNoise(raw),
  };
}

function withoutNoise(value: unknown): any {
  if (Array.isArray(value)) return value.map(withoutNoise);
  if (value === null || typeof value !== 'object') return typeof value === 'string' ? stripTags(value) : value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'url')
      .map(([key, v]) => [key, withoutNoise(v)]),
  );
}
