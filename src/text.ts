/** The words of a text, as whitespace separates them. */
export const wordCount = (s: string): number => s.split(/\s+/).filter(Boolean).length;

export const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
/** Dollars, with cents only below a thousand and only when there are any. */
export const usd = (n: number): string => {
  const digits = Math.abs(n) >= 1000 || Number.isInteger(n) ? 0 : 2;
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
export const capitalized = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
