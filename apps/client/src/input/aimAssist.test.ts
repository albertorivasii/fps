import { describe, expect, it } from 'vitest';
import { AimAssist, bearing, chestPoint, coneAngle } from './aimAssist';
import type { AimAssistFrame, AimCandidate } from './aimAssist';
import { AIM_ASSIST } from './gamepadConfig';
import { InputState } from './inputState';

const DEG = Math.PI / 180;
const EYE = { x: 0, y: 1.65, z: 0 };

/** An enemy `dist` m straight ahead (-z), `side` m to the right (+x). */
function enemy(dist: number, side = 0, extra: Partial<AimCandidate> = {}): AimCandidate {
  return {
    id: 7,
    pos: { x: side, y: 0, z: -dist },
    crouching: false,
    alive: true,
    spawnProtected: false,
    ...extra,
  };
}

/** Look angles that put the crosshair on `c`'s chest. */
function aimAt(c: AimCandidate): { yaw: number; pitch: number } {
  const b = bearing(EYE, chestPoint(c));
  return { yaw: b.yaw, pitch: b.pitch };
}

function frame(targets: AimCandidate[], patch: Partial<AimAssistFrame> = {}): AimAssistFrame {
  const t = targets[0];
  return {
    enabled: true,
    strength: 1,
    usingPad: true,
    eye: EYE,
    ...(t ? aimAt(t) : { yaw: 0, pitch: 0 }),
    ads: false,
    lookStick: 0.5,
    moveStick: 0,
    dt: 1 / 60,
    targets,
    visible: () => true,
    ...patch,
  };
}

describe('aim assist slowdown', () => {
  it('slows the stick to 60% hip / 50% ADS on a target', () => {
    const a = new AimAssist();
    expect(a.update(frame([enemy(10)])).lookScale).toBeCloseTo(AIM_ASSIST.slowdownHip);
    expect(a.update(frame([enemy(10)], { ads: true })).lookScale).toBeCloseTo(
      AIM_ASSIST.slowdownAds,
    );
  });

  it('only inside the cone (body radius + margin, by distance)', () => {
    const a = new AimAssist();
    const e = enemy(10);
    const { yaw, pitch } = aimAt(e);
    const cone = coneAngle(10);
    expect(cone / DEG).toBeCloseTo(Math.atan(0.7 / 10) / DEG, 3);
    // Crosshair just inside / just outside the cone to the left of the target.
    expect(a.update(frame([e], { yaw: yaw + cone * 0.95, pitch })).lookScale).toBeLessThan(1);
    const out = a.update(frame([e], { yaw: yaw + cone * 1.05, pitch }));
    expect(out.lookScale).toBe(1);
    expect(out.targetId).toBeNull();
  });

  it('nothing for the mouse', () => {
    const r = new AimAssist().update(frame([enemy(10)], { usingPad: false }));
    expect(r).toEqual({ lookScale: 1, dYaw: 0, dPitch: 0, targetId: null });
  });

  it('nothing beyond 40 m hip, 60 m ADS', () => {
    const a = new AimAssist();
    expect(a.update(frame([enemy(39)])).lookScale).toBeLessThan(1);
    expect(a.update(frame([enemy(45)])).lookScale).toBe(1);
    expect(a.update(frame([enemy(45)], { ads: true })).lookScale).toBeLessThan(1);
    expect(a.update(frame([enemy(65)], { ads: true })).lookScale).toBe(1);
  });

  it('nothing when the map blocks the line of sight', () => {
    expect(new AimAssist().update(frame([enemy(10)], { visible: () => false })).lookScale).toBe(1);
  });

  it('skips dead and spawn-protected players', () => {
    const a = new AimAssist();
    expect(a.update(frame([enemy(10, 0, { alive: false })])).lookScale).toBe(1);
    expect(a.update(frame([enemy(10, 0, { spawnProtected: true })])).lookScale).toBe(1);
  });

  it('picks the visible target nearest the crosshair', () => {
    const near = enemy(10, 0, { id: 1 });
    const off = enemy(10, 0.3, { id: 2 });
    const a = new AimAssist();
    expect(a.update(frame([off, near], aimAt(near))).targetId).toBe(1);
    // The nearest one is hidden: the other one, still in its cone, takes over.
    const hidden = frame([off, near], {
      ...aimAt(near),
      visible: (_e, p) => Math.abs(p.x) > 0.1,
    });
    expect(a.update(hidden).targetId).toBe(2);
  });

  it('aims at the chest, not the head', () => {
    const c = chestPoint(enemy(10));
    expect(c.y).toBeGreaterThan(1.12);
    expect(c.y).toBeLessThan(1.45);
    expect(chestPoint(enemy(10, 0, { crouching: true })).y).toBeLessThan(0.82);
  });

  it('strength scales it; 0 or the toggle off disables it', () => {
    expect(new AimAssist().update(frame([enemy(10)], { strength: 0.5 })).lookScale).toBeCloseTo(
      0.8,
    );
    expect(new AimAssist().update(frame([enemy(10)], { strength: 0 })).lookScale).toBe(1);
    expect(new AimAssist().update(frame([enemy(10)], { enabled: false })).lookScale).toBe(1);
  });
});

describe('aim assist tracking', () => {
  /**
   * Runs frames with the target strafing at `speed` m/s while the player keeps the crosshair on it
   * with the stick; returns the view yaw the assist added on top.
   */
  function strafe(
    speed: number,
    patch: Partial<AimAssistFrame> = {},
    frames = 30,
    dist = 10,
  ): { total: number; perFrame: number[]; targetTurn: number } {
    const a = new AimAssist();
    const dt = 1 / 60;
    const start = aimAt(enemy(dist));
    const perFrame: number[] = [];
    let total = 0;
    for (let i = 0; i <= frames; i++) {
      const e = enemy(dist, speed * dt * i);
      const r = a.update(frame([e], { yaw: aimAt(e).yaw, pitch: start.pitch, dt, ...patch }));
      total += r.dYaw;
      if (i > 0) perFrame.push(r.dYaw);
    }
    const targetTurn = aimAt(enemy(dist, speed * dt * frames)).yaw - start.yaw;
    return { total, perFrame, targetTurn };
  }

  it('follows a strafing target at 25% hip / 40% ADS of its angular motion', () => {
    // 2 m/s at 10 m: about 11.5°/s, so 25% (2.9°/s) and 40% (4.6°/s) are under the 20°/s cap.
    const hip = strafe(2);
    expect(hip.total / hip.targetTurn).toBeCloseTo(AIM_ASSIST.trackHip, 2);
    expect(Math.sign(hip.total)).toBe(Math.sign(hip.targetTurn));
    const ads = strafe(2, { ads: true });
    expect(ads.total / ads.targetTurn).toBeCloseTo(AIM_ASSIST.trackAds, 2);
  });

  it('caps the tracking at 20°/s', () => {
    // 7.5 m/s at 3 m: well over 100°/s of target motion.
    const r = strafe(7.5, { ads: true }, 20, 3);
    for (const d of r.perFrame)
      expect(Math.abs(d) / (1 / 60)).toBeLessThanOrEqual(AIM_ASSIST.trackMaxDegPerSec * DEG + 1e-9);
    expect(Math.abs(r.perFrame[r.perFrame.length - 1]!) * 60).toBeCloseTo(
      AIM_ASSIST.trackMaxDegPerSec * DEG,
      2, // the cap is on yaw and pitch together; a little of it is pitch here
    );
  });

  it('moving (left stick) alone is enough input', () => {
    expect(strafe(2, { lookStick: 0, moveStick: 0.8 }).total).not.toBe(0);
  });

  it('never moves the view with both sticks at rest', () => {
    const r = strafe(2, { lookStick: 0, moveStick: 0 });
    expect(r.total).toBe(0);
  });

  it('none for the mouse, none at strength 0', () => {
    expect(strafe(2, { usingPad: false }).total).toBe(0);
    expect(strafe(2, { strength: 0 }).total).toBe(0);
  });

  it('half strength halves the tracking', () => {
    const full = strafe(2);
    const half = strafe(2, { strength: 0.5 });
    expect(half.total / full.total).toBeCloseTo(0.5, 3);
  });

  it('no snap: a new target, or a big jump (respawn), adds no rotation that frame', () => {
    const a = new AimAssist();
    const e = enemy(10);
    expect(a.update(frame([e])).dYaw).toBe(0); // first sight
    const far = enemy(10, 3); // 17° jump in one frame
    const r = a.update(frame([far], aimAt(far)));
    expect(r.targetId).toBe(7);
    expect(r.dYaw).toBe(0);
  });
});

describe('InputState aim assist plumbing', () => {
  it('tracks the device in use and the stick deflection', () => {
    const input = new InputState();
    expect(input.usingPad).toBe(false);
    input.padLook(0.5, 0, 1 / 60);
    expect(input.usingPad).toBe(true);
    expect(input.takePadLook()).toBeCloseTo(0.5);
    expect(input.takePadLook()).toBe(0);
    input.look(3, 0);
    expect(input.usingPad).toBe(false);
    input.setPadMove(0, 0.6);
    expect(input.usingPad).toBe(true);
    expect(input.padMoveMag).toBeCloseTo(0.6);
  });

  it('the slowdown scales stick look but not the mouse', () => {
    const a = new InputState();
    const b = new InputState();
    b.setPadAssistScale(0.6);
    a.padLook(1, 0, 0.1);
    b.padLook(1, 0, 0.1);
    expect(b.yaw / a.yaw).toBeCloseTo(0.6);
    const m1 = new InputState();
    const m2 = new InputState();
    m2.setPadAssistScale(0.6);
    m1.look(10, 0);
    m2.look(10, 0);
    expect(m2.yaw).toBe(m1.yaw);
  });
});
