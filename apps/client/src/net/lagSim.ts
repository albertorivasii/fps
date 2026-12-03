// Dev latency/jitter simulator (`?lag=100&jitter=20`). `lag` is the added round trip in ms, split
// evenly between the two directions; `jitter` is +/- ms per message. Delivery order is preserved
// per direction, like TCP (a late message holds back the ones behind it).

export interface LagConfig {
  /** Added round-trip time, ms. */
  lagMs: number;
  /** Per-message random variation, +/- ms (applied per direction). */
  jitterMs: number;
}

export const NO_LAG: LagConfig = { lagMs: 0, jitterMs: 0 };

export function parseLagParams(params: URLSearchParams): LagConfig {
  const num = (k: string) => {
    const v = Number(params.get(k));
    return Number.isFinite(v) && v > 0 ? Math.min(v, 2000) : 0;
  };
  return { lagMs: num('lag'), jitterMs: num('jitter') };
}

export const isLagged = (c: LagConfig): boolean => c.lagMs > 0 || c.jitterMs > 0;

/** One direction of a simulated link. */
export class DelayLine {
  private lastDelivery = -Infinity;

  constructor(
    private readonly config: LagConfig,
    private readonly random: () => number = Math.random,
  ) {}

  /** When a message sent at `now` (ms) is delivered. Never earlier than the previous message. */
  deliveryTime(now: number): number {
    const oneWay = this.config.lagMs / 2;
    const jitter = this.config.jitterMs * (this.random() * 2 - 1);
    const t = Math.max(now + Math.max(0, oneWay + jitter), this.lastDelivery);
    this.lastDelivery = t;
    return t;
  }

  /** Runs `fn` after the simulated delay (immediately when there's no lag configured). */
  schedule(now: number, fn: () => void): void {
    if (!isLagged(this.config)) {
      fn();
      return;
    }
    const t = this.deliveryTime(now);
    setTimeout(fn, Math.max(0, t - now));
  }
}
