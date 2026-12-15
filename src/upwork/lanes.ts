export type Lane = 'interactive' | 'discovery' | 'detail' | 'account';

export interface LaneLimits {
  max_calls_per_minute: number;
  background_calls_per_minute: number;
  detail_calls_per_minute: number;
}

const WINDOW_MS = 60_000;
const MAX_PAUSE_MS = 3 * 60_000;

/**
 * Keeps all Upwork calls inside one budget and always leaves room for the user's own actions:
 * background lanes share a smaller budget and stop completely while an interactive action runs.
 */
export class LaneGate {
  private calls: { at: number; lane: Lane }[] = [];
  private readonly cooldownUntil = new Map<Lane, number>();
  private readonly strikes = new Map<Lane, number>();
  private interactiveActions = 0;
  private pausedUntil = 0;
  private readonly limits: () => LaneLimits;
  private readonly now: () => number;

  constructor(limits: () => LaneLimits, now: () => number = Date.now) {
    this.limits = limits;
    this.now = now;
  }

  /** Milliseconds to wait before this lane may call; 0 means go. */
  delay(lane: Lane): number {
    const now = this.now();
    this.calls = this.calls.filter((c) => now - c.at < WINDOW_MS);
    const limits = this.limits();
    const background = this.calls.filter((c) => c.lane !== 'interactive');
    const waits = [this.windowWait(this.calls, limits.max_calls_per_minute, now), (this.cooldownUntil.get(lane) ?? 0) - now];
    if (lane !== 'interactive') {
      if (this.interactiveActions > 0) waits.push(this.pausedUntil - now);
      waits.push(this.windowWait(background, limits.background_calls_per_minute, now));
      if (lane === 'detail') {
        waits.push(this.windowWait(background.filter((c) => c.lane === 'detail'), limits.detail_calls_per_minute, now));
      }
    }
    return Math.max(0, ...waits);
  }

  private windowWait(calls: { at: number }[], limit: number, now: number): number {
    return calls.length < limit ? 0 : calls[calls.length - limit].at + WINDOW_MS - now;
  }

  async acquire(lane: Lane): Promise<void> {
    for (let wait = this.delay(lane); wait > 0; wait = this.delay(lane)) {
      await new Promise((r) => setTimeout(r, Math.min(wait, 1000)));
    }
    this.record(lane);
  }

  record(lane: Lane): void {
    this.calls.push({ at: this.now(), lane });
  }

  /** Runs one user action while every background lane is paused (for at most three minutes). */
  async interactive<T>(action: () => Promise<T>): Promise<T> {
    this.interactiveActions++;
    this.pausedUntil = this.now() + MAX_PAUSE_MS;
    try {
      return await action();
    } finally {
      this.interactiveActions--;
    }
  }

  /** Backs off one lane after a throttle: the stated time, or one minute doubling to eight. */
  throttled(lane: Lane, statedMs?: number): number {
    const strikes = (this.strikes.get(lane) ?? 0) + 1;
    this.strikes.set(lane, strikes);
    const wait = strikes >= 6 && lane !== 'interactive' ? 60 * WINDOW_MS : Math.max(statedMs ?? 0, Math.min(2 ** (strikes - 1), 8) * WINDOW_MS);
    this.cooldownUntil.set(lane, this.now() + wait);
    return wait;
  }

  cooldownLeft(lane: Lane): number {
    return Math.max(0, (this.cooldownUntil.get(lane) ?? 0) - this.now());
  }

  succeeded(lane: Lane): void {
    this.strikes.delete(lane);
  }
}
