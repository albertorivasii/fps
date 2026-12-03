// Clock sync (doc 03): estimates the server's tick clock from Ping/Pong round trips, so the client
// knows which server tick it is "now" (for prediction) and which tick it is showing remote players at
// (`renderTick` on inputs, for lag compensation). All times are client `performance.now()` ms.
import { INTERP_DELAY_MS, TICK_MS } from '@game/shared';

interface Sample {
  rtt: number;
  /** serverTimeMs - localTimeMs at the moment of the sample. */
  offset: number;
}

/** Offset estimates are taken from the lowest-RTT pong among the last this many. */
const WINDOW = 8;
/** Larger disagreements than this jump straight to the new estimate. */
const JUMP_MS = 250;
/** Otherwise the offset slews toward the estimate at this rate (ms per second), keeping time smooth. */
const SLEW_MS_PER_SEC = 20;

export class ClockSync {
  private samples: Sample[] = [];
  private offset: number | null = null;
  private target: number | null = null;
  private lastUpdate = 0;
  /** Smoothed round-trip time, ms. */
  rtt = 0;

  get synced(): boolean {
    return this.offset !== null;
  }

  /** Rough first estimate from Welcome (no RTT known yet). */
  initFromWelcome(serverTick: number, now: number): void {
    if (this.offset !== null) return;
    this.offset = this.target = serverTick * TICK_MS - now;
    this.lastUpdate = now;
  }

  /** A pong: `sentAt` = our ping's clientTime, `serverTick` = server tick when it replied. */
  onPong(sentAt: number, serverTick: number, now: number): void {
    const rtt = Math.max(0, now - sentAt);
    this.rtt = this.samples.length === 0 ? rtt : this.rtt * 0.8 + rtt * 0.2;
    // The server replied roughly half a round trip ago.
    this.samples.push({ rtt, offset: serverTick * TICK_MS + rtt / 2 - now });
    if (this.samples.length > WINDOW) this.samples.shift();
    let best = this.samples[0]!;
    // Lowest RTT wins; on ties the newest sample (the clocks drift slowly).
    for (const s of this.samples) if (s.rtt <= best.rtt) best = s;
    this.setTarget(best.offset, now);
  }

  /**
   * A snapshot for `tick` arrived at `now`. A snapshot can't come from the future, so if our
   * estimate says the server hasn't reached `tick` yet, the estimate is behind: move it forward.
   */
  onSnapshot(tick: number, now: number): void {
    const minOffset = tick * TICK_MS - now;
    if (this.offset === null) {
      this.offset = this.target = minOffset;
      this.lastUpdate = now;
    } else if (this.offset < minOffset) {
      this.offset = minOffset;
      if (this.target === null || this.target < minOffset) this.target = minOffset;
    }
  }

  private setTarget(offset: number, now: number): void {
    this.target = offset;
    if (this.offset === null || Math.abs(offset - this.offset) > JUMP_MS) {
      this.offset = offset;
      this.lastUpdate = now;
    }
  }

  /** Advances the slew. Call once per frame. */
  update(now: number): void {
    if (this.offset === null || this.target === null) return;
    const dt = Math.max(0, now - this.lastUpdate) / 1000;
    this.lastUpdate = now;
    const diff = this.target - this.offset;
    const step = SLEW_MS_PER_SEC * dt;
    this.offset += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
  }

  /** Estimated server time (ms since server tick 0). */
  serverTimeMs(now: number): number {
    return now + (this.offset ?? 0);
  }

  /** Estimated current server tick (fractional). */
  serverTick(now: number): number {
    return this.serverTimeMs(now) / TICK_MS;
  }

  /** The (fractional) server tick remote players are rendered at: now - INTERP_DELAY_MS. */
  renderTick(now: number): number {
    return (this.serverTimeMs(now) - INTERP_DELAY_MS) / TICK_MS;
  }

  /** The tick at which an input sent now will roughly be processed: server now + one-way trip. */
  predictedArrivalTick(now: number): number {
    return (this.serverTimeMs(now) + this.rtt / 2) / TICK_MS;
  }
}
