import { describe, expect, it } from 'vitest';
import { BODY, HANDLING, SPREAD, WEAPONS } from '../config';
import type { ClassId } from '../config/weapons';
import { Button } from '../protocol/buttons';
import { DEG2RAD, viewDir } from '../math/vec3';
import { createPlayerState, spawnPlayer } from './state';
import type { InputCmd, PlayerState, WeaponStepResult } from './types';
import {
  FIRE_BUFFER_TICKS,
  FIRE_INTERVAL_TICKS,
  MELEE_COOLDOWN_TICKS,
  SPRINT_OUT_TICKS,
  SWAP_TICKS,
  aimAngles,
  currentSpreadDeg,
  reloadTicks,
  shotDirection,
  stepWeapon,
  viewRecoil,
} from './weapons';

const spawn = (cls: ClassId = 'ar', id = 1): PlayerState =>
  spawnPlayer(createPlayerState(id, cls), { x: 0, y: 0, z: 0 }, 0, 0);
const cmd = (buttons = 0): InputCmd => ({
  seq: 0,
  renderTick: 0,
  buttons,
  yaw: 0,
  pitch: 0,
  moveX: 0,
  moveZ: 0,
});

/** Runs ticks [from, to) with the same buttons; returns every result. */
function run(
  p: PlayerState,
  from: number,
  to: number,
  buttons: number | ((t: number) => number),
): WeaponStepResult[] {
  const out: WeaponStepResult[] = [];
  for (let t = from; t < to; t++) {
    const c = cmd(typeof buttons === 'number' ? buttons : buttons(t));
    out.push(stepWeapon(p, c, t));
    p.prevButtons = c.buttons; // what stepPlayer does
  }
  return out;
}
const shotCount = (rs: WeaponStepResult[]) => rs.reduce((n, r) => n + r.shots.length, 0);

describe('fire timing', () => {
  it('converts fire intervals to ticks', () => {
    expect(FIRE_INTERVAL_TICKS).toEqual({
      sniper: 66,
      ar: 6,
      smg: 4,
      pistol: 9,
      shotgun: 36,
      rocket: 60,
      flamethrower: 3,
      revolver: 54,
    });
  });

  it('AR auto fires 600 RPM while held: 10 shots in 1 s', () => {
    const p = spawn('ar');
    expect(shotCount(run(p, 0, 60, Button.Fire))).toBe(10);
    expect(p.weapon.primaryAmmo.mag).toBe(20);
    expect(p.weapon.shotIndex).toBe(10);
  });

  it('SMG auto fires 900 RPM: 15 shots in 1 s', () => {
    expect(shotCount(run(spawn('smg'), 0, 60, Button.Fire))).toBe(15);
  });

  it('pistol is semi-auto: holding fires once, tapping is capped at 400 RPM', () => {
    const p = spawn('ar');
    p.weapon.active = 'pistol';
    expect(shotCount(run(p, 0, 60, Button.Fire))).toBe(1);
    const q = spawn('ar');
    q.weapon.active = 'pistol';
    // Press on every even tick: wants 30 shots/s. Presses within 6 ticks of ready are buffered
    // (D101a), so each shot lands exactly when the 9-tick cooldown ends: 0, 9, ..., 54 = 400 RPM.
    expect(shotCount(run(q, 0, 60, (t) => (t % 2 === 0 ? Button.Fire : 0)))).toBe(7);
  });

  it('buffers a semi/bolt press made within 100 ms (6 ticks) of ready, even if released', () => {
    expect(FIRE_BUFFER_TICKS).toBe(6);
    const p = spawn('ar');
    p.weapon.active = 'pistol';
    // Shot at 0, ready at 9. A one-tick tap at tick 3 (6 ticks early) fires on tick 9.
    const rs = run(p, 0, 20, (t) => (t === 0 || t === 3 ? Button.Fire : 0));
    expect(rs.map((r, t) => (r.shots.length ? t : -1)).filter((t) => t >= 0)).toEqual([0, 9]);
    // A tap 7 ticks early (tick 2) is too early and is dropped.
    const q = spawn('ar');
    q.weapon.active = 'pistol';
    const rq = run(q, 0, 20, (t) => (t === 0 || t === 2 ? Button.Fire : 0));
    expect(shotCount(rq)).toBe(1);
  });

  it('a buffered press is dropped if something else blocks the ready tick', () => {
    const p = spawn('sniper');
    run(p, 0, 1, Button.Fire);
    // Tap 3 ticks before ready, then swap: the swap is still running at the ready tick.
    const ready = FIRE_INTERVAL_TICKS.sniper;
    run(p, 1, ready - 3, 0);
    run(p, ready - 3, ready - 2, Button.Fire);
    run(p, ready - 2, ready - 1, Button.SwitchWeapon);
    const after = run(p, ready - 1, ready + SWAP_TICKS + 30, 0);
    expect(shotCount(after)).toBe(0);
  });

  it('sniper is bolt action: one shot per 1.1 s even when tapping', () => {
    const p = spawn('sniper');
    expect(shotCount(run(p, 0, 132, (t) => (t % 2 === 0 ? Button.Fire : 0)))).toBe(2);
  });
});

describe('reload', () => {
  it('R reloads after the full reload time and moves ammo from reserve', () => {
    const p = spawn('ar');
    run(p, 0, 30, Button.Fire); // 5 shots
    const rs = run(p, 30, 31, Button.Reload);
    expect(rs[0]?.reloadStarted).toBe(true);
    const end = 30 + reloadTicks('ar');
    run(p, 31, end, 0);
    expect(p.weapon.primaryAmmo.mag).toBe(25);
    const fin = run(p, end, end + 1, 0);
    expect(fin[0]?.reloadFinished).toBe(true);
    expect(p.weapon.primaryAmmo).toEqual({ mag: 30, reserve: 85 });
  });

  it('firing an empty mag starts a reload; no firing while reloading', () => {
    const p = spawn('ar');
    p.weapon.primaryAmmo.mag = 0;
    const rs = run(p, 0, 10, Button.Fire);
    expect(rs[0]?.reloadStarted).toBe(true);
    expect(shotCount(rs)).toBe(0);
  });

  it('does not reload a full mag or with no reserve', () => {
    const p = spawn('ar');
    expect(run(p, 0, 1, Button.Reload)[0]?.reloadStarted).toBe(false);
    p.weapon.primaryAmmo = { mag: 3, reserve: 0 };
    expect(run(p, 1, 2, Button.Reload)[0]?.reloadStarted).toBe(false);
  });

  it('sprint and swap cancel a reload and keep the ammo', () => {
    const p = spawn('ar');
    p.weapon.primaryAmmo.mag = 10;
    run(p, 0, 1, Button.Reload);
    p.sprinting = true;
    run(p, 1, 2, 0);
    expect(p.weapon.reloadEndTick).toBeNull();
    p.sprinting = false;
    run(p, 2, 3, Button.Reload);
    run(p, 3, 4, Button.SwitchWeapon);
    expect(p.weapon.reloadEndTick).toBeNull();
    expect(p.weapon.primaryAmmo).toEqual({ mag: 10, reserve: 90 });
  });

  it('an empty mag reloads on its own, with no button held (D146)', () => {
    for (const cls of ['ar', 'smg', 'sniper'] as const) {
      const p = spawn(cls);
      p.weapon.primaryAmmo.mag = 0;
      expect(run(p, 0, 1, 0)[0]?.reloadStarted).toBe(true);
    }
    const q = spawn('ar');
    q.weapon.active = 'pistol';
    q.weapon.pistolAmmo.mag = 0;
    expect(run(q, 0, 1, 0)[0]?.reloadStarted).toBe(true);
  });

  it('the last shot starts the reload on the next tick', () => {
    const p = spawn('ar');
    p.weapon.primaryAmmo.mag = 1;
    const rs = run(p, 0, 2, Button.Fire);
    expect(shotCount(rs)).toBe(1);
    expect(rs[1]?.reloadStarted).toBe(true);
  });

  it('empty while sprinting: waits for the sprint to end, then reloads that tick (D146)', () => {
    const p = spawn('ar');
    p.weapon.primaryAmmo.mag = 0;
    p.sprinting = true;
    expect(run(p, 0, 30, 0).some((r) => r.reloadStarted)).toBe(false);
    expect(p.weapon.reloadEndTick).toBeNull();
    p.sprinting = false;
    expect(run(p, 30, 31, 0)[0]?.reloadStarted).toBe(true);
    run(p, 31, 31 + reloadTicks('ar'), 0);
    expect(p.weapon.primaryAmmo.mag).toBe(30);
  });

  it('SMG reloads while sprinting: R or empty starts it, and sprinting keeps it going (D146)', () => {
    expect(WEAPONS.smg.reloadWhileSprinting).toBe(true);
    const p = spawn('smg');
    p.weapon.primaryAmmo.mag = 10;
    p.sprinting = true;
    expect(run(p, 0, 1, Button.Reload)[0]?.reloadStarted).toBe(true);
    const end = reloadTicks('smg');
    const rs = run(p, 1, end + 1, 0);
    expect(rs.some((r) => r.reloadFinished)).toBe(true);
    expect(p.weapon.primaryAmmo).toEqual({ mag: 32, reserve: 96 - 22 });
    // Empty mid-sprint reloads too.
    p.weapon.primaryAmmo.mag = 0;
    expect(run(p, end + 1, end + 2, 0)[0]?.reloadStarted).toBe(true);
    // Still no firing while sprinting.
    p.weapon.primaryAmmo.mag = 32;
    p.weapon.reloadEndTick = null;
    expect(shotCount(run(p, end + 2, end + 30, Button.Fire))).toBe(0);
  });

  it('other guns still cancel a reload when sprinting starts', () => {
    for (const cls of ['ar', 'sniper'] as const) {
      const p = spawn(cls);
      p.weapon.primaryAmmo.mag = 1;
      run(p, 0, 1, Button.Reload);
      p.sprinting = true;
      run(p, 1, 2, 0);
      expect(p.weapon.reloadEndTick).toBeNull();
    }
  });
});

describe('swap, sprint-out, ladder, mantle', () => {
  it('swap takes 0.35 s, during which nothing fires', () => {
    const p = spawn('ar');
    const rs = run(p, 0, 1, Button.SwitchWeapon);
    expect(rs[0]?.swapStarted).toBe(true);
    expect(p.weapon.active).toBe('pistol');
    const during = run(p, 1, SWAP_TICKS, (t) => (t % 2 ? Button.Fire : 0));
    expect(shotCount(during)).toBe(0);
    expect(shotCount(run(p, SWAP_TICKS, SWAP_TICKS + 1, Button.Fire))).toBe(1);
  });

  it('select keys pick a slot; selecting the held slot does nothing', () => {
    const p = spawn('ar');
    expect(run(p, 0, 1, Button.SelectPrimary)[0]?.swapStarted).toBe(false);
    expect(run(p, 1, 2, Button.SelectPistol)[0]?.swapStarted).toBe(true);
    expect(p.weapon.active).toBe('pistol');
  });

  it('auto-swaps when the gun in hand is out of all ammo', () => {
    const p = spawn('ar');
    p.weapon.primaryAmmo = { mag: 0, reserve: 0 };
    expect(run(p, 0, 1, 0)[0]?.swapStarted).toBe(true);
    expect(p.weapon.active).toBe('pistol');
  });

  it('no firing while sprinting, then a 0.2 s sprint-out', () => {
    const p = spawn('ar');
    p.sprinting = true;
    expect(shotCount(run(p, 0, 10, Button.Fire))).toBe(0);
    p.sprinting = false;
    const rs = run(p, 10, 40, Button.Fire);
    const first = rs.findIndex((r) => r.shots.length > 0);
    expect(first).toBe(SPRINT_OUT_TICKS);
  });

  it('no firing on a ladder or while mantling', () => {
    const p = spawn('ar');
    p.ladder = 0;
    expect(shotCount(run(p, 0, 10, Button.Fire))).toBe(0);
    p.ladder = -1;
    p.mantle = {
      startTick: 10,
      endTick: 31,
      from: { x: 0, y: 0, z: 0 },
      to: { x: 0, y: 1, z: -1 },
    };
    expect(shotCount(run(p, 10, 20, Button.Fire))).toBe(0);
  });

  it('dead players do nothing', () => {
    const p = spawn('ar');
    p.alive = false;
    expect(shotCount(run(p, 0, 30, Button.Fire))).toBe(0);
  });
});

describe('melee', () => {
  it('swings on press with a 0.9 s cooldown and ends spawn protection', () => {
    const p = spawn('ar');
    p.spawnProtectedUntilTick = 100;
    const rs = run(p, 0, 120, (t) => (t % 2 === 0 ? Button.Melee : 0));
    const swings = rs.map((r, t) => (r.melee ? t : -1)).filter((t) => t >= 0);
    expect(swings[0]).toBe(0);
    expect(swings[1]).toBe(MELEE_COOLDOWN_TICKS);
    expect(p.spawnProtectedUntilTick).toBe(0);
  });
});

describe('ADS', () => {
  it('reaches full aim in adsSec and returns when released', () => {
    const p = spawn('ar');
    const ticks = Math.ceil(WEAPONS.ar.adsSec * 60);
    run(p, 0, ticks - 1, Button.Ads);
    expect(p.weapon.adsT).toBeLessThan(1);
    run(p, ticks - 1, ticks + 1, Button.Ads);
    expect(p.weapon.adsT).toBe(1);
    run(p, ticks + 1, ticks + 30, 0);
    expect(p.weapon.adsT).toBe(0);
  });

  it('cannot aim while sprinting (an aimed sprint is not `sprinting`; movement decides that)', () => {
    const p = spawn('ar');
    p.sprinting = true;
    run(p, 0, 30, Button.Ads);
    expect(p.weapon.adsT).toBe(0);
  });

  it('aims in the air', () => {
    const p = spawn('ar');
    p.grounded = false;
    p.vel.y = 3;
    run(p, 0, 30, Button.Ads);
    expect(p.weapon.adsT).toBe(1);
  });

  it('aiming out of a sprint skips the rest of the sprint-out once the sights are half up (s17)', () => {
    const p = spawn('ar');
    p.sprinting = true;
    run(p, 0, 10, 0);
    p.sprinting = false;
    const rs = run(p, 10, 40, Button.Fire | Button.Ads);
    const first = rs.findIndex((r) => r.shots.length > 0);
    const half = Math.ceil(HANDLING.adsSkipsSprintOutAt * WEAPONS.ar.adsSec * 60 - 1e-9);
    expect(first).toBe(half - 1); // adsT is raised before the fire check on the same step
    expect(first).toBeLessThan(SPRINT_OUT_TICKS);
    // The sniper's scope-in is slower (0.32 s since s19): half up after ~0.16 s, still later than the AR.
    const s = spawn('sniper');
    s.sprinting = true;
    run(s, 0, 10, 0);
    s.sprinting = false;
    const ss = run(s, 10, 40, (t) => (t % 2 ? Button.Fire : 0) | Button.Ads); // bolt: presses
    const sHalf = Math.ceil(HANDLING.adsSkipsSprintOutAt * WEAPONS.sniper.adsSec * 60 - 1e-9);
    const sFirst = ss.findIndex((r) => r.shots.length > 0);
    expect(sFirst).toBeGreaterThanOrEqual(sHalf - 1);
    expect(sFirst).toBeGreaterThan(first);
  });
});

describe('spread and recoil', () => {
  it('ADS, crouch, movement, air and sustained fire change the cone', () => {
    // The pistol uses the shared SPREAD defaults.
    const p = spawn('ar');
    p.weapon.active = 'pistol';
    expect(currentSpreadDeg(p)).toBeCloseTo(2.0);
    p.weapon.adsT = 1;
    expect(currentSpreadDeg(p)).toBeCloseTo(0.6);
    p.weapon.adsT = 0;
    p.stance = 'crouch';
    expect(currentSpreadDeg(p)).toBeCloseTo(1.5);
    p.stance = 'stand';
    p.vel.x = 5;
    expect(currentSpreadDeg(p)).toBeCloseTo(3.0);
    p.grounded = false;
    expect(currentSpreadDeg(p)).toBeCloseTo(2.0 * SPREAD.airborneMult); // s17: 3.0 (was 5.0)
    // Jetpack thrust counts as moving on the ground, not airborne (s17).
    p.jetTicks = 10;
    expect(currentSpreadDeg(p)).toBeCloseTo(3.0);
    p.jetTicks = 0;
    p.vel.x = 0;
    p.grounded = true;
    p.weapon.burstCount = 100;
    expect(currentSpreadDeg(p)).toBeCloseTo(2.0 * 1.6);
  });

  it('AR and SMG: walking and sustained fire do not widen the cone; the air still does', () => {
    for (const cls of ['ar', 'smg'] as const) {
      const p = spawn(cls);
      const hip = WEAPONS[cls].hipSpreadDeg;
      p.vel.x = 5;
      p.weapon.burstCount = 100;
      expect(currentSpreadDeg(p)).toBeCloseTo(hip);
      p.weapon.adsT = 1;
      expect(currentSpreadDeg(p)).toBeCloseTo(WEAPONS[cls].adsSpreadDeg);
      p.weapon.adsT = 0;
      p.grounded = false;
      expect(currentSpreadDeg(p)).toBeCloseTo(hip * SPREAD.airborneMult);
      // Jetting: as accurate as walking (s17).
      p.jetTicks = 5;
      expect(currentSpreadDeg(p)).toBeCloseTo(hip);
      p.weapon.adsT = 1;
      expect(currentSpreadDeg(p)).toBeCloseTo(WEAPONS[cls].adsSpreadDeg);
    }
  });

  it('the air costs a little accuracy, never better than standing (s17)', () => {
    expect(SPREAD.airborneMult).toBeGreaterThan(1);
    expect(SPREAD.airborneMult).toBeLessThanOrEqual(1.5);
    const p = spawn('ar');
    p.weapon.adsT = 1;
    const standing = currentSpreadDeg(p);
    p.grounded = false;
    expect(currentSpreadDeg(p)).toBeGreaterThan(standing);
  });

  it('shot directions are deterministic and stay inside the cone', () => {
    const fwd = viewDir(0.3, 0.1);
    for (let i = 0; i < 500; i++) {
      const a = shotDirection(3, i, 0.3, 0.1, 3);
      const b = shotDirection(3, i, 0.3, 0.1, 3);
      expect(a).toEqual(b);
      expect(Math.hypot(a.x, a.y, a.z)).toBeCloseTo(1);
      const angle = Math.acos(Math.min(1, a.x * fwd.x + a.y * fwd.y + a.z * fwd.z));
      expect(angle).toBeLessThanOrEqual(3 * DEG2RAD + 1e-9);
    }
    expect(shotDirection(3, 1, 0, 0, 3)).not.toEqual(shotDirection(4, 1, 0, 0, 3));
  });

  it('zero spread shoots exactly along the view', () => {
    expect(shotDirection(1, 0, 0, 0, 0)).toEqual(viewDir(0, 0));
  });

  it('two identical runs produce identical shots (client/server agreement)', () => {
    const a = spawn('smg', 5);
    const b = spawn('smg', 5);
    const ra = run(a, 0, 120, Button.Fire);
    const rb = run(b, 0, 120, Button.Fire);
    expect(ra).toEqual(rb);
    expect(a).toEqual(b);
  });

  it('recoil kicks up per shot, partly recovers while firing, then fully after firing stops', () => {
    const p = spawn('ar');
    run(p, 0, 30, Button.Fire);
    // 5 shots in 30 ticks; recovery at recoilRecoverWhileFiringFrac runs on all 30 ticks (D101c).
    const ar = WEAPONS.ar;
    const kick = 5 * ar.recoilKickDeg;
    const recovered = 30 * ((ar.recoilRecoverDegPerSec * ar.recoilRecoverWhileFiringFrac) / 60);
    expect(p.weapon.recoilPitch).toBeCloseTo((kick - recovered) * DEG2RAD, 9);
    expect(p.weapon.recoilPitch).toBeGreaterThan(0);
    // Later shots aim higher than the first.
    const q = spawn('ar');
    const shots = run(q, 0, 60, Button.Fire).flatMap((r) => r.shots);
    expect(shots[9]!.dir.y).toBeGreaterThan(shots[0]!.dir.y - 0.06);
    run(p, 30, 300, 0);
    expect(p.weapon.recoilPitch).toBe(0);
    expect(p.weapon.recoilYaw).toBe(0);
  });

  it('s21 archetypes: the AR climbs hardest per shot and sways right then left; the SMG shakes at random', () => {
    // Side offset (recoilYaw, + = left) after each shot of a held magazine.
    const sides = (gun: 'ar' | 'smg', id: number): number[] => {
      const p = spawn(gun, id);
      const out: number[] = [];
      for (let t = 0; out.length < 30; t++) {
        const r = stepWeapon(p, cmd(Button.Fire), t);
        p.prevButtons = Button.Fire;
        if (r.shots.length) out.push(p.weapon.recoilYaw / DEG2RAD);
      }
      return out;
    };
    const mean = (gun: 'ar' | 'smg', i: number) => {
      let sum = 0;
      for (let id = 1; id <= 40; id++) sum += sides(gun, id)[i]!;
      return sum / 40;
    };
    // AR: right (negative yaw) through the first half, back past center by the end, the same for everyone.
    expect(mean('ar', 7)).toBeLessThan(-0.35);
    expect(mean('ar', 14)).toBeLessThan(-0.05);
    expect(mean('ar', 22)).toBeGreaterThan(0.25);
    // SMG: no pattern on average, but each spray wanders far more shot to shot than the AR.
    expect(Math.abs(mean('smg', 7))).toBeLessThan(0.15);
    const jitter = (gun: 'ar' | 'smg') => {
      let sum = 0;
      for (let id = 1; id <= 40; id++) {
        const s = sides(gun, id);
        const pattern = gun === 'ar' ? (i: number) => mean('ar', i) : () => 0;
        sum += Math.abs(s[15]! - pattern(15));
      }
      return sum / 40;
    };
    expect(jitter('smg')).toBeGreaterThan(jitter('ar') * 2);
    expect(WEAPONS.ar.recoilKickDeg).toBeGreaterThan(WEAPONS.smg.recoilKickDeg);
  });

  it('the camera offset (viewRecoil) is exactly where the next shot is aimed', () => {
    const p = spawn('ar');
    let look = 0; // the client's look pitch
    let shots = 0;
    for (let t = 0; t < 300; t++) {
      // Three bursts with pauses, pulling down a little while firing.
      const fire = t % 100 < 50;
      if (fire) look -= 0.0004;
      p.pitch = look;
      // What the camera shows going into this tick, and what a shot fired now is aimed at.
      const seen = { yaw: p.yaw + viewRecoil(p).yaw, pitch: look + viewRecoil(p).pitch };
      expect(aimAngles(p).yaw).toBeCloseTo(seen.yaw, 12);
      expect(aimAngles(p).pitch).toBeCloseTo(seen.pitch, 12);
      const buttons = fire ? Button.Fire : 0;
      const res = stepWeapon(p, { ...cmd(buttons), pitch: look }, t);
      p.prevButtons = buttons;
      for (const s of res.shots) {
        const want = shotDirection(1, s.shotIndex, seen.yaw, seen.pitch, WEAPONS.ar.hipSpreadDeg);
        expect(s.dir.y).toBeCloseTo(want.y, 9);
        shots++;
      }
      look += p.weapon.recoilFold; // RecoilView: a pending fold moves into the look pitch
    }
    expect(shots).toBeGreaterThan(20);
  });

  it('recoil the player pulled down against is not recovered: the view stays where it was held', () => {
    const p = spawn('ar');
    const kick = WEAPONS.ar.recoilKickDeg * DEG2RAD;
    let look = 0; // the client's look pitch
    const step = (t: number, buttons: number) => {
      p.pitch = look;
      stepWeapon(p, { ...cmd(buttons), pitch: look }, t);
      p.prevButtons = buttons;
      look += p.weapon.recoilFold; // RecoilView: a pending fold moves into the look pitch
    };
    const view = () => look + viewRecoil(p).pitch;
    // 10 shots (ticks 0..54), pulling down by exactly the kick after each one.
    for (let t = 0; t < 60; t++) {
      if (t > 0 && t % 6 === 0) look -= kick;
      step(t, Button.Fire);
    }
    look -= kick;
    step(60, 0);
    const held = view();
    expect(held).toBeCloseTo(0, 9);
    // Let go: nothing left to recover, so the view does not sink below the aim point.
    for (let t = 61; t < 200; t++) {
      step(t, 0);
      expect(view()).toBeCloseTo(held, 9);
    }
    // The offset has been folded into the look pitch: both are back to a clean state.
    expect(p.weapon.recoilPitch).toBeCloseTo(0, 12);
    expect(p.weapon.recoilComp).toBe(0);
    expect(p.weapon.recoilFold).toBe(0);
    expect(look).toBeCloseTo(0, 9);
  });

  it('half-compensated recoil recovers only the other half', () => {
    const p = spawn('ar');
    const kick = WEAPONS.ar.recoilKickDeg * DEG2RAD;
    let look = 0;
    for (let t = 0; t < 300; t++) {
      if (t > 0 && t <= 60 && t % 6 === 0) look -= kick / 2;
      p.pitch = look;
      const buttons = t < 60 ? Button.Fire : 0;
      stepWeapon(p, { ...cmd(buttons), pitch: look }, t);
      p.prevButtons = buttons;
      look += p.weapon.recoilFold;
    }
    // 10 shots climbed 10 kicks, the player took out 5: the view ends back on the start point.
    expect(look + viewRecoil(p).pitch).toBeCloseTo(0, 9);
    expect(p.weapon.recoilPitch).toBeCloseTo(0, 12);
  });

  it('a client that ignores the fold just gets full recovery (the old behaviour)', () => {
    const p = spawn('ar');
    for (let t = 0; t < 300; t++) {
      p.pitch = t < 60 ? -0.0005 * t : -0.03; // pulls down while firing, then never moves
      const buttons = t < 60 ? Button.Fire : 0;
      stepWeapon(p, { ...cmd(buttons), pitch: p.pitch }, t);
      p.prevButtons = buttons;
    }
    expect(p.weapon.recoilPitch).toBe(0);
    expect(p.weapon.recoilComp).toBe(0);
    expect(p.weapon.recoilFold).toBe(0);
  });

  it('firing ends spawn protection', () => {
    const p = spawn('ar');
    p.spawnProtectedUntilTick = 60;
    run(p, 0, 1, Button.Fire);
    expect(p.spawnProtectedUntilTick).toBe(0);
  });

  it('shots start at the eye', () => {
    const p = spawn('ar');
    const s = run(p, 0, 1, Button.Fire)[0]!.shots[0]!;
    expect(s.origin).toEqual({ x: 0, y: 1.65 + BODY.skinM, z: 0 }); // feet spawn on the skin
    expect(s.weapon).toBe('ar');
    expect(s.shotIndex).toBe(0);
  });
});
