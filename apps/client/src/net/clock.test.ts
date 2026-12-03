import { describe, expect, it } from 'vitest';
import { INTERP_DELAY_MS, TICK_MS } from '@game/shared';
import { ClockSync } from './clock';
import { DelayLine, parseLagParams } from './lagSim';

/** Server clock that started `startOffset` ms before the client's performance.now() origin. */
const serverTickAt = (localMs: number, startOffset: number) =>
  Math.floor((localMs + startOffset) / TICK_MS);

describe('ClockSync', () => {
  it('estimates the server tick from pongs within about a tick', () => {
    const c = new ClockSync();
    const OFF = 12345;
    const oneWay = 40;
    for (let i = 0; i < 6; i++) {
      const sent = 1000 + i * 1000;
      c.onPong(sent, serverTickAt(sent + oneWay, OFF), sent + 2 * oneWay);
    }
    const now = 7000;
    expect(Math.abs(c.serverTick(now) - (now + OFF) / TICK_MS)).toBeLessThan(1.1);
    expect(c.rtt).toBeCloseTo(80, 0);
    expect(c.renderTick(now)).toBeCloseTo(c.serverTick(now) - INTERP_DELAY_MS / TICK_MS);
    expect(c.predictedArrivalTick(now)).toBeCloseTo(c.serverTick(now) + 40 / TICK_MS, 0);
  });

  it('trusts the lowest-RTT sample (jitter only adds delay)', () => {
    const c = new ClockSync();
    const OFF = 5000;
    for (const [sent, up, down] of [
      [0, 30, 30],
      [1000, 30, 150], // delayed reply
      [2000, 30, 30],
    ] as const) {
      c.onPong(sent, serverTickAt(sent + up, OFF), sent + up + down);
    }
    expect(Math.abs(c.serverTick(3000) - (3000 + OFF) / TICK_MS)).toBeLessThan(1.1);
  });

  it('moves forward when a snapshot proves the estimate is behind', () => {
    const c = new ClockSync();
    c.initFromWelcome(100, 0);
    c.onSnapshot(130, 100); // tick 130 arrived at 100 ms: the server is at least at tick 130
    expect(c.serverTick(100)).toBeGreaterThanOrEqual(130);
  });

  it('slews small changes smoothly and jumps big ones', () => {
    const c = new ClockSync();
    c.onPong(0, 0, 0);
    c.update(1000);
    const before = c.serverTimeMs(1000) - 1000;
    c.onPong(1000, 66, 1000); // ~100 ms ahead of the current estimate: slew
    c.update(1500);
    const moved = c.serverTimeMs(1500) - 1500 - before;
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThanOrEqual(10 + 1e-6); // 20 ms/s for 0.5 s
    c.onPong(2000, 6000, 2000); // far off: jump
    expect(c.serverTick(2000)).toBeCloseTo(6000, 0);
  });
});

describe('lag simulator', () => {
  it('parses ?lag and ?jitter', () => {
    expect(parseLagParams(new URLSearchParams('lag=100&jitter=20'))).toEqual({
      lagMs: 100,
      jitterMs: 20,
    });
    expect(parseLagParams(new URLSearchParams('lag=-5&jitter=abc'))).toEqual({
      lagMs: 0,
      jitterMs: 0,
    });
  });

  it('delays by half the lag per direction, with jitter, never reordering', () => {
    let r = 0;
    const rand = [0, 1, 0.5, 0, 1];
    const line = new DelayLine({ lagMs: 100, jitterMs: 20 }, () => rand[r++ % rand.length]!);
    const times = [0, 1, 2, 3, 4].map((now) => line.deliveryTime(now));
    expect(times[0]).toBeCloseTo(30); // 50 - 20
    expect(times[1]).toBeCloseTo(71); // 1 + 50 + 20
    expect(times[2]).toBeCloseTo(71); // 2 + 50 = 52, held behind the previous message
    for (let i = 1; i < times.length; i++) expect(times[i]!).toBeGreaterThanOrEqual(times[i - 1]!);
  });
});
