import { describe, expect, it } from 'vitest';
import { HEALTH, TOTAL_HP, WEAPONS, secToTicks } from '../config';
import { applyDamage, damageAtRange, falloffMult, regenShield } from './damage';
import { createPlayerState, spawnPlayer } from './state';
import type { PlayerState } from './types';

const fresh = (): PlayerState =>
  spawnPlayer(createPlayerState(1, 'ar'), { x: 0, y: 0, z: 0 }, 0, 0);

describe('damageAtRange (doc 08 falloff)', () => {
  it('AR: 100% to 30 m, 70% at 60 m, linear between, flat beyond', () => {
    expect(damageAtRange('ar', 0)).toBe(30);
    expect(damageAtRange('ar', 30)).toBe(30);
    expect(damageAtRange('ar', 45)).toBeCloseTo(30 * 0.85);
    expect(damageAtRange('ar', 60)).toBeCloseTo(21);
    expect(damageAtRange('ar', 200)).toBeCloseTo(21);
  });
  it('SMG: 100% to 10 m, 55% at 25 m', () => {
    expect(damageAtRange('smg', 10)).toBe(27);
    expect(damageAtRange('smg', 25)).toBeCloseTo(27 * 0.55);
  });
  it('pistol: 100% to 15 m, 60% at 35 m', () => {
    expect(falloffMult('pistol', 15)).toBe(1);
    expect(falloffMult('pistol', 25)).toBeCloseTo(0.8);
    expect(falloffMult('pistol', 35)).toBeCloseTo(0.6);
  });
  it('sniper has no falloff', () => {
    expect(damageAtRange('sniper', 500)).toBe(250);
  });
  it('design check: the SMG wins up close, the AR from 20 m out (150 HP, body shots)', () => {
    const ttk = (w: 'ar' | 'smg', d: number) =>
      (Math.ceil(TOTAL_HP / damageAtRange(w, d) - 1e-9) - 1) * WEAPONS[w].fireIntervalSec;
    for (const d of [0, 5, 10]) expect(ttk('smg', d)).toBeLessThan(ttk('ar', d));
    for (const d of [20, 25, 35, 50]) expect(ttk('ar', d)).toBeLessThan(ttk('smg', d));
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

  // 150 HP (50 shield + 100 health). At 200 HP these were 8/6, 10/7 and 7/5.
  it.each([
    ['ar', 5, 4],
    ['smg', 6, 4],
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
