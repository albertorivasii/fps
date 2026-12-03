// N-1: remote interpolation must not run past the newest snapshot under lag + jitter.
// Deterministic virtual-time model of the real pieces: server ticks with snapshots every 2nd tick
// (sent slightly late, like a setTimeout loop), one DelayLine per direction (snapshots and pongs
// share the down line, as in GameSocket), ClockSync fed by a ping burst then 1/s pings, and
// SnapshotBuffer sampled once per client frame. Messages are handled at frame boundaries (the main
// thread is busy rendering), as in the browser.
import { describe, expect, it } from 'vitest';
import {
  INTERP_DELAY_MAX_MS,
  INTERP_DELAY_MS,
  SNAPSHOT_EVERY_N_TICKS,
  TICK_MS,
} from '@game/shared';
import { ClockSync } from './clock';
import { InterpDelay } from './interpDelay';
import { DelayLine } from './lagSim';
import { SnapshotBuffer } from './snapshotBuffer';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Msg =
  | { at: number; kind: 'snap'; tick: number }
  | { at: number; kind: 'pong'; sent: number; tick: number };

function simulate(o: {
  lagMs: number;
  jitterMs: number;
  fps: number;
  seed: number;
  adaptive: boolean;
}) {
  const rand = rng(o.seed);
  const link = { lagMs: o.lagMs, jitterMs: o.jitterMs };
  const up = new DelayLine(link, rand);
  const down = new DelayLine(link, rand);
  const OFF = 50_000; // the server clock started this long before the client's
  const END = 60_000;

  // Everything the server sends, in send order, through one down line.
  const sends: { at: number; m: Msg }[] = [];
  for (let tick = Math.ceil(OFF / TICK_MS); tick * TICK_MS - OFF < END; tick++) {
    if (tick % SNAPSHOT_EVERY_N_TICKS !== 0) continue;
    const at = tick * TICK_MS - OFF + rand() * 3;
    if (at >= 0) sends.push({ at, m: { at: 0, kind: 'snap', tick } });
  }
  const pings = [0, 100, 200, 300];
  for (let t = 1000; t < END; t += 1000) pings.push(t);
  for (const sent of pings) {
    const atServer = up.deliveryTime(sent);
    const tick = Math.floor((atServer + OFF) / TICK_MS);
    sends.push({ at: atServer, m: { at: 0, kind: 'pong', sent, tick } });
  }
  sends.sort((a, b) => a.at - b.at);
  const inbox = sends.map((s) => ({ ...s.m, at: down.deliveryTime(s.at) }));

  const clock = new ClockSync();
  const delay = new InterpDelay();
  const buf = new SnapshotBuffer();
  let qi = 0;
  let frames = 0;
  let extrap = 0;
  let maxOverMs = 0;
  for (let now = 0; now < END; now += 1000 / o.fps) {
    while (qi < inbox.length && inbox[qi]!.at <= now) {
      const m = inbox[qi++]!;
      if (m.kind === 'pong') clock.onPong(m.sent, m.tick, now);
      else {
        clock.onSnapshot(m.tick, now);
        delay.onSnapshot(m.tick, now, clock);
        buf.push({ tick: m.tick, lastProcessedSeq: 0, players: [], drops: [] });
      }
    }
    clock.update(now);
    delay.update(now);
    if (now < 3000 || !clock.synced || buf.size < 2) continue; // warm-up
    const rt = o.adaptive ? delay.renderTick(clock, now) : clock.renderTick(now);
    frames++;
    const over = (rt - buf.newest!.tick) * TICK_MS;
    if (over > 0) {
      extrap++;
      maxOverMs = Math.max(maxOverMs, over);
    }
  }
  return { extrapFrac: extrap / frames, maxOverMs, delayMs: delay.delayMs };
}

const SEEDS = [1, 2, 3, 4, 5];
const worst = (o: { lagMs: number; jitterMs: number; fps: number; adaptive: boolean }) => {
  const runs = SEEDS.map((seed) => simulate({ ...o, seed }));
  return {
    extrapFrac: Math.max(...runs.map((r) => r.extrapFrac)),
    maxOverMs: Math.max(...runs.map((r) => r.maxOverMs)),
    minDelay: Math.min(...runs.map((r) => r.delayMs)),
    maxDelay: Math.max(...runs.map((r) => r.delayMs)),
  };
};

describe('remote interpolation under lag and jitter (N-1)', () => {
  it('a fixed 100 ms delay runs past the newest snapshot at 100 ms RTT with jitter (the bug)', () => {
    expect(
      worst({ lagMs: 100, jitterMs: 20, fps: 60, adaptive: false }).extrapFrac,
    ).toBeGreaterThan(0);
    // And it falls apart at 200 ms RTT: the newest snapshot is ~100 ms + an interval old.
    expect(
      worst({ lagMs: 200, jitterMs: 50, fps: 60, adaptive: false }).extrapFrac,
    ).toBeGreaterThan(0.3);
  });

  it('the adaptive delay stays at 100 ms on a LAN (no added latency)', () => {
    const r = worst({ lagMs: 0, jitterMs: 0, fps: 60, adaptive: true });
    expect(r.extrapFrac).toBe(0);
    expect(r.maxDelay).toBe(INTERP_DELAY_MS);
  });

  it('never extrapolates at 100 ms RTT with ±20 ms jitter (the playtest case), at 60 or 20 fps', () => {
    for (const fps of [60, 20]) {
      const r = worst({ lagMs: 100, jitterMs: 20, fps, adaptive: true });
      expect(r.extrapFrac, `fps ${fps}`).toBe(0);
      expect(r.maxDelay).toBeLessThanOrEqual(INTERP_DELAY_MAX_MS);
    }
  });

  it('at ±40 ms jitter it overruns at most a frame, almost never (2 sigma, not a hard bound)', () => {
    const r = worst({ lagMs: 100, jitterMs: 40, fps: 60, adaptive: true });
    expect(r.extrapFrac).toBeLessThan(0.001);
    expect(r.maxOverMs).toBeLessThan(1000 / 60);
  });

  it('at 200 ms RTT ±50 ms it only extrapolates rarely and briefly, within the cap', () => {
    const r = worst({ lagMs: 200, jitterMs: 50, fps: 60, adaptive: true });
    expect(r.extrapFrac).toBeLessThan(0.005);
    expect(r.maxOverMs).toBeLessThan(40);
    expect(r.maxDelay).toBeLessThanOrEqual(INTERP_DELAY_MAX_MS);
  });
});

describe('InterpDelay', () => {
  const synced = () => {
    const c = new ClockSync();
    c.initFromWelcome(0, 0); // server time = local time
    return c;
  };

  it('grows at most 100 ms/s toward the target, never past the cap, and shrinks slowly', () => {
    const c = synced();
    const d = new InterpDelay();
    // Snapshots arrive 500 ms late: the target hits the cap.
    for (let i = 0; i < 60; i++) d.onSnapshot(i * 2, i * 2 * TICK_MS + 500, c);
    expect(d.targetMs).toBe(INTERP_DELAY_MAX_MS);
    d.update(0);
    d.update(500);
    expect(d.delayMs).toBeCloseTo(INTERP_DELAY_MS + 50, 6);
    d.update(5000);
    expect(d.delayMs).toBe(INTERP_DELAY_MAX_MS);
    // Lateness drops to 0: it comes back down at 10 ms/s.
    for (let i = 60; i < 600; i++) d.onSnapshot(i * 2, i * 2 * TICK_MS, c);
    d.update(6000);
    expect(d.delayMs).toBeCloseTo(INTERP_DELAY_MAX_MS - 10, 6);
    d.update(60_000);
    expect(d.delayMs).toBe(INTERP_DELAY_MS);
  });

  it('renders delayMs behind the estimated server time', () => {
    const c = synced();
    const d = new InterpDelay();
    expect(d.renderTick(c, 1000)).toBeCloseTo((1000 - INTERP_DELAY_MS) / TICK_MS, 9);
  });
});
