// Super Shotgun pellet pattern (doc 08), and the special weapon slot (doc 09; the Rocket Launcher
// and (s15) Flamethrower pickups, the Super Shotgun before s13).
// Kept apart from weapons.ts so the shared spread/recoil code stays untouched. Deterministic: the
// pattern depends only on (playerId, shotIndex, pellet index), so the client's tracers and the
// server's hits are the same rays (doc 03).
import { HANDLING, secToTicks, weaponStats } from '../config';
import type { SpecialWeaponId } from '../config/weapons';
import { lerp } from '../math/geom';
import { shotRng } from '../math/rng';
import { DEG2RAD, viewDir } from '../math/vec3';
import type { V3 } from '../math/vec3';
import { heldWeapon } from './state';
import type { PlayerState, SpecialAmmo } from './types';

/** RNG salt of pellet 0; pellet `i` draws from `hash(playerId, shotIndex, PELLET_SALT + i)`. */
export const PELLET_SALT = 16;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** How far a pellet may stray from its place on the spiral, radians around the cone axis. */
const PELLET_ANGLE_JITTER = 0.4;

/**
 * Directions of the `count` pellets of one blast aimed at `yaw`/`pitch` (radians), inside a cone of
 * `spreadDeg` (max deviation from the centre).
 *
 * The pattern is a jittered sunflower spiral, not independent random points: pellet `i` sits in the
 * `i`-th equal-area ring of the cone at the golden angle from its neighbour, and the seed only moves
 * it inside its ring and turns the whole pattern. Coverage is even on every blast, so damage at a
 * given range varies little from shot to shot, while no two blasts look the same.
 */
export function pelletDirections(
  playerId: number,
  shotIndex: number,
  yaw: number,
  pitch: number,
  spreadDeg: number,
  count: number,
): V3[] {
  const fwd = viewDir(yaw, pitch);
  const out: V3[] = [];
  if (count <= 0) return out;
  // Same basis as shotDirection: right = (cos yaw, 0, -sin yaw); up = right × fwd.
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const ux = -rz * fwd.y;
  const uy = rz * fwd.x - rx * fwd.z;
  const uz = rx * fwd.y;
  const maxR = Math.tan(Math.max(0, spreadDeg) * DEG2RAD);
  const turn = 2 * Math.PI * shotRng(playerId, shotIndex, PELLET_SALT - 1).next();
  for (let i = 0; i < count; i++) {
    const rng = shotRng(playerId, shotIndex, PELLET_SALT + i);
    const r = maxR * Math.sqrt((i + rng.next()) / count);
    const theta = turn + i * GOLDEN_ANGLE + (rng.next() - 0.5) * PELLET_ANGLE_JITTER;
    const a = r * Math.cos(theta);
    const b = r * Math.sin(theta);
    const dx = fwd.x + rx * a + ux * b;
    const dy = fwd.y + uy * b;
    const dz = fwd.z + rz * a + uz * b;
    const len = Math.hypot(dx, dy, dz);
    out.push({ x: dx / len, y: dy / len, z: dz / len });
  }
  return out;
}

/**
 * Spread cone of the held gun if it fires pellets, else null. A pellet cone is fixed: hipfire → ADS by
 * `adsT` only, with none of the movement, crouch or sustained-fire modifiers of single-ray guns.
 */
export function pelletConeDeg(s: PlayerState): number | null {
  const stats = weaponStats(heldWeapon(s));
  if (!stats.pellets) return null;
  return lerp(stats.hipSpreadDeg, stats.adsSpreadDeg, s.weapon.adsT);
}

// ---------------------------------------------------------------------------------------------
// The special slot (s13 Rocket Launcher, s15 Flamethrower: one at a time)
// ---------------------------------------------------------------------------------------------

/**
 * Rounds a full special gun holds: the loaded mag plus its spare mags (rocket 1 + 2 = 3,
 * flamethrower 100 fuel).
 */
export const specialFullRounds = (weapon: SpecialWeaponId): number =>
  weaponStats(weapon).magSize * (1 + weaponStats(weapon).spareMags);

/** Rocket Launcher: rounds of a full launcher (3). */
export const SPECIAL_FULL_ROUNDS = specialFullRounds('rocket');

/** A special gun fresh from the map pickup: loaded, with its spare mags in reserve. */
export const fullSpecialAmmo = (weapon: SpecialWeaponId = 'rocket'): SpecialAmmo => ({
  weapon,
  mag: weaponStats(weapon).magSize,
  reserve: weaponStats(weapon).magSize * weaponStats(weapon).spareMags,
});

const SPECIAL_SWAP_TICKS = secToTicks(HANDLING.swapSec);

/**
 * Hands `s` up to `offered` (mag + reserve) rounds of the special gun `offered.weapon` at `tick`.
 * Mutates `s`.
 * - No special gun yet, or a different one (s15): takes all of it as offered, replacing (discarding)
 *   the one carried, and switches to it (normal swap time).
 * - Already carrying the same gun below full: tops it up toward `specialFullRounds` (into the
 *   reserve; a gun without spare mags, the flamethrower, into the mag).
 * - Already full: takes nothing.
 * Returns the number of rounds taken (0 = nothing happened, leave the item where it is).
 */
export function giveSpecialAmmo(s: PlayerState, offered: SpecialAmmo, tick: number): number {
  const w = s.weapon;
  const total = offered.mag + offered.reserve;
  if (!s.alive || total <= 0) return 0;
  if (!w.specialAmmo || w.specialAmmo.weapon !== offered.weapon) {
    w.specialAmmo = { weapon: offered.weapon, mag: offered.mag, reserve: offered.reserve };
    w.active = 'special';
    w.swapEndTick = tick + SPECIAL_SWAP_TICKS;
    w.reloadEndTick = null; // a reload of the gun we put away is cancelled, ammo kept (doc 08)
    w.burstCount = 0;
    w.flameEndTick = 0;
    return total;
  }
  const room = specialFullRounds(offered.weapon) - (w.specialAmmo.mag + w.specialAmmo.reserve);
  const take = Math.max(0, Math.min(room, total));
  if (weaponStats(offered.weapon).spareMags === 0) w.specialAmmo.mag += take;
  else w.specialAmmo.reserve += take;
  return take;
}
