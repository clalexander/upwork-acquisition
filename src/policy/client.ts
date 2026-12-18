import type { Settings } from '../settings.ts';
import { usd } from '../text.ts';
import type { JobSummary } from '../upwork/parse.ts';

/** What Upwork's search says about a client. */
export type Client = JobSummary['client'];

const key = (country: string): string => country.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase();

/** Whether the client's country is one where clients usually look for lower rates (`policy.client.lower_rate_countries`). */
export function inLowerRateCountry({ country }: Client, policy: Settings['policy']): boolean {
  return country !== null && policy.client.lower_rate_countries.some((c) => key(c) === key(country));
}

/**
 * What the client has spent on Upwork. Upwork leaves the sum out rather than saying 0, so a count of posted jobs without
 * a sum means nothing spent; null when the search says nothing about the client, or names hires without a sum.
 */
export function spentOf(c: Client): number | null {
  if (c.total_spent !== null) return c.total_spent;
  return c.total_posted_jobs !== null && !c.total_hires ? 0 : null;
}

/** A client who has neither spent nor hired on Upwork. The card says so (DEC-077). */
export const isNewClient = (c: Client): boolean => spentOf(c) === 0 && !c.total_hires;

/**
 * A new client who may well be real: payment verified, few jobs posted, and not in a country where clients usually pay less. No
 * spending to compare the job with is then no reason against them (Chris, DEC-077).
 */
function maybeReal(c: Client, policy: Settings['policy']): boolean {
  return isNewClient(c) && c.verified === true && (c.total_posted_jobs ?? 0) <= policy.client.new_max_jobs && !inLowerRateCountry(c, policy);
}

/** A client in such a country whose payment is not verified is always skipped (Chris, DEC-077). */
export function clientGate(c: Client, policy: Settings['policy']): string | null {
  return c.verified === false && inLowerRateCountry(c, policy) ? 'client in a region that usually pays less, with payment not verified' : null;
}

/**
 * The most that code lets the client be rated, and why, or null when Claude's rating stands (DEC-077). A job worth many
 * times what the client has spent holds the rating at 1, or at 0 when the client has spent nothing; a country where
 * clients usually pay less holds it at 3, unless the budget pays at least the floor.
 */
export function clientCap(c: Client, worth: number, paysFloor: boolean, policy: Settings['policy']): { rating: number; why: string } | null {
  const spent = spentOf(c);
  if (spent !== null && worth > 0 && worth > policy.client.spend_multiple * spent && !maybeReal(c, policy)) {
    const about = `The job is worth about ${usd(Math.round(worth))}`;
    if (spent > 0) return { rating: 1, why: `${about}, ${Math.floor(worth / spent)} times the ${usd(Math.round(spent))} the client has spent on Upwork.` };
    const posted = c.total_posted_jobs ? `has posted ${c.total_posted_jobs} jobs and ` : '';
    return { rating: 0, why: `${about}, and the client ${posted}has spent nothing on Upwork${c.verified === true ? '' : ', without verified payment'}.` };
  }
  if (inLowerRateCountry(c, policy) && !paysFloor) return { rating: 3, why: `Clients in ${c.country} usually look for lower rates, and the budget does not show yours.` };
  return null;
}
