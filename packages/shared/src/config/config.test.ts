import { describe, expect, it } from 'vitest';
import {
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
    ['ar', 8, 6],
    ['smg', 10, 7],
    ['pistol', 7, 5],
  ] as const)('%s shots to kill body/head = %i/%i', (id, body, head) => {
    const w = WEAPONS[id];
    expect(shotsToKill(w.bodyDamage)).toBe(body);
    expect(shotsToKill(w.bodyDamage * w.headMultiplier)).toBe(head);
  });

  it('melee removes exactly one full shield', () => {
    expect(MELEE.damage).toBe(100);
  });

  it('derived movement and tick numbers are consistent', () => {
    expect(MOVEMENT.jumpVelocity ** 2 / (2 * MOVEMENT.gravity)).toBeCloseTo(MOVEMENT.jumpHeight);
    expect(SNAPSHOT_EVERY_N_TICKS).toBe(2);
    expect(secToTicks(DROPS.interactHoldSec)).toBe(DROPS.interactHoldTicks);
  });
});
