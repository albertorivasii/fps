// s17 Revolver: the alternative secondary. One shot anywhere on the body within its range, no ADS,
// hard to land (doc 08). Sim-level checks; the server combat path is in apps/server combat tests.
import { describe, expect, it } from 'vitest';
import { HEALTH, SPREAD, WEAPONS, secToTicks } from '../config';
import {
  DEFAULT_SECONDARY,
  SECONDARY_IDS,
  WEAPON_IDS,
  isSecondaryId,
  reserveCapRounds,
} from '../config/weapons';
import type { WeaponStats } from '../config/weapons';
import { Button } from '../protocol/buttons';
import { DEG2RAD } from '../math/vec3';
import { bodyZoneMultiplier, damageAtRange } from './damage';
import { eyePos, hitboxesAt, raycastHitboxes } from './hitbox';
import { createPlayerState, heldWeapon, spawnPlayer } from './state';
import type { InputCmd, PlayerState, WeaponStepResult } from './types';
import {
  FIRE_INTERVAL_TICKS,
  SWAP_TICKS,
  currentSpreadDeg,
  reloadTicks,
  shotDirection,
  stepWeapon,
  swapTicksTo,
} from './weapons';

const R: WeaponStats = WEAPONS.revolver;
const TOTAL_HP = HEALTH.maxShield + HEALTH.maxHealth;

const spawnWith = (secondary: 'pistol' | 'revolver', id = 1): PlayerState =>
  spawnPlayer(createPlayerState(id, 'ar', secondary), { x: 0, y: 0, z: 0 }, 0, 0);
const cmd = (buttons = 0): InputCmd => ({
  seq: 0,
  renderTick: 0,
  buttons,
  yaw: 0,
  pitch: 0,
  moveX: 0,
  moveZ: 0,
});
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
    p.prevButtons = c.buttons;
  }
  return out;
}
const shotCount = (rs: WeaponStepResult[]) => rs.reduce((n, r) => n + r.shots.length, 0);

/** Spawns with the revolver and swaps to it; returns the first tick it can fire. */
function holdingRevolver(id = 1): { p: PlayerState; t: number } {
  const p = spawnWith('revolver', id);
  run(p, 0, 1, Button.SelectPistol);
  const t = swapTicksTo('revolver') + 1;
  run(p, 1, t, 0);
  expect(heldWeapon(p)).toBe('revolver');
  return { p, t };
}

describe('revolver config (s17)', () => {
  it('is appended to the weapon ids and is the second secondary', () => {
    expect(WEAPON_IDS.indexOf('revolver')).toBe(WEAPON_IDS.length - 1);
    expect(SECONDARY_IDS).toEqual(['pistol', 'revolver']);
    expect(DEFAULT_SECONDARY).toBe('pistol');
    expect(isSecondaryId('revolver')).toBe(true);
    expect(isSecondaryId('pistol')).toBe(true);
    for (const bad of ['ar', 'sniper', 'Revolver', '', 1, null, undefined])
      expect(isSecondaryId(bad)).toBe(false);
  });

  it('one shot kills a full-HP player anywhere on the body out to 35 m (and ~38 m)', () => {
    const zones = [
      { headshot: true }, // head
      { headshot: false }, // chest, shoulders, arms (the capsule)
      { headshot: false, lowerBody: true }, // stomach, hips
      { headshot: false, lowerBody: true, legshot: true }, // legs, feet
    ];
    for (const dist of [0, 5, 10, 20, 30, 35, 37, 38]) {
      for (const zone of zones) {
        const head = zone.headshot ? R.headMultiplier : 1;
        const dmg = damageAtRange('revolver', dist) * bodyZoneMultiplier('revolver', zone) * head;
        expect(dmg, `${dist} m ${JSON.stringify(zone)}`).toBeGreaterThanOrEqual(TOTAL_HP);
      }
    }
    // No zone multiplier at all (only the sniper sets one).
    expect(R.legMultiplier).toBeUndefined();
    expect(R.lowerBodyMultiplier).toBeUndefined();
    expect(R.headMultiplier).toBeGreaterThanOrEqual(1);
  });

  it('long range is not a guaranteed kill: falloff from 35 m, 80 from 60 m', () => {
    expect(damageAtRange('revolver', 40)).toBeLessThan(TOTAL_HP);
    expect(damageAtRange('revolver', 50)).toBeLessThan(TOTAL_HP);
    expect(damageAtRange('revolver', 60)).toBeCloseTo(R.bodyDamage * 0.5, 9);
    expect(damageAtRange('revolver', 100)).toBeCloseTo(80, 9);
  });

  it('through a wall (D187, x0.5) it never one-shots', () => {
    expect(R.wallMultiplier).toBe(0.5);
    expect(damageAtRange('revolver', 0) * R.wallMultiplier!).toBeLessThan(TOTAL_HP);
  });

  it('is hard to use: no ADS, slow hammer, 6 rounds, long reload, slow draw, big kick', () => {
    expect(R.noAds).toBe(true);
    expect(R.fireMode).toBe('semi');
    expect(R.fireIntervalSec).toBeGreaterThanOrEqual(0.8);
    expect(R.magSize).toBe(6);
    expect(R.reloadSec).toBeGreaterThan(WEAPONS.pistol.reloadSec);
    expect(R.swapSec).toBeGreaterThan(0.35);
    expect(R.hipSpreadDeg).toBeGreaterThanOrEqual(1.5);
    expect(R.recoilKickDeg).toBeGreaterThan(WEAPONS.pistol.recoilKickDeg * 4);
    expect(reserveCapRounds('revolver')).toBe(18);
  });
});

describe('revolver sim (s17)', () => {
  it('spawns in the secondary slot with a full cylinder and 18 spare', () => {
    const p = spawnWith('revolver');
    expect(p.secondary).toBe('revolver');
    expect(p.weapon.secondary).toBe('revolver');
    expect(p.weapon.pistolAmmo).toEqual({ mag: 6, reserve: 18 });
    expect(heldWeapon(p)).toBe('ar');
    // The default is the pistol.
    const q = spawnPlayer(createPlayerState(2, 'ar'), { x: 0, y: 0, z: 0 }, 0, 0);
    expect(q.weapon.secondary).toBe('pistol');
    expect(q.weapon.pistolAmmo).toEqual({ mag: 12, reserve: 36 });
  });

  it('a changed selection applies only at the next spawn', () => {
    const p = spawnWith('pistol');
    p.secondary = 'revolver';
    expect(p.weapon.secondary).toBe('pistol');
    spawnPlayer(p, { x: 0, y: 0, z: 0 }, 0, 0);
    expect(p.weapon.secondary).toBe('revolver');
  });

  it('takes 0.6 s to draw (the pistol 0.35 s)', () => {
    expect(swapTicksTo('revolver')).toBe(secToTicks(0.6));
    expect(swapTicksTo('pistol')).toBe(SWAP_TICKS);
    expect(swapTicksTo('ar')).toBe(SWAP_TICKS);
    const p = spawnWith('revolver');
    run(p, 0, 1, Button.SelectPistol);
    expect(p.weapon.swapEndTick).toBe(swapTicksTo('revolver'));
    // Firing is blocked for the whole draw.
    expect(shotCount(run(p, 1, swapTicksTo('revolver'), (t) => (t % 2 ? Button.Fire : 0)))).toBe(0);
    // Back to the primary at the normal speed.
    const t = swapTicksTo('revolver') + 5;
    run(p, t, t + 1, Button.SelectPrimary);
    expect(p.weapon.swapEndTick).toBe(t + SWAP_TICKS);
  });

  it('ADS does nothing: adsT stays 0 and the spread stays the hip cone', () => {
    const { p, t } = holdingRevolver();
    run(p, t, t + 60, Button.Ads);
    expect(p.weapon.adsT).toBe(0);
    expect(currentSpreadDeg(p)).toBeCloseTo(R.hipSpreadDeg, 9);
    // Aiming and firing: the shot uses the hip cone and adsT is still 0.
    const rs = run(p, t + 60, t + 61, Button.Ads | Button.Fire);
    expect(shotCount(rs)).toBe(1);
    expect(p.weapon.adsT).toBe(0);
    // The pistol does aim.
    const q = spawnWith('pistol');
    run(q, 0, 1, Button.SelectPistol);
    run(q, 1, 80, Button.Ads);
    expect(q.weapon.adsT).toBe(1);
  });

  it('spread blooms like other guns: x1.5 moving, x2.5 airborne, x0.75 crouched', () => {
    const { p } = holdingRevolver();
    expect(currentSpreadDeg(p)).toBeCloseTo(1.5, 9);
    p.vel = { x: 4, y: 0, z: 0 };
    expect(currentSpreadDeg(p)).toBeCloseTo(1.5 * SPREAD.movingMult, 9);
    p.grounded = false;
    expect(currentSpreadDeg(p)).toBeCloseTo(1.5 * SPREAD.airborneMult, 9);
    p.grounded = true;
    p.vel = { x: 0, y: 0, z: 0 };
    p.stance = 'crouch';
    expect(currentSpreadDeg(p)).toBeCloseTo(1.5 * 0.75, 9);
  });

  it('fires once per 0.9 s (54 ticks), semi-auto, kicks 6 degrees, six rounds then a 2.6 s reload', () => {
    expect(FIRE_INTERVAL_TICKS.revolver).toBe(54);
    const { p, t } = holdingRevolver();
    // Holding the trigger fires once.
    expect(shotCount(run(p, t, t + 200, Button.Fire))).toBe(1);
    expect(p.weapon.recoilPitch).toBeLessThan(6 * DEG2RAD); // recovering by now
    // A perfect clicker gets 6 shots, 54 ticks apart, then the gun reloads on its own.
    const q = holdingRevolver(2);
    const fired: number[] = [];
    let last = -1;
    for (let tick = q.t; tick < q.t + 6 * 54 + 10; tick++) {
      const ready = tick >= q.p.weapon.nextFireTick && last !== tick - 1;
      const rs = run(q.p, tick, tick + 1, ready ? Button.Fire : 0);
      if (ready) last = tick;
      if (rs[0]!.shots.length) {
        fired.push(tick);
        if (fired.length === 1) expect(q.p.weapon.recoilPitch).toBeCloseTo(6 * DEG2RAD, 9);
      }
    }
    expect(fired).toHaveLength(6);
    for (let i = 1; i < 6; i++) expect(fired[i]! - fired[i - 1]!).toBe(54);
    expect(q.p.weapon.pistolAmmo.mag).toBe(0);
    expect(q.p.weapon.reloadEndTick).not.toBeNull();
    expect(reloadTicks('revolver')).toBe(secToTicks(2.6));
  });
});

/**
 * First-shot hit rate on a standing player (real stand hitboxes), aimed dead centre on the chest
 * (1.1 m), over many spread seeds. This is the "hard to hit" check: the revolver's 1.5 degree hip
 * cone (no ADS to tighten it) misses often past ~20 m, and far more while moving or jumping. The
 * pistol ADS cone (0.6 degrees) is the comparison.
 */
function hitRate(spreadDeg: number, rangeM: number, n = 2000): number {
  const eye = eyePos({ pos: { x: 0, y: 0, z: 0 }, stance: 'stand' });
  const hb = hitboxesAt({ x: 0, y: 0, z: -rangeM }, 'stand');
  const pitch = Math.atan2(1.1 - eye.y, rangeM);
  let hits = 0;
  for (let i = 0; i < n; i++) {
    const dir = shotDirection(7, i, 0, pitch, spreadDeg);
    if (raycastHitboxes(eye, dir, hb, rangeM + 2)) hits++;
  }
  return hits / n;
}

describe('revolver accuracy (s17, doc 08 table)', () => {
  const hip = R.hipSpreadDeg;
  const cases = {
    standing: hip,
    moving: hip * SPREAD.movingMult,
    airborne: hip * SPREAD.airborneMult,
    crouched: hip * 0.75,
  } as const;

  // Doc 08 lists the rates (10 / 20 / 30 m): standing 100 / 63 / 39%, moving 84 / 39 / 21%,
  // airborne (×1.5 since the s17 air-accuracy change, same as moving) 84 / 39 / 21%, crouched
  // 100 / 84 / 56%; the pistol aimed 100% at all three.
  it('first-shot hit rates on a standing body (chest aim)', () => {
    const rate: Record<string, Record<number, number>> = {};
    for (const [k, spread] of Object.entries(cases)) {
      rate[k] = {};
      for (const range of [10, 20, 30]) rate[k]![range] = hitRate(spread, range);
    }
    const pistolAds = [10, 20, 30].map((r) => hitRate(WEAPONS.pistol.adsSpreadDeg, r));
    // Reliable up close, a coin flip or worse at 20-30 m, poor on the move or in the air.
    expect(rate.standing![10]).toBeGreaterThan(0.9);
    expect(rate.standing![20]).toBeLessThan(0.85);
    expect(rate.standing![30]).toBeLessThan(0.6);
    expect(rate.moving![20]).toBeLessThan(rate.standing![20]!);
    expect(rate.airborne![20]).toBeLessThan(rate.standing![20]!);
    expect(rate.airborne![30]).toBeLessThan(0.3);
    // The pistol, aimed, is much more accurate at range.
    expect(pistolAds[2]!).toBeGreaterThan(rate.standing![30]! + 0.3);
  });
});
