// Hitscan and melee resolution against (rewound) hitboxes and the static world (doc 08).
import {
  MELEE,
  countWallsAlong,
  meleeSweepHits,
  raycastHitboxes,
  raycastWorld,
  lineOfSight,
} from '@game/shared';
import type { Hitboxes, PhysicsWorld, PlayerId, V3 } from '@game/shared';

/** Hitscan range. Past this a shot hits nothing (maps are far smaller). */
export const MAX_SHOT_DISTANCE = 500;

export interface Target {
  id: PlayerId;
  hb: Hitboxes;
}

export interface ShotHit {
  targetId: PlayerId;
  headshot: boolean;
  /** Hit below the waist (weapon `legMultiplier`). */
  legshot?: boolean;
  /** Hit below the bottom of the chest (weapon `lowerBodyMultiplier`, s12). */
  lowerBody?: boolean;
  dist: number;
  /** Map walls the shot passed through before the hit (s14 wall penetration; 0 = clean hit). */
  walls?: number;
}

/**
 * Nearest player a ray hits, or null. With `penetrate` (s14) every wall is shot through and the hit
 * reports how many walls it crossed (`walls`; the caller scales damage by the weapon's
 * `wallMultiplier` per wall). Without it the first wall stops the shot (D76).
 */
export function resolveHitscan(
  world: PhysicsWorld,
  origin: V3,
  dir: V3,
  targets: readonly Target[],
  maxDist = MAX_SHOT_DISTANCE,
  penetrate = false,
): ShotHit | null {
  const wall = penetrate ? null : raycastWorld(world, origin, dir, maxDist);
  const limit = wall ? wall.dist : maxDist;
  let best: ShotHit | null = null;
  for (const t of targets) {
    const h = raycastHitboxes(origin, dir, t.hb, limit);
    if (h && (!best || h.dist < best.dist))
      best = {
        targetId: t.id,
        headshot: h.headshot,
        legshot: h.legshot,
        lowerBody: h.lowerBody,
        dist: h.dist,
      };
  }
  if (best && penetrate) best.walls = countWallsAlong(world, origin, dir, best.dist);
  return best;
}

/** Nearest player touched by the melee sweep with no wall in between, or null. */
export function resolveMelee(
  world: PhysicsWorld,
  origin: V3,
  dir: V3,
  targets: readonly Target[],
): ShotHit | null {
  let best: ShotHit | null = null;
  for (const t of targets) {
    const d = meleeSweepHits(origin, dir, t.hb, MELEE.rangeM, MELEE.sweepRadiusM);
    if (d === null || (best && d >= best.dist)) continue;
    const mid = {
      x: (t.hb.bodyA.x + t.hb.bodyB.x) / 2,
      y: (t.hb.bodyA.y + t.hb.bodyB.y) / 2,
      z: (t.hb.bodyA.z + t.hb.bodyB.z) / 2,
    };
    if (!lineOfSight(world, origin, mid) && !lineOfSight(world, origin, t.hb.headCenter)) continue;
    best = { targetId: t.id, headshot: false, dist: d };
  }
  return best;
}

/** World yaw (radians) that looks from `from` toward `to` (yaw 0 = -z, +yaw turns left). */
export function yawToward(from: V3, to: V3): number {
  return Math.atan2(-(to.x - from.x), -(to.z - from.z));
}
