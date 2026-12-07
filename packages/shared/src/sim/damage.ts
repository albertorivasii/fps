import { HEALTH, TICK_DT, WEAPONS, secToTicks } from '../config';
import { isWeaponId } from '../config/weapons';
import type { WeaponId, WeaponStats } from '../config/weapons';
import type { Damage, DamageResult, PlayerState } from './types';

/** Below this much health a player counts as dead (guards float residue from fractional damage). */
const DEATH_EPSILON = 1e-6;

/** The falloff multiplier alone (1 = full damage). Linear from `startM` to `endM`, flat beyond. */
export function falloffMult(weapon: WeaponId, distanceM: number): number {
  const f = WEAPONS[weapon].falloff;
  if (!f || distanceM <= f.startM) return 1;
  if (distanceM >= f.endM) return f.minMult;
  const t = (distanceM - f.startM) / (f.endM - f.startM);
  return 1 + (f.minMult - 1) * t;
}

/**
 * Body damage for `weapon` at `distanceM`, after linear falloff (config/weapons.ts `falloff`).
 * Full damage up to `startM`, `minMult` at `endM` and beyond, linear in between.
 */
export function damageAtRange(weapon: WeaponId, distanceM: number): number {
  return WEAPONS[weapon].bodyDamage * falloffMult(weapon, distanceM);
}

/** Which body zones a hit landed in (`HitboxHit` / the server's `ShotHit`). */
export interface BodyZoneHit {
  headshot: boolean;
  /** Below `HITBOX.*.legTop` (the waist). */
  legshot?: boolean;
  /** Below `HITBOX.*.chestBottom` (stomach, hips, legs). */
  lowerBody?: boolean;
}

/**
 * Body-zone damage multiplier for `weapon` (D146, s12). Each weapon may set a multiplier per zone
 * line: `legMultiplier` below the waist, `lowerBodyMultiplier` below the chest. The lowest zone the
 * hit is in that the weapon sets wins; head hits and hits above every line are 1 (the head
 * multiplier is applied by `applyDamage`). Today only the sniper sets one (lower body ×0.5).
 */
export function bodyZoneMultiplier(weapon: WeaponId, hit: BodyZoneHit): number {
  if (hit.headshot) return 1;
  const w: WeaponStats = WEAPONS[weapon];
  if (hit.legshot && w.legMultiplier !== undefined) return w.legMultiplier;
  if ((hit.lowerBody || hit.legshot) && w.lowerBodyMultiplier !== undefined)
    return w.lowerBodyMultiplier;
  return 1;
}

/** True while `target` is spawn-protected at `tick`. */
export const isSpawnProtected = (target: PlayerState, tick: number): boolean =>
  tick < target.spawnProtectedUntilTick;

/**
 * Applies one hit to `target`. Mutates it.
 * - Headshot multiplies `dmg.base` by the weapon's headMultiplier (melee and throwables: none).
 * - Shield first; overflow carries into health in the same hit.
 * - Sets `lastDamageTick = dmg.tick` (shield regen delay) and `alive = false` at 0 health.
 * - Spawn-protected and dead targets take no damage.
 * HP values may be fractional (falloff, SMG head multiplier); the snapshot codec rounds them up.
 */
export function applyDamage(target: PlayerState, dmg: Damage, headshot: boolean): DamageResult {
  const none: DamageResult = {
    dealt: 0,
    shieldDealt: 0,
    healthDealt: 0,
    killed: false,
    shieldBroken: false,
  };
  if (!target.alive || isSpawnProtected(target, dmg.tick) || !(dmg.base > 0)) return none;

  const mult = headshot && isWeaponId(dmg.weapon) ? WEAPONS[dmg.weapon].headMultiplier : 1;
  let remaining = dmg.base * mult;

  const shieldBefore = target.shield;
  const shieldDealt = Math.min(target.shield, remaining);
  target.shield -= shieldDealt;
  remaining -= shieldDealt;

  const healthDealt = Math.min(target.health, remaining);
  target.health -= healthDealt;
  target.lastDamageTick = dmg.tick;

  let killed = false;
  if (target.health <= DEATH_EPSILON) {
    target.health = 0;
    target.alive = false;
    killed = true;
  }
  return {
    dealt: shieldDealt + healthDealt,
    shieldDealt,
    healthDealt,
    killed,
    shieldBroken: shieldBefore > 0 && target.shield <= 0,
  };
}

const REGEN_DELAY_TICKS = secToTicks(HEALTH.shieldRegenDelaySec);

/**
 * Regenerates shield for one tick once HEALTH.shieldRegenDelaySec has passed since lastDamageTick.
 * Health never regenerates.
 */
export function regenShield(target: PlayerState, tick: number, dt: number = TICK_DT): void {
  if (!target.alive || target.shield >= HEALTH.maxShield) return;
  if (tick - target.lastDamageTick < REGEN_DELAY_TICKS) return;
  target.shield = Math.min(HEALTH.maxShield, target.shield + HEALTH.shieldRegenPerSec * dt);
}

/**
 * Health pack (D169): adds up to `amount` health, capped at HEALTH.maxHealth. Returns the health
 * actually restored (0 = dead or already full, so the pack stays on its pad).
 */
export function healPlayer(target: PlayerState, amount: number): number {
  if (!target.alive || target.health >= HEALTH.maxHealth) return 0;
  const before = target.health;
  target.health = Math.min(HEALTH.maxHealth, target.health + amount);
  return target.health - before;
}
