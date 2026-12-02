// Fixed-step loop (doc 03): runs onTick at an exact average rate with no drift.
// Tick n is due at origin + n * tickMs (computed, never accumulated), so timer lateness on one
// tick is absorbed by a shorter wait before the next. If the process stalls for longer than
// `maxCatchUpTicks`, the loop drops the backlog and re-anchors instead of spiralling.

export interface LoopTimers {
  /** Monotonic milliseconds. */
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realTimers: LoopTimers = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface FixedStepLoopOptions {
  tickMs: number;
  timers?: LoopTimers;
  /** Max ticks run back to back in one wake-up before the backlog is dropped. */
  maxCatchUpTicks?: number;
  /** Called when ticks were skipped because the process fell too far behind. */
  onSlip?: (skippedTicks: number) => void;
}

export class FixedStepLoop {
  /** Number of ticks run so far; the next tick to run has this number. */
  tick = 0;
  private origin = 0;
  /** Tick number that `origin` corresponds to (changes when the loop re-anchors). */
  private originTick = 0;
  private handle: unknown = null;
  private running = false;
  private readonly timers: LoopTimers;
  private readonly maxCatchUp: number;

  constructor(
    private readonly onTick: (tick: number) => void,
    private readonly opts: FixedStepLoopOptions,
  ) {
    this.timers = opts.timers ?? realTimers;
    this.maxCatchUp = opts.maxCatchUpTicks ?? 5;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** When tick `n` is due, in the timers' clock. */
  dueAt(n: number): number {
    return this.origin + (n - this.originTick) * this.opts.tickMs;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.origin = this.timers.now();
    this.originTick = this.tick;
    this.wake();
  }

  stop(): void {
    this.running = false;
    if (this.handle !== null) this.timers.clearTimeout(this.handle);
    this.handle = null;
  }

  private wake = (): void => {
    this.handle = null;
    if (!this.running) return;
    let ran = 0;
    while (this.running && this.timers.now() >= this.dueAt(this.tick)) {
      if (ran >= this.maxCatchUp) {
        const now = this.timers.now();
        const behind = Math.floor((now - this.dueAt(this.tick)) / this.opts.tickMs) + 1;
        // Skip the backlog without simulating it. Tick numbers still advance so serverTick keeps
        // tracking wall time (clients sync their clock to it); the schedule re-anchors at now.
        this.tick += behind;
        this.originTick = this.tick;
        this.origin = now;
        this.opts.onSlip?.(behind);
        break;
      }
      const t = this.tick++;
      this.onTick(t);
      ran++;
    }
    if (!this.running) return;
    const wait = Math.max(0, this.dueAt(this.tick) - this.timers.now());
    this.handle = this.timers.setTimeout(this.wake, wait);
  };
}
