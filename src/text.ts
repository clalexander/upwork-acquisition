export const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
export const capitalized = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
