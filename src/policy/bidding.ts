import type { Settings } from '../settings.ts';

/** The auction as an official preview shows it. */
export interface LiveBoost {
  available: boolean;
  /** The highest bids. Fewer than there are places means that a place is still free. */
  current_top_bids?: (number | { connects?: number })[];
  top_slots?: number;
  min_boost_connects?: number;
  recommended_connects?: number;
  max_boost_connects?: number;
  your_balance?: number;
}

export interface Bid {
  connects: number;
  /** The place it takes, 1 being the top; null when Upwork named a price without the bids. */
  place: number | null;
}

const PLACES = ['first', 'second', 'third', 'fourth'];
export const placeName = (place: number | null): string => (place === null ? 'a boosted' : (PLACES[place - 1] ?? `number ${place}`));

export const topBids = (boost: LiveBoost): number[] =>
  (boost.current_top_bids ?? []).map((b) => Number(typeof b === 'object' ? b.connects : b)).filter(Number.isFinite).sort((a, b) => b - a);

/** The bids that hold the places. A free place counts as one under the smallest bid that Upwork allows. */
function beatable(boost: LiveBoost): number[] {
  const slots = boost.top_slots ?? PLACES.length;
  const bids = topBids(boost).slice(0, slots);
  return [...bids, ...Array<number>(slots - bids.length).fill((boost.min_boost_connects ?? 1) - 1)];
}

/** The place that a bid takes. A tie goes to the bid that was there first. */
export const placeOf = (boost: LiveBoost | null, connects: number): number | null =>
  boost?.current_top_bids ? 1 + beatable(boost).filter((b) => b >= connects).length : null;

/**
 * What to bid when being visible in any boosted place is worth at most `max` Connects (DEC-089). Upwork charges the whole
 * bid and never lets it change, so each place is priced with a cushion over the bid it beats. The cheapest place comes
 * first, and a higher one is taken only while each place up costs no more than a small share of `max`. Null when even the
 * cheapest place costs more than `max`, or when Upwork shows no price.
 */
export function suggestBid(boost: LiveBoost | null, max: number, rules: Settings['boost']['bidding']): Bid | null {
  if (!boost) return null;
  if (!boost.current_top_bids) {
    const price = boost.recommended_connects;
    return price && price <= max ? { connects: price, place: null } : null;
  }
  const prices = new Map<number, number>();
  for (const bid of beatable(boost)) {
    if (bid + 1 > max) continue;
    const connects = Math.min(max, bid + Math.max(rules.cushion_min, Math.ceil(bid * rules.cushion_share)));
    const place = placeOf(boost, connects)!;
    prices.set(place, Math.min(connects, prices.get(place) ?? Infinity));
  }
  const upwards = [...prices].map(([place, connects]) => ({ place, connects })).sort((a, b) => b.place - a.place);
  let best = upwards[0];
  if (!best) return null;
  for (const next of upwards.slice(1)) {
    if (next.connects - best.connects <= rules.place_share * max * (best.place - next.place)) best = next;
  }
  return best;
}

/** The one boost that Chris approved by submitting a proposal. */
export interface AutoBoost {
  /** The most it may cost. Zero means that Chris called it off. */
  max: number;
  approved_at: string;
  /** Null until it was tried. There is one try, because Upwork takes one bid. */
  outcome: { type: 'boosted' | 'refused'; connects: number | null; place: number | null; reason: string | null; at: string } | null;
  /** When the bid was sent, so that a restart in that moment is noticed. */
  sent_at?: string;
  /** Chris has not been told yet what came of it, because it is night. */
  tell: boolean;
}

/** Whether the service still boosts this proposal by itself. */
export const isArmed = (auto: AutoBoost | null): auto is AutoBoost => auto !== null && auto.outcome === null && auto.max > 0;
