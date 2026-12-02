import { describe, expect, it } from 'vitest';
import { FixedStepLoop } from './loop';
import type { LoopTimers } from './loop';

/** Manual clock: advance() fires due timers, each late by `lateness` ms. */
function fakeTimers(lateness = 0) {
  let now = 0;
  let timer: { at: number; fn: () => void } | null = null;
  const timers: LoopTimers = {
    now: () => now,
    setTimeout: (fn, ms) => (timer = { at: now + ms + lateness, fn }),
    clearTimeout: () => (timer = null),
  };
  const advance = (until: number) => {
    while (timer && timer.at <= until) {
      const t = timer;
      timer = null;
      now = Math.max(now, t.at);
      t.fn();
    }
    now = until;
  };
  const stall = (ms: number) => (now += ms);
  return { timers, advance, stall };
}

describe('FixedStepLoop', () => {
  const tickMs = 1000 / 60;

  it('runs 60 ticks per second', () => {
    const ft = fakeTimers();
    const ticks: number[] = [];
    const loop = new FixedStepLoop((t) => ticks.push(t), { tickMs, timers: ft.timers });
    loop.start();
    ft.advance(1001);
    expect(ticks.length).toBe(61); // ticks 0..60: tick 60 is due at 1000 ms
    expect(ticks.slice(0, 3)).toEqual([0, 1, 2]);
  });

  it('does not drift when every timer fires late', () => {
    const ft = fakeTimers(4); // every wake-up is 4 ms late
    let count = 0;
    const loop = new FixedStepLoop(() => count++, { tickMs, timers: ft.timers });
    loop.start();
    ft.advance(60_000);
    // A naive setTimeout(16.67) loop would run ~60000/20.67 = 2903 ticks.
    expect(count).toBeGreaterThanOrEqual(3600);
    expect(count).toBeLessThanOrEqual(3601);
  });

  it('catches up a short stall, then drops a long backlog', () => {
    const ft = fakeTimers();
    let count = 0;
    const slips: number[] = [];
    const loop = new FixedStepLoop(() => count++, {
      tickMs,
      timers: ft.timers,
      maxCatchUpTicks: 5,
      onSlip: (n) => slips.push(n),
    });
    loop.start();
    ft.advance(100); // ticks 0..6
    const before = count;
    ft.stall(1000); // process frozen for 1 s
    ft.advance(1000 + 100 + 1);
    expect(slips.length).toBe(1);
    expect(count - before).toBeLessThan(20); // didn't run 60 ticks back to back
    expect(loop.tick).toBeGreaterThanOrEqual(66); // tick numbers still track wall time
  });

  it('stops', () => {
    const ft = fakeTimers();
    let count = 0;
    const loop = new FixedStepLoop(() => count++, { tickMs, timers: ft.timers });
    loop.start();
    ft.advance(100);
    loop.stop();
    const c = count;
    ft.advance(1000);
    expect(count).toBe(c);
    expect(loop.isRunning).toBe(false);
  });
});
