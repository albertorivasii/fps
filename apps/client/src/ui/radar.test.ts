import { describe, expect, it } from 'vitest';
import { RADAR } from '@game/shared';
import { RADAR_PING_MS, RadarPings, anyPingActive, pingAlpha, worldToRadar } from './radar';

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

describe('worldToRadar', () => {
  it('yaw 0 faces -z: ahead is up, +x is right, behind is down', () => {
    const ahead = worldToRadar(0, -20, 0, 40);
    close(ahead.x, 0);
    close(ahead.y, -0.5);
    expect(ahead.clamped).toBe(false);
    const right = worldToRadar(10, 0, 0, 40);
    close(right.x, 0.25);
    close(right.y, 0);
    const behind = worldToRadar(0, 40, 0, 40);
    close(behind.x, 0);
    close(behind.y, 1);
  });

  it('rotates with the view: turned left 90 deg (+yaw), -x is ahead and -z is to the right', () => {
    const yaw = Math.PI / 2;
    const ahead = worldToRadar(-20, 0, yaw, 40);
    close(ahead.x, 0);
    close(ahead.y, -0.5);
    const right = worldToRadar(0, -20, yaw, 40);
    close(right.x, 0.5);
    close(right.y, 0);
  });

  it('matches the camera: a point along viewDir(yaw) is always straight up', () => {
    for (const yaw of [-2.5, -1, 0.3, 1.7, 3]) {
      const p = worldToRadar(-Math.sin(yaw) * 10, -Math.cos(yaw) * 10, yaw, 40);
      close(p.x, 0);
      close(p.y, -0.25);
    }
  });

  it('pins targets beyond range to the rim, keeping the direction', () => {
    const p = worldToRadar(300, -400, 0, 40);
    expect(p.clamped).toBe(true);
    close(Math.hypot(p.x, p.y), 1);
    close(p.x, 0.6);
    close(p.y, -0.8);
    expect(worldToRadar(0, -40, 0, 40).clamped).toBe(false);
  });

  it('uses RADAR.rangeM by default and writes into `out`', () => {
    const out = { x: 9, y: 9, clamped: true };
    const r = worldToRadar(RADAR.rangeM / 2, 0, 0, undefined, out);
    expect(r).toBe(out);
    close(out.x, 0.5);
    expect(out.clamped).toBe(false);
  });
});

describe('ping expiry', () => {
  it('holds at full strength, then fades to 0', () => {
    expect(pingAlpha(0)).toBe(1);
    expect(pingAlpha(RADAR.pingHoldMs - 1)).toBe(1);
    close(pingAlpha(RADAR.pingHoldMs + RADAR.pingFadeMs / 2), 0.5);
    expect(pingAlpha(RADAR_PING_MS)).toBe(0);
    expect(pingAlpha(RADAR_PING_MS + 5000)).toBe(0);
  });

  it('tuning: about 2 s on screen over a ~40 m radius', () => {
    expect(RADAR.pingHoldMs).toBeGreaterThanOrEqual(1500);
    expect(RADAR.pingHoldMs).toBeLessThanOrEqual(3000);
    expect(RADAR.rangeM).toBeGreaterThan(0);
  });

  it('keeps one ping per shooter, moved and refreshed by each shot', () => {
    const r = new RadarPings();
    r.record(2, 1, 1, 0);
    r.record(3, 5, 5, 100);
    r.record(2, 4, -3, 1000);
    expect(r.list).toHaveLength(2);
    expect(r.list.find((p) => p.id === 2)).toEqual({ id: 2, x: 4, z: -3, at: 1000 });
    // Shooter 3 has faded at 2700; shooter 2 (last shot at 1000) is still shown.
    const at = 100 + RADAR_PING_MS;
    expect(anyPingActive(r.list, at)).toBe(true);
    expect(r.list.filter((p) => pingAlpha(at - p.at) > 0).map((p) => p.id)).toEqual([2]);
    expect(anyPingActive(r.list, 1000 + RADAR_PING_MS)).toBe(false);
  });

  it('reuses expired slots and never grows past maxPings', () => {
    const r = new RadarPings();
    r.record(1, 0, 0, 0);
    r.record(2, 0, 0, RADAR_PING_MS + 1); // 1 expired: its slot is reused
    expect(r.list).toHaveLength(1);
    expect(r.list[0]!.id).toBe(2);
    for (let id = 10; id < 10 + RADAR.maxPings * 2; id++) r.record(id, 0, 0, 50_000 + id);
    expect(r.list).toHaveLength(RADAR.maxPings);
    // The newest shooter is in, the oldest live ones were replaced.
    expect(r.list.some((p) => p.id === 9 + RADAR.maxPings * 2)).toBe(true);
    r.clear();
    expect(r.list).toHaveLength(0);
  });
});
