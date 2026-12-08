import { describe, expect, it } from 'vitest';
import { FIRE_INTERVAL_TICKS } from './weapons';
import { HEALTH, TOTAL_HP, WEAPONS, secToTicks } from '../config';
import { applyDamage, bodyZoneMultiplier, damageAtRange, falloffMult, regenShield } from './damage';
import { createPlayerState, spawnPlayer } from './state';
import type { PlayerState } from './types';

const fresh = (): PlayerState =>
  spawnPlayer(createPlayerState(1, 'ar'), { x: 0, y: 0, z: 0 }, 0, 0);

describe('damageAtRange (doc 08 falloff)', () => {
  it('AR: 100% to 40 m, 85% at 70 m, linear between, flat beyond (D190)', () => {
    expect(damageAtRange('ar', 0)).toBe(38);
    expect(damageAtRange('ar', 40)).toBe(38);
    expect(damageAtRange('ar', 55)).toBeCloseTo(38 * 0.925);
    expect(damageAtRange('ar', 70)).toBeCloseTo(32.3);
    expect(damageAtRange('ar', 200)).toBeCloseTo(32.3);
  });
  it('SMG: 100% to 12 m, 60% at 25 m (D190)', () => {
    expect(damageAtRange('smg', 12)).toBe(40);
    expect(damageAtRange('smg', 18.5)).toBeCloseTo(40 * 0.8);
    expect(damageAtRange('smg', 25)).toBeCloseTo(24);
    expect(damageAtRange('smg', 100)).toBeCloseTo(24);
  });
  it('pistol: 100% to 15 m, 60% at 35 m', () => {
    expect(falloffMult('pistol', 15)).toBe(1);
    expect(falloffMult('pistol', 25)).toBeCloseTo(0.8);
    expect(falloffMult('pistol', 35)).toBeCloseTo(0.6);
  });
  it('sniper has no falloff', () => {
    expect(damageAtRange('sniper', 500)).toBe(250);
  });
  // Shots to kill a full 150 HP player with body shots at range `d` (falloff included).
  const bodyShots = (w: 'ar' | 'smg', d: number) =>
    Math.ceil(TOTAL_HP / damageAtRange(w, d) - 1e-9);
  /** Ideal body-shot TTK in ticks (what the server actually runs). */
  const ttkTicks = (w: 'ar' | 'smg', d: number) => (bodyShots(w, d) - 1) * FIRE_INTERVAL_TICKS[w];

  it('D190: AR 4 body shots to 42 m then 5; SMG 4 to 14 m, 5 to 20 m, then 6 and 7', () => {
    for (const d of [0, 10, 20, 30, 40, 42]) expect(bodyShots('ar', d)).toBe(4);
    for (const d of [43, 60, 200]) expect(bodyShots('ar', d)).toBe(5);
    for (const d of [0, 5, 12, 14]) expect(bodyShots('smg', d)).toBe(4);
    for (const d of [15, 18, 20]) expect(bodyShots('smg', d)).toBe(5);
    for (const d of [21, 24]) expect(bodyShots('smg', d)).toBe(6);
    for (const d of [25, 40, 100]) expect(bodyShots('smg', d)).toBe(7);
  });

  it('design check (150 HP, body shots): the SMG wins inside 20 m, the AR from 21 m out', () => {
    // 4 AR shots = 3 x 6 ticks (300 ms) to 42 m; SMG 4 shots = 3 x 4 ticks (200 ms) to 14 m.
    expect(ttkTicks('ar', 0)).toBe(18);
    for (const d of [0, 5, 10, 14, 15, 18, 20])
      expect(ttkTicks('smg', d)).toBeLessThan(ttkTicks('ar', d));
    for (const d of [21, 24, 25, 35, 42])
      expect(ttkTicks('ar', d)).toBeLessThan(ttkTicks('smg', d));
    // Past 42 m (longer than any lane) they tie on paper; the SMG's spread loses there.
    for (const d of [50, 100]) expect(ttkTicks('ar', d)).toBeLessThanOrEqual(ttkTicks('smg', d));
  });
});

describe('applyDamage', () => {
  it('hits shield first and overflows into health in the same hit', () => {
    const p = fresh();
    p.shield = 10;
    const r = applyDamage(p, { base: 30, weapon: 'pistol', tick: 5 }, false);
    expect(p.shield).toBe(0);
    expect(p.health).toBe(80);
    expect(r).toEqual({
      dealt: 30,
      shieldDealt: 10,
      healthDealt: 20,
      killed: false,
      shieldBroken: true,
    });
    expect(p.lastDamageTick).toBe(5);
  });

  it('headshot multiplier applies with or without shield', () => {
    const p = fresh();
    applyDamage(p, { base: 25, weapon: 'ar', tick: 1 }, true);
    expect(p.shield).toBeCloseTo(HEALTH.maxShield - 37.5);
    const q = fresh();
    q.shield = 0;
    applyDamage(q, { base: 30, weapon: 'pistol', tick: 1 }, true);
    expect(q.health).toBe(55);
  });

  it('melee is exactly 100 with no headshot multiplier (D17)', () => {
    const p = fresh();
    const r = applyDamage(p, { base: 100, weapon: 'melee', tick: 1 }, true);
    expect(r.dealt).toBe(100);
    expect(p.shield).toBe(0);
    // The part of the hit the shield (50) does not absorb carries into health.
    expect(p.health).toBe(TOTAL_HP - 100);
    expect(p.alive).toBe(true);
    expect(applyDamage(p, { base: 100, weapon: 'melee', tick: 2 }, false).killed).toBe(true);
  });

  it('sniper body shot kills a full-HP player (D20)', () => {
    const p = fresh();
    const r = applyDamage(p, { base: 250, weapon: 'sniper', tick: 1 }, false);
    expect(r.killed).toBe(true);
    expect(r.dealt).toBe(TOTAL_HP); // overkill is not counted
    expect(p.alive).toBe(false);
    expect(p.health).toBe(0);
  });

  it('sniper: one shot from the bottom of the chest up, two below it (s12)', () => {
    const shot = (zone: { headshot: boolean; legshot?: boolean; lowerBody?: boolean }) => {
      const p = fresh();
      const base = damageAtRange('sniper', 40) * bodyZoneMultiplier('sniper', zone);
      return { p, r: applyDamage(p, { base, weapon: 'sniper', tick: 1 }, zone.headshot) };
    };
    // Head and chest kill.
    expect(shot({ headshot: true }).r.killed).toBe(true);
    expect(shot({ headshot: false, legshot: false, lowerBody: false }).r.killed).toBe(true);
    // Stomach/hips (below the chest, above the waist) and legs: 125, alive, second shot kills.
    for (const zone of [
      { headshot: false, legshot: false, lowerBody: true },
      { headshot: false, legshot: true, lowerBody: true },
    ]) {
      const { p, r } = shot(zone);
      expect(r.dealt).toBe(125);
      expect(r.killed).toBe(false);
      expect(p.health).toBe(TOTAL_HP - 125);
      expect(applyDamage(p, { base: r.dealt, weapon: 'sniper', tick: 2 }, false).killed).toBe(true);
    }
  });

  it('body zones: only the sniper sets one; AR, SMG, pistol and shotgun are 1 everywhere', () => {
    expect(WEAPONS.sniper.lowerBodyMultiplier).toBe(0.5);
    expect(bodyZoneMultiplier('sniper', { headshot: false, legshot: true, lowerBody: true })).toBe(
      0.5,
    );
    expect(bodyZoneMultiplier('sniper', { headshot: true })).toBe(1);
    for (const w of ['ar', 'smg', 'pistol', 'shotgun'] as const)
      for (const legshot of [false, true])
        for (const lowerBody of [false, true])
          expect(bodyZoneMultiplier(w, { headshot: false, legshot, lowerBody })).toBe(1);
  });

  // 150 HP (50 shield + 100 health), through the real shield-then-health path. D168: AR 34 (head
  // 51), SMG 40 (head 56); D167 AR 4/3, D161 3/2, D147 5/4 and 6/4, at 200 HP 8/6 and 10/7.
  it.each([
    ['ar', 4, 3],
    ['smg', 4, 3],
    ['pistol', 5, 4],
  ] as const)('%s kills in %i body / %i head shots at full damage', (w, body, head) => {
    for (const [n, hs] of [
      [body, false],
      [head, true],
    ] as const) {
      const p = fresh();
      for (let i = 0; i < n - 1; i++)
        applyDamage(p, { base: WEAPONS[w].bodyDamage, weapon: w, tick: i }, hs);
      expect(p.alive).toBe(true);
      expect(applyDamage(p, { base: WEAPONS[w].bodyDamage, weapon: w, tick: n }, hs).killed).toBe(
        true,
      );
    }
  });

  it('spawn-protected and dead targets take nothing', () => {
    const p = fresh();
    p.spawnProtectedUntilTick = 60;
    expect(applyDamage(p, { base: 50, weapon: 'ar', tick: 59 }, false).dealt).toBe(0);
    expect(p.shield).toBe(HEALTH.maxShield);
    expect(applyDamage(p, { base: 50, weapon: 'ar', tick: 60 }, false).dealt).toBe(50);
    p.alive = false;
    expect(applyDamage(p, { base: 50, weapon: 'ar', tick: 61 }, false).dealt).toBe(0);
  });
});

describe('regenShield', () => {
  it('waits 4 s after the last damage, then refills at 25/s (empty to full in 2 s)', () => {
    const p = fresh();
    const fullTicks = secToTicks(HEALTH.maxShield / HEALTH.shieldRegenPerSec);
    expect(fullTicks).toBe(120); // the 2 s refill is deliberate: retune the rate with the shield size
    applyDamage(p, { base: HEALTH.maxShield + 50, weapon: 'ar', tick: 100 }, false);
    expect(p.shield).toBe(0);
    expect(p.health).toBe(50);
    const delay = secToTicks(HEALTH.shieldRegenDelaySec);
    let tick = 101;
    for (; tick < 100 + delay; tick++) regenShield(p, tick);
    expect(p.shield).toBe(0);
    for (let i = 0; i < fullTicks / 2; i++, tick++) regenShield(p, tick);
    expect(p.shield).toBeCloseTo(HEALTH.maxShield / 2);
    for (let i = 0; i < fullTicks / 2; i++, tick++) regenShield(p, tick);
    expect(p.shield).toBeCloseTo(HEALTH.maxShield);
    for (let i = 0; i < 60; i++, tick++) regenShield(p, tick);
    expect(p.shield).toBe(HEALTH.maxShield);
    expect(p.health).toBe(50); // health never regenerates
  });

  it('new damage restarts the delay', () => {
    const p = fresh();
    applyDamage(p, { base: 20, weapon: 'ar', tick: 0 }, false);
    for (let t = 1; t < 239; t++) regenShield(p, t);
    applyDamage(p, { base: 10, weapon: 'ar', tick: 239 }, false);
    regenShield(p, 240);
    expect(p.shield).toBe(HEALTH.maxShield - 30);
  });
});
