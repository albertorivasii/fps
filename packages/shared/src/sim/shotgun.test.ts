import { describe, expect, it } from 'vitest';
import {
  AMMO,
  HITBOX,
  TOTAL_HP,
  WEAPON_IDS,
  SPECIAL_WEAPON_IDS,
  DROP_WEAPON_IDS,
  CLASS_IDS,
  reserveCapRounds,
  secToTicks,
  weaponStats,
} from '../config';
import { Button } from '../protocol/buttons';
import { DEG2RAD, viewDir } from '../math/vec3';
import { applyDamage, damageAtRange } from './damage';
import { hitboxesAt, raycastHitboxes } from './hitbox';
import { pelletDirections } from './shotgun';
import { createPlayerState, heldWeapon, spawnPlayer } from './state';
import type { InputCmd, PlayerState, WeaponStepResult } from './types';
import { currentSpreadDeg, reloadTicks, stepWeapon } from './weapons';

const SG = weaponStats('shotgun');
const PELLETS = SG.pellets!;
const EYE_Y = 1.65;
/** Chest height a "centred" blast is aimed at. */
const CHEST_Y = 1.0;

const spawn = (id = 1): PlayerState =>
  spawnPlayer(createPlayerState(id, 'ar'), { x: 0, y: 0, z: 0 }, 0, 0);
const cmd = (buttons = 0, pitch = 0): InputCmd => ({
  seq: 0,
  renderTick: 0,
  buttons,
  yaw: 0,
  pitch,
  moveX: 0,
  moveZ: 0,
});
function step(p: PlayerState, tick: number, buttons = 0): WeaponStepResult {
  const c = cmd(buttons);
  const r = stepWeapon(p, c, tick);
  p.prevButtons = c.buttons;
  return r;
}
/** A player who spawned with the Super Shotgun class (s13: it is a primary). */
function armed(id = 1): PlayerState {
  return spawnPlayer(createPlayerState(id, 'shotgun'), { x: 0, y: 0, z: 0 }, 0, 0);
}

/** Half a body width: a blast aimed this far to the side of the chest is centred on the body's edge. */
const HALF_BODY = HITBOX.stand.bodyRadius;

/**
 * Damage one blast does to a standing target `d` metres away (pure geometry, real hitboxes), aimed at
 * chest height `offsetX` metres to the side of its centre line, with a `coneDeg` pellet cone.
 */
function blastDamage(
  playerId: number,
  shotIndex: number,
  d: number,
  offsetX = 0,
  coneDeg: number = SG.hipSpreadDeg,
): number {
  // Move the target sideways instead of turning the gun: same geometry, simpler aim.
  const hb = hitboxesAt({ x: -offsetX, y: 0, z: -d }, 'stand');
  const origin = { x: 0, y: EYE_Y, z: 0 };
  const pitch = Math.atan2(CHEST_Y - EYE_Y, d);
  let total = 0;
  for (const dir of pelletDirections(playerId, shotIndex, 0, pitch, coneDeg, PELLETS)) {
    const h = raycastHitboxes(origin, dir, hb, 500);
    if (h) total += damageAtRange('shotgun', h.dist);
  }
  return total;
}
/** 1,200 blasts (6 shooters x 200 shots): lowest, highest, mean and share that kill a full player. */
function blastStats(d: number, offsetX = 0, coneDeg: number = SG.hipSpreadDeg) {
  let min = Infinity;
  let max = 0;
  let sum = 0;
  let kills = 0;
  let n = 0;
  for (let id = 1; id <= 6; id++)
    for (let i = 0; i < 200; i++) {
      const dmg = blastDamage(id, i, d, offsetX, coneDeg);
      min = Math.min(min, dmg);
      max = Math.max(max, dmg);
      sum += dmg;
      if (dmg >= TOTAL_HP) kills++;
      n++;
    }
  return { min, max, mean: sum / n, killShare: kills / n };
}

describe('Super Shotgun config', () => {
  it('is a class (index 3) and keeps weapon index 4 and drop index 3 (wire indices stay stable)', () => {
    expect(WEAPON_IDS.indexOf('shotgun')).toBe(4);
    expect(WEAPON_IDS.slice(0, 4)).toEqual(['sniper', 'ar', 'smg', 'pistol']);
    expect(CLASS_IDS).toEqual(['sniper', 'ar', 'smg', 'shotgun']);
    expect(DROP_WEAPON_IDS.indexOf('shotgun')).toBe(3);
    expect(SPECIAL_WEAPON_IDS).not.toContain('shotgun');
  });

  it('is a two-shell double barrel firing one shell per pull, 10 reserve shells at spawn (s14)', () => {
    expect(SG.magSize).toBe(2);
    expect(SG.roundsPerShot ?? 1).toBe(1);
    expect(SG.spareMags).toBe(5);
    expect(reserveCapRounds('shotgun')).toBe(10);
    expect(SG.fireMode).toBe('semi');
  });

  it('has about 20 pellets in a fixed cone, a quick break-open reload, no zoom and no headshot bonus', () => {
    expect(PELLETS).toBeGreaterThanOrEqual(16);
    expect(PELLETS).toBeLessThanOrEqual(24);
    expect(SG.hipSpreadDeg).toBeGreaterThanOrEqual(3);
    expect(SG.adsSpreadDeg).toBeLessThanOrEqual(SG.hipSpreadDeg);
    expect(SG.adsSpreadDeg).toBeGreaterThanOrEqual(SG.hipSpreadDeg * 0.75); // "a slight tighten"
    expect(SG.adsZoom).toBe(1);
    expect(SG.scopeOverlay).toBe(false);
    expect(SG.headMultiplier).toBe(1);
    expect(SG.reloadSec).toBe(1.2); // D147: 20% faster than 1.5 s
    expect(SG.falloff).not.toBeNull();
  });

  it('leaves the other class/sidearm guns as single-ray guns with the 3-mag cap', () => {
    for (const id of ['sniper', 'ar', 'smg', 'pistol'] as const) {
      const s = weaponStats(id);
      expect(s.pellets).toBeUndefined();
      expect(s.roundsPerShot).toBeUndefined();
      expect(reserveCapRounds(id)).toBe(s.magSize * 3);
    }
    expect(AMMO.reserveCapMags).toBe(3);
  });
});

describe('pellet pattern', () => {
  it('is deterministic: the same (player, shot) gives the same rays on client and server', () => {
    const a = pelletDirections(3, 17, 0.7, -0.2, SG.hipSpreadDeg, PELLETS);
    const b = pelletDirections(3, 17, 0.7, -0.2, SG.hipSpreadDeg, PELLETS);
    expect(a).toHaveLength(PELLETS);
    expect(a).toEqual(b);
    expect(pelletDirections(3, 18, 0.7, -0.2, SG.hipSpreadDeg, PELLETS)).not.toEqual(a);
    expect(pelletDirections(4, 17, 0.7, -0.2, SG.hipSpreadDeg, PELLETS)).not.toEqual(a);
  });

  it('stepWeapon emits exactly those rays (what the client predicts is what the server resolves)', () => {
    const client = armed(5);
    const server = armed(5);
    const rc = step(client, 100, Button.Fire);
    const rs = step(server, 100, Button.Fire);
    expect(rc.shots).toHaveLength(1);
    expect(rc.shots[0]!.pellets).toHaveLength(PELLETS);
    expect(rc.shots[0]).toEqual(rs.shots[0]);
    expect(rc.shots[0]!.pellets).toEqual(
      pelletDirections(5, rc.shots[0]!.shotIndex, 0, 0, SG.hipSpreadDeg, PELLETS),
    );
    // The blast's own direction is the centre of the cone.
    const c = rc.shots[0]!.dir;
    const f = viewDir(0, 0);
    expect(c.x).toBeCloseTo(f.x, 9);
    expect(c.y).toBeCloseTo(f.y, 9);
    expect(c.z).toBeCloseTo(f.z, 9);
  });

  it('keeps every pellet a unit vector inside the cone, and fills the cone', () => {
    const cone = SG.hipSpreadDeg * DEG2RAD;
    for (const [yaw, pitch] of [
      [0, 0],
      [2.1, 0.6],
      [-1.3, -1.2],
    ] as const) {
      const f = viewDir(yaw, pitch);
      let widest = 0;
      for (let i = 0; i < 50; i++) {
        for (const d of pelletDirections(2, i, yaw, pitch, SG.hipSpreadDeg, PELLETS)) {
          expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(1, 9);
          const ang = Math.acos(Math.min(1, d.x * f.x + d.y * f.y + d.z * f.z));
          expect(ang).toBeLessThanOrEqual(cone + 1e-9);
          widest = Math.max(widest, ang);
        }
      }
      expect(widest).toBeGreaterThan(cone * 0.95);
    }
  });

  it('spreads evenly: every blast has pellets in all four quadrants and near the centre', () => {
    for (let i = 0; i < 100; i++) {
      const ds = pelletDirections(1, i, 0, 0, SG.hipSpreadDeg, PELLETS);
      const q = [0, 0, 0, 0];
      let inner = 0;
      for (const d of ds) {
        q[(d.x > 0 ? 1 : 0) + (d.y > 0 ? 2 : 0)]!++;
        if (Math.hypot(d.x, d.y) < Math.tan((SG.hipSpreadDeg * DEG2RAD) / 2)) inner++;
      }
      expect(Math.min(...q)).toBeGreaterThanOrEqual(2);
      expect(inner).toBeGreaterThanOrEqual(3);
      expect(inner).toBeLessThanOrEqual(8);
    }
  });

  it('uses a fixed cone: no movement, airborne or crouch modifiers; ADS tightens it slightly', () => {
    const p = armed();
    expect(currentSpreadDeg(p)).toBe(SG.hipSpreadDeg);
    p.vel = { x: 5, y: 0, z: 0 };
    expect(currentSpreadDeg(p)).toBe(SG.hipSpreadDeg);
    p.grounded = false;
    expect(currentSpreadDeg(p)).toBe(SG.hipSpreadDeg);
    p.stance = 'crouch';
    p.weapon.burstCount = 5;
    expect(currentSpreadDeg(p)).toBe(SG.hipSpreadDeg);
    p.weapon.adsT = 1;
    expect(currentSpreadDeg(p)).toBe(SG.adsSpreadDeg);
    // The class guns still have modifiers (airborne applies to all of them; the AR and SMG no longer
    // have a walking penalty, D137).
    const q = spawn();
    const still = currentSpreadDeg(q);
    q.grounded = false;
    expect(currentSpreadDeg(q)).toBeGreaterThan(still);
  });
});

describe('blast damage by range (standing target, real hitboxes, 1,200 blasts per cell)', () => {
  const HIP = SG.hipSpreadDeg;
  const ADS = SG.adsSpreadDeg;
  const full = PELLETS * SG.bodyDamage;

  it('tuned against 150 HP: 20 x 18 = 360 point blank, full damage to 10 m, x0.25 from 20 m', () => {
    expect(TOTAL_HP).toBe(150);
    expect(full).toBe(360);
    expect(SG.falloff).toEqual({ startM: 10, endM: 20, minMult: 0.25 });
    expect(HIP).toBe(3);
    expect(ADS).toBe(2.75);
  });

  it('3 m: nearly every pellet lands and it kills a full-HP player outright', () => {
    const s = blastStats(3);
    expect(s.min).toBeGreaterThanOrEqual(TOTAL_HP);
    expect(s.mean).toBeGreaterThan(full * 0.9);
  });

  it('centred on the chest it always kills out to 10 m, from the hip or aimed', () => {
    for (const cone of [HIP, ADS])
      for (const d of [2, 4, 6, 8, 9, 10])
        expect(blastStats(d, 0, cone).min, `${d} m, ${cone} deg`).toBeGreaterThanOrEqual(TOTAL_HP);
    // With room to spare: the weakest hip blast at 10 m still does about 200.
    expect(blastStats(10).min).toBeGreaterThanOrEqual(190);
  });

  it('aimed at the edge of the body (half a body width off) it still does >= 120 out to 10 m', () => {
    for (const cone of [HIP, ADS])
      for (const d of [2, 4, 6, 8, 9, 10]) {
        const s = blastStats(d, HALF_BODY, cone);
        expect(s.min, `${d} m, ${cone} deg`).toBeGreaterThanOrEqual(120);
        // Half the pattern misses, so it usually still kills up close but not always.
        expect(s.mean, `${d} m, ${cone} deg`).toBeGreaterThan(TOTAL_HP);
      }
  });

  it('12-14 m: the kill fades out (likely at 12 m, rare by 14 m)', () => {
    expect(blastStats(12).killShare).toBeGreaterThan(0.75);
    const s13 = blastStats(13);
    expect(s13.killShare).toBeGreaterThan(0.1);
    expect(s13.killShare).toBeLessThan(0.5);
    expect(blastStats(14).killShare).toBeLessThan(0.05);
  });

  it('15 m and beyond: never kills, from the hip or aimed', () => {
    for (const cone of [HIP, ADS])
      for (const d of [15, 16, 18, 20, 25])
        for (const off of [0, HALF_BODY / 2])
          expect(blastStats(d, off, cone).max, `${d} m, ${cone} deg`).toBeLessThan(TOTAL_HP);
  });

  it('20 m and 25 m: chip damage', () => {
    const s20 = blastStats(20);
    const s25 = blastStats(25);
    expect(s20.mean).toBeLessThan(TOTAL_HP * 0.2);
    expect(s20.max).toBeLessThan(TOTAL_HP * 0.3);
    expect(s25.mean).toBeLessThan(TOTAL_HP * 0.12);
    expect(s25.max).toBeLessThan(TOTAL_HP * 0.2);
    expect(s25.mean).toBeLessThan(s20.mean);
  });

  it('falls off monotonically on average', () => {
    const means = [2, 3, 5, 8, 10, 12, 15, 20, 25].map((d) => blastStats(d).mean);
    for (let i = 1; i < means.length; i++) expect(means[i]!).toBeLessThanOrEqual(means[i - 1]!);
  });

  it('applies as one hit: a 3 m blast takes a fresh player from full to dead in one applyDamage', () => {
    const target = spawn(2);
    expect(target.shield + target.health).toBe(TOTAL_HP);
    const r = applyDamage(
      target,
      { base: blastDamage(1, 0, 3), weapon: 'shotgun', tick: 10 },
      false,
    );
    expect(r.killed).toBe(true);
    expect(r.dealt).toBe(TOTAL_HP);
    expect(target.alive).toBe(false);
  });

  it('gives pellets no headshot bonus', () => {
    const a = spawn(2);
    const b = spawn(3);
    const body = applyDamage(a, { base: 40, weapon: 'shotgun', tick: 1 }, false).dealt;
    const head = applyDamage(b, { base: 40, weapon: 'shotgun', tick: 1 }, true).dealt;
    expect(head).toBe(body);
  });
});

describe('Super Shotgun as a class (s13)', () => {
  it('spawns in the primary slot with 2 loaded + 10 spare shells, no special gun', () => {
    const p = armed();
    expect(p.weapon.primary).toBe('shotgun');
    expect(p.weapon.active).toBe('primary');
    expect(heldWeapon(p)).toBe('shotgun');
    expect(p.weapon.primaryAmmo).toEqual({ mag: 2, reserve: 10 });
    expect(p.weapon.specialAmmo).toBeNull();
  });

  it('fires twelve single-shell blasts from a fresh spawn, reloading between them, then swaps to the pistol', () => {
    const p = armed();
    let blasts = 0;
    for (let t = 10; t < 10 + 60 * 12; t++) {
      const r = step(p, t, t % 4 === 0 ? Button.Fire : 0);
      blasts += r.shots.filter((sh) => sh.weapon === 'shotgun').length;
    }
    expect(blasts).toBe(12);
    expect(p.weapon.primaryAmmo).toEqual({ mag: 0, reserve: 0 });
    // Out of shells: like any primary it stays carried and the pistol comes up (doc 09).
    expect(p.weapon.primary).toBe('shotgun');
    expect(p.weapon.active).toBe('pistol');
  });

  it('one pull uses one shell; the second pull the other, then one break-open reload refills both', () => {
    const p = armed();
    step(p, 10, Button.Fire);
    expect(p.weapon.primaryAmmo).toEqual({ mag: 1, reserve: 10 });
    const second = 10 + secToTicks(SG.fireIntervalSec) + 1;
    step(p, second - 1, 0); // release the trigger: semi-auto, one shell per press
    expect(step(p, second, Button.Fire).shots).toHaveLength(1);
    expect(p.weapon.primaryAmmo).toEqual({ mag: 0, reserve: 10 });
    expect(step(p, second + 1, 0).reloadStarted).toBe(true);
    expect(step(p, second + 1 + reloadTicks('shotgun'), 0).reloadFinished).toBe(true);
    expect(p.weapon.primaryAmmo).toEqual({ mag: 2, reserve: 8 });
  });
});
