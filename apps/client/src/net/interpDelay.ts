// Adaptive interpolation delay (N-1). Rendering remote players a fixed 100 ms behind server time
// only works while snapshots are younger than ~67 ms when they arrive (100 ms minus one 33 ms
// snapshot interval): at 100 ms RTT with jitter the view ran past the newest snapshot and
// extrapolated. So we measure each snapshot's lateness (estimated server time at arrival minus the
// snapshot's time, on the same clock we render with, so clock bias cancels) and keep the delay at
// max(INTERP_DELAY_MS, mean + k*stddev + one snapshot interval), capped at INTERP_DELAY_MAX_MS.
import {
  INTERP_DELAY_GROW_MS_PER_SEC,
  INTERP_DELAY_JITTER_SIGMAS,
  INTERP_DELAY_MAX_MS,
  INTERP_DELAY_MS,
  INTERP_DELAY_SHRINK_MS_PER_SEC,
  INTERP_DELAY_SMOOTHING,
  SNAPSHOT_EVERY_N_TICKS,
  TICK_MS,
} from '@game/shared';
import type { ClockSync } from './clock';

const SNAPSHOT_INTERVAL_MS = SNAPSHOT_EVERY_N_TICKS * TICK_MS;

export class InterpDelay {
  /** Current delay, ms. */
  delayMs = INTERP_DELAY_MS;
  private mean: number | null = null;
  private variance = 0;
  private lastUpdate: number | null = null;

  /** Smoothed snapshot lateness, ms (for the debug overlay). */
  get latenessMs(): number {
    return this.mean ?? 0;
  }

  /** Delay the current statistics ask for. */
  get targetMs(): number {
    if (this.mean === null) return INTERP_DELAY_MS;
    const want =
      this.mean + INTERP_DELAY_JITTER_SIGMAS * Math.sqrt(this.variance) + SNAPSHOT_INTERVAL_MS;
    return Math.min(INTERP_DELAY_MAX_MS, Math.max(INTERP_DELAY_MS, want));
  }

  /** A snapshot for `tick` arrived at `now`. Call after clock.onSnapshot. */
  onSnapshot(tick: number, now: number, clock: ClockSync): void {
    if (!clock.synced) return;
    const late = clock.serverTimeMs(now) - tick * TICK_MS;
    if (this.mean === null) {
      this.mean = late;
      return;
    }
    const a = INTERP_DELAY_SMOOTHING;
    const d = late - this.mean;
    this.mean += a * d;
    this.variance = (1 - a) * (this.variance + a * d * d);
  }

  /** Moves the delay toward the target. Call once per frame. */
  update(now: number): void {
    const dt = this.lastUpdate === null ? 0 : Math.max(0, now - this.lastUpdate) / 1000;
    this.lastUpdate = now;
    const diff = this.targetMs - this.delayMs;
    const rate = diff > 0 ? INTERP_DELAY_GROW_MS_PER_SEC : INTERP_DELAY_SHRINK_MS_PER_SEC;
    const step = rate * dt;
    this.delayMs += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
  }

  /** Fractional server tick to render remote players at. */
  renderTick(clock: ClockSync, now: number): number {
    return (clock.serverTimeMs(now) - this.delayMs) / TICK_MS;
  }
}
