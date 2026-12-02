// Per-player input queue (doc 03): inputs are deduplicated (each packet repeats the last 2),
// consumed in seq order, at most MAX_INPUTS_PER_TICK per tick, and sanitized on the way in.
import { BUTTONS_MASK, LOOK } from '@game/shared';
import type { InputCmd } from '@game/shared';

/** About 0.5 s of inputs. Beyond this the oldest are dropped (and acknowledged) to bound latency. */
export const INPUT_QUEUE_MAX = 30;

const MAX_PITCH = (LOOK.maxPitchDeg * Math.PI) / 180;
const TWO_PI = Math.PI * 2;

/** Masks unknown buttons, clamps pitch to +/-89 deg, wraps yaw into [-pi, pi). Returns a copy. */
export function sanitizeInput(c: InputCmd): InputCmd {
  const yaw = Number.isFinite(c.yaw) ? c.yaw - TWO_PI * Math.floor((c.yaw + Math.PI) / TWO_PI) : 0;
  const pitch = Number.isFinite(c.pitch) ? Math.max(-MAX_PITCH, Math.min(MAX_PITCH, c.pitch)) : 0;
  const axis = (v: number) =>
    Number.isFinite(v) ? Math.max(-127, Math.min(127, Math.round(v))) : 0;
  return {
    seq: c.seq >>> 0,
    renderTick: c.renderTick >>> 0,
    buttons: c.buttons & BUTTONS_MASK,
    yaw,
    pitch,
    moveX: axis(c.moveX),
    moveZ: axis(c.moveZ),
  };
}

export class InputQueue {
  private pending: InputCmd[] = [];
  private processed = -1;

  constructor(private readonly max = INPUT_QUEUE_MAX) {}

  /** Highest seq consumed (or dropped as stale). 0 until the first input; goes in snapshots. */
  get lastProcessedSeq(): number {
    return Math.max(0, this.processed);
  }

  get size(): number {
    return this.pending.length;
  }

  /** Adds inputs from one packet. Duplicates and already-processed seqs are ignored. */
  push(inputs: readonly InputCmd[]): number {
    let added = 0;
    for (const raw of inputs) {
      const c = sanitizeInput(raw);
      if (c.seq <= this.processed) continue;
      // Binary search for the insert point; packets usually arrive in order, so this is the end.
      let lo = 0;
      let hi = this.pending.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (this.pending[mid]!.seq < c.seq) lo = mid + 1;
        else hi = mid;
      }
      if (this.pending[lo]?.seq === c.seq) continue;
      this.pending.splice(lo, 0, c);
      added++;
    }
    if (this.pending.length > this.max) {
      const dropped = this.pending.splice(0, this.pending.length - this.max);
      this.processed = dropped[dropped.length - 1]!.seq;
    }
    return added;
  }

  /** Removes and returns up to `n` of the oldest inputs, in seq order. */
  take(n: number): InputCmd[] {
    const out = this.pending.splice(0, n);
    if (out.length > 0) this.processed = out[out.length - 1]!.seq;
    return out;
  }

  clear(): void {
    this.pending = [];
  }
}
