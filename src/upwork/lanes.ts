import { untilReset } from './quota.ts';

/** `monitor`: looks at submitted proposals, which keep to the pace of the day (DEC-081). */
export type Lane = 'interactive' | 'discovery' | 'detail' | 'account' | 'monitor';

export interface LaneLimits {
  max_calls_per_minute: number;
  background_calls_per_minute: number;
  detail_calls_per_minute: number;
}

const WINDOW_MS = 60_000;
const MAX_PAUSE_MS = 3 * 60_000;

/**
 * Minutes to wait after the first, second and following refusal in a row. Upwork asks to leave job pages alone for at least
 * an hour when refusals persist; the first two can also come from private jobs.
 */
const BACKOFF: Record<Lane, readonly number[]> = {
  interactive: [1, 2, 4, 8],
  discovery: [1, 2, 4, 8, 8, 60],
  account: [1, 2, 4, 8, 8, 60],
  monitor: [1, 2, 4, 8, 8, 60],
  detail: [1, 2, 60, 120, 240],
};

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

  /** Backs off one lane after a refusal, for longer each time, or for as long as Upwork says. Its daily limits end at midnight UTC. */
  throttled(lane: Lane, statedMs = 0): number {
    this.backOff(lane, (this.strikes.get(lane) ?? 0) + 1, this.now(), statedMs);
    return this.cooldownLeft(lane);
  }

  /** Goes on with the refusals from before a restart, so that a restart does not mean another round of refused calls. */
  restore(lane: Lane, strikes: number, lastAt: number): void {
    if (strikes > 0) this.backOff(lane, strikes, lastAt);
  }

  private backOff(lane: Lane, strikes: number, from: number, statedMs = 0): void {
    this.strikes.set(lane, strikes);
    const steps = BACKOFF[lane];
    const wait = Math.max(statedMs, steps[Math.min(strikes, steps.length) - 1] * WINDOW_MS);
    this.cooldownUntil.set(lane, from + Math.min(wait, untilReset(from)));
  }

  cooldownLeft(lane: Lane): number {
    return Math.max(0, (this.cooldownUntil.get(lane) ?? 0) - this.now());
  }

  succeeded(lane: Lane): void {
    this.strikes.delete(lane);
  }
}
