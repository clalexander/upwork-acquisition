import type { Json } from './gateway.ts';

// Turns Upwork's loosely formatted job rows into one shape. Unknown values stay null.

export const PROPOSALS_TIERS = ['fewer_than_5', '5_to_10', '10_to_15', '15_to_20', '20_to_50', '50_plus'] as const;
export type ProposalsTier = (typeof PROPOSALS_TIERS)[number];
export const TIER_FLOORS: Record<ProposalsTier, number> = { fewer_than_5: 0, '5_to_10': 5, '10_to_15': 10, '15_to_20': 15, '20_to_50': 20, '50_plus': 50 };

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


export function stripTags(text: unknown): string {
  return String(text ?? '')
    .replace(/<\/?untrusted_participant_content>/g, '')
    .trim();
}

export const jobUrl = (id: string): string => `https://www.upwork.com/jobs/~02${id}`;
/** All proposals, and the invitations that wait for an answer. */
export const PROPOSALS_URL = 'https://www.upwork.com/nx/proposals/';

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
    url: cleanUrl(row.url ?? jobUrl(row.id)),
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

export interface JobActivity {
  invites_sent: number | null;
  interviewing: number | null;
  offered: number | null;
  hired: number | null;
}

function activityOf(posting: Json): JobActivity {
  const a = posting.activityStat?.jobActivity ?? {};
  return {
    invites_sent: a.invitesSent ?? null,
    interviewing: a.totalInvitedToInterview ?? null,
    offered: a.totalOffered ?? null,
    hired: a.totalHired ?? null,
  };
}

/** Amounts other freelancers bid. Upwork gives no unit, so they are never shown as hourly or total. */
export interface BidStats {
  min: number | null;
  average: number | null;
  max: number | null;
}

export interface ClientRecord {
  timezone: string | null;
  feedback_count: number | null;
  hire_rate_percent: number | null;
  jobs_posted: number | null;
  open_jobs: number | null;
  contracts_total: number | null;
  contracts_active: number | null;
}

function bidsOf(posting: Json): BidStats | null {
  const b = posting.activityStat?.applicationsBidStats;
  const [min, average, max] = [num(b?.minRateBid?.rawValue), num(b?.avgRateBid?.rawValue), num(b?.maxRateBid?.rawValue)];
  return max ? { min, average, max } : null;
}

function clientOf(response: Json, posting: Json): ClientRecord {
  const r = response.client_record ?? {};
  return {
    timezone: posting.clientCompanyPublic?.timezone ?? null,
    feedback_count: r.feedback_count ?? null,
    hire_rate_percent: r.hire_rate_percent ?? null,
    jobs_posted: r.jobs_posted ?? null,
    open_jobs: r.open_jobs ?? null,
    contracts_total: r.contracts_total ?? null,
    contracts_active: r.contracts_active ?? null,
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
  activity: JobActivity;
  bids: BidStats | null;
  client: ClientRecord;
  applied: boolean | null;
  can_apply: boolean | null;
  connects_cost: number | null;
  connects_balance: number | null;
  client_id: string | null;
  screening_questions: string[];
  /** Everything Upwork returned that helps judgment, without notes, links and trace fields. */
  raw: Json;
}

/** The response of `find_jobs` get. */
export function parseDetail(response: Json): JobDetail {
  const posting = response.data?.marketplaceJobPosting ?? {};
  const terms = posting.contractTerms ?? {};
  const hourly = terms.hourlyContractTerms;
  const fixed = num(terms.fixedPriceContractTerms?.amount?.rawValue);
  const { trace_id, status, plan, screening_questions, ...raw } = response;
  return {
    title: stripTags(posting.content?.title),
    url: cleanUrl(posting.url ?? ''),
    description: stripTags(posting.content?.description),
    contract_type: contractType(terms.contractType),
    budget_min: hourly?.hourlyBudgetMin ?? fixed,
    budget_max: hourly?.hourlyBudgetMax ?? fixed,
    open: (posting.workFlowState?.status ?? 'ACTIVE') === 'ACTIVE',
    activity: activityOf(posting),
    bids: bidsOf(posting),
    client: clientOf(response, posting),
    applied: response.applied ?? null,
    can_apply: response.can_apply ?? null,
    connects_cost: response.connects_cost ?? null,
    connects_balance: response.connects_balance ?? null,
    client_id: posting.clientCompanyPublic?.id ?? null,
    screening_questions: (response.screening_questions ?? []).map((q: unknown) => stripTags(typeof q === 'string' ? q : (q as Json).question)),
    raw: withoutNoise(raw),
  };
}

/** A stored `get` response without the title and description, which are kept separately, and without download links. */
export function withoutText(raw: Json): Json {
  const { content, ...posting } = raw.data?.marketplaceJobPosting ?? {};
  const attachments = Array.isArray(raw.attachments) ? raw.attachments.map((a: Json) => a.fileName) : raw.attachments;
  return { ...raw, data: { ...raw.data, marketplaceJobPosting: posting }, attachments };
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

/** Everything the service tracks about a submitted proposal and its job. Unknown values stay null. */
export interface ProposalState {
  status: string;
  viewed: boolean | null;
  proposals_total: number | null;
  proposals_opened: number | null;
  shortlisted: number | null;
  messaged: number | null;
  invites_sent: number | null;
  interviewing: number | null;
  offered: number | null;
  hired: number | null;
  job_open: boolean | null;
  /** When Upwork last recalculated its client-activity numbers. */
  computed_at: string | null;
}

export const proposalStatus = (node: Json): string => String(node.status?.status_label ?? node.status?.status ?? 'unknown');

/** The response of `list_freelancer_proposals` get, with what is known about the job. */
export function parseProposal(response: Json, job: JobDetail | null): ProposalState {
  const node = response.data?.vendorProposal ?? {};
  const insights = response.insights ?? {};
  return {
    status: proposalStatus(node),
    viewed: node.viewedByClient ?? null,
    proposals_total: insights.proposals_total ?? null,
    proposals_opened: insights.proposals_opened ?? null,
    shortlisted: insights.shortlisted ?? null,
    messaged: insights.messaged ?? null,
    invites_sent: job?.activity?.invites_sent ?? null,
    interviewing: job?.activity?.interviewing ?? null,
    offered: job?.activity?.offered ?? null,
    hired: job?.activity?.hired ?? null,
    job_open: job?.open ?? null,
    computed_at: insights.computed_at ?? null,
  };
}

/** A conversation on Upwork, as it stands in the list. */
export interface Room {
  id: string;
  type: string | null;
  name: string;
  /** Changes with every new message. */
  mark: string;
  last_activity: Date;
}

/** One message of a conversation. Upwork's own notes, such as about a changed contract, have the author `system`, and what this service sent on its own has `assistant`. */
export interface RoomMessage {
  id: string;
  at: string;
  author: 'chris' | 'client' | 'freelancer' | 'system' | 'assistant';
  name: string | null;
  text: string;
}

export const parseRooms = (response: Json): Room[] =>
  ((response.data?.rooms ?? []) as Json[]).map((r) => ({
    id: String(r.id),
    type: r.roomType ?? null,
    name: stripTags(r.roomName),
    mark: `${r.lastActivity ?? ''}|${r.latestStory?.id ?? ''}`,
    last_activity: new Date(Number(r.lastActivity) || Date.parse(r.latestStory?.createdDateTime) || 0),
  }));

/** The messages of a room, oldest first. */
export const parseRoomMessages = (response: Json): RoomMessage[] =>
  ((response.data?.roomStories?.edges ?? []) as Json[])
    .map(({ node }): RoomMessage => ({
      id: String(node.id),
      at: new Date(node.createdDateTime).toISOString(),
      author: node.from_self ? 'chris' : !node.from ? 'system' : node.from_side === 'client' ? 'client' : 'freelancer',
      name: node.from ? stripTags(node.from) : null,
      text: stripTags(node.message),
    }))
    .reverse();

export const roomUrl = (roomId: string): string => `https://www.upwork.com/ab/messages/rooms/${roomId}`;

/** Upwork's numbers for jobs and proposals count milliseconds since this moment in their upper bits. */
const ID_EPOCH = 1_288_834_974_657;

/**
 * When a job was created, read from its number; null when that gives no sensible date. Checked against 592 jobs with a known
 * posting time: half of them went online within seconds, nearly all within three hours.
 */
export function createdAt(id: string, now = Date.now()): Date | null {
  if (!/^\d{18,20}$/.test(id)) return null;
  const at = Number(BigInt(id) >> 22n) + ID_EPOCH;
  return at > Date.UTC(2020, 0) && at <= now ? new Date(at) : null;
}
