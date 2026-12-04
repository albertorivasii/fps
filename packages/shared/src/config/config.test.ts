import { describe, expect, it } from 'vitest';
import {
  HEALTH,
  MELEE,
  TOTAL_HP,
  WEAPONS,
  MOVEMENT,
  SNAPSHOT_EVERY_N_TICKS,
  DROPS,
  secToTicks,
} from './index';

// Cross-checks the derived rows of the doc 08 stat table against the config numbers.
const shotsToKill = (dmg: number) => Math.ceil(TOTAL_HP / dmg - 1e-9);

describe('weapon config matches doc 08', () => {
  it.each([
    ['sniper', 1, 1],
    ['ar', 5, 4], // D147 (was 6/4)
    ['smg', 6, 4], // D147 (was 7/5)
    ['pistol', 5, 4],
  ] as const)('%s shots to kill body/head = %i/%i', (id, body, head) => {
    const w = WEAPONS[id];
    expect(shotsToKill(w.bodyDamage)).toBe(body);
    expect(shotsToKill(w.bodyDamage * w.headMultiplier)).toBe(head);
  });

  it('player HP is 50 shield + 100 health, refilling the shield in 2 s', () => {
    expect(HEALTH.maxShield).toBe(50);
    expect(HEALTH.maxHealth).toBe(100);
    expect(TOTAL_HP).toBe(150);
    expect(HEALTH.maxShield / HEALTH.shieldRegenPerSec).toBe(2);
  });

  it('melee is 100 damage: it breaks a full shield, and two hits kill', () => {
    expect(MELEE.damage).toBe(100);
    expect(MELEE.damage).toBeGreaterThanOrEqual(HEALTH.maxShield);
    expect(MELEE.damage).toBeLessThan(TOTAL_HP);
    expect(Math.ceil(TOTAL_HP / MELEE.damage)).toBe(2);
  });

  it('derived movement and tick numbers are consistent', () => {
    expect(MOVEMENT.jumpVelocity ** 2 / (2 * MOVEMENT.gravity)).toBeCloseTo(MOVEMENT.jumpHeight);
    expect(SNAPSHOT_EVERY_N_TICKS).toBe(2);
    expect(secToTicks(DROPS.interactHoldSec)).toBe(DROPS.interactHoldTicks);
  });
});
