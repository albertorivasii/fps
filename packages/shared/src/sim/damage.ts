import type { WeaponId } from '../config/weapons';
import type { Damage, DamageResult, PlayerState } from './types';

/**
 * Body damage for `weapon` at `distanceM`, after linear falloff (config/weapons.ts `falloff`).
 * TODO(track C): implement. Currently returns 0.
 */
export function damageAtRange(weapon: WeaponId, distanceM: number): number {
  void weapon;
  void distanceM;
  return 0;
}

/**
 * Applies one hit to `target`. Mutates it.
 * - Headshot multiplies `dmg.base` by the weapon's headMultiplier (melee: no multiplier).
 * - Shield first; overflow carries into health in the same hit.
 * - Sets `lastDamageTick = dmg.tick` (shield regen delay) and `alive = false` at 0 health.
 * - Spawn-protected targets take no damage.
 *
 * TODO(track C): implement. Currently does nothing.
 */
export function applyDamage(target: PlayerState, dmg: Damage, headshot: boolean): DamageResult {
  void target;
  void dmg;
  void headshot;
  return { dealt: 0, shieldDealt: 0, healthDealt: 0, killed: false, shieldBroken: false };
}

/**
 * Regenerates shield for one tick once HEALTH.shieldRegenDelaySec has passed since lastDamageTick.
 * TODO(track C): implement.
 */
export function regenShield(target: PlayerState, tick: number, dt: number): void {
  void target;
  void tick;
  void dt;
}
