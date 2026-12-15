/** What Claude has cost, next to what it may cost. */
export interface Spending {
  today: number;
  /** Where background work stops today. */
  today_limit: number;
  month: number;
  month_budget: number;
}

/** Share of today's limit from which Chris is told. */
const WARN_FROM = 0.8;

/**
 * Today may cost up to twice an even share of what is left of the month. A busy day has room, what a quiet day
 * leaves is not lost, and the month never costs more than its budget.
 */
export function todaysLimit(monthBudget: number, spentBeforeToday: number, daysLeft: number): number {
  const left = Math.max(0, monthBudget - spentBeforeToday);
  return Math.min(left, (2 * left) / daysLeft);
}

/** Days of the month that are left, today included, for a date like 2026-12-15. */
export function daysLeftInMonth(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate() - day + 1;
}

export const nearLimit = (s: Spending): boolean => s.today >= WARN_FROM * s.today_limit;
