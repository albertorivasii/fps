// Rapier world built from map data. Same code on client and server.
// Static colliders only: brushes (boxes), ramps (wedges), plus a kinematic character controller.
// Ladders are plain volumes (math, not colliders). Hitboxes are not in this world (see hitbox.ts).
import RAPIER from '@dimforge/rapier3d-compat';
import { BODY, JETPACK, LADDER, MOVEMENT } from '../config';
import type { Facing, MapData, MapLadder } from '../maps/schema';
import type { V3 } from '../math/vec3';
import type { Stance } from './types';

let initPromise: Promise<void> | null = null;

/** Loads the Rapier WASM. Await once at startup (client and server) before creating worlds. */
export function initPhysics(): Promise<void> {
  initPromise ??= RAPIER.init();
  return initPromise;
}

/** Collision groups: map geometry vs the query-only character capsules. */
const GROUP_WORLD = 0x0001;
const GROUP_CHARACTER = 0x0002;
const groups = (membership: number, filter: number): number =>
  (((membership & 0xffff) << 16) | (filter & 0xffff)) >>> 0;
/** Pass to every query against map geometry. */
export const WORLD_QUERY_GROUPS = groups(0xffff, GROUP_WORLD);
/** Character capsules are sensors; every query skips sensors as well as filtering by group. */
export const WORLD_QUERY_FLAGS = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;

/** KCC skin: the capsule floats this far from surfaces (config BODY.skinM). */
export const CHARACTER_OFFSET = BODY.skinM;

export interface LadderVolume {
  ladder: MapLadder;
  /** Unit vector the climber faces (toward the wall). */
  facing: V3;
  /** Horizontal unit vector along the wall. */
  side: V3;
  /** World y of the ladder top (the platform surface). */
  top: number;
}

export interface PhysicsWorld {
  map: MapData;
  rapier: RAPIER.World;
  controller: RAPIER.KinematicCharacterController;
  /** Query-only capsules per stance; moved to the player before each movement query. */
  capsules: Record<Stance, RAPIER.Collider>;
  ladders: LadderVolume[];
  /**
   * Jetpack thrust never lifts the feet above this world height (s17): `JETPACK.maxFeetY`, or lower on
   * a map whose perimeter walls are low (`perimeterTop - JETPACK.perimeterClearanceM`).
   */
  jetCeilingY: number;
}

/** The sim world handle. */
export type SimWorld = PhysicsWorld;

export interface WorldHit {
  dist: number;
  point: V3;
  normal: V3;
}

export function facingVector(f: Facing): V3 {
  switch (f) {
    case '+x':
      return { x: 1, y: 0, z: 0 };
    case '-x':
      return { x: -1, y: 0, z: 0 };
    case '+z':
      return { x: 0, y: 0, z: 1 };
    case '-z':
      return { x: 0, y: 0, z: -1 };
  }
}

/** Capsule half-height (half the segment length) for a stance. */
export const capsuleHalfHeight = (stance: Stance): number =>
  (stance === 'crouch' ? BODY.crouchHeight : BODY.standHeight) / 2 - BODY.capsuleRadius;

/** Capsule center for feet at `feet`. */
export const capsuleCenter = (feet: V3, stance: Stance): V3 => ({
  x: feet.x,
  y: feet.y + capsuleHalfHeight(stance) + BODY.capsuleRadius,
  z: feet.z,
});

const worldCollider = (desc: RAPIER.ColliderDesc): RAPIER.ColliderDesc =>
  desc.setCollisionGroups(groups(GROUP_WORLD, 0xffff)).setFriction(0);

/** Solid wedge under a ramp's walking surface (`from` = low edge center, `to` = high edge center). */
function rampDesc(r: MapData['ramps'][number]): RAPIER.ColliderDesc | null {
  const [fx, fy, fz] = r.from;
  const [tx, ty, tz] = r.to;
  const dx = tx - fx;
  const dz = tz - fz;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6 || r.width <= 0) return null;
  const sx = (-dz / len) * (r.width / 2);
  const sz = (dx / len) * (r.width / 2);
  const base = Math.min(fy, ty) - 0.05;
  const pts = [
    [fx + sx, fy, fz + sz],
    [fx - sx, fy, fz - sz],
    [tx + sx, ty, tz + sz],
    [tx - sx, ty, tz - sz],
    [tx + sx, base, tz + sz],
    [tx - sx, base, tz - sz],
    [fx + sx, base, fz + sz],
    [fx - sx, base, fz - sz],
  ].flat();
  return RAPIER.ColliderDesc.convexHull(new Float32Array(pts));
}

/**
 * Height of the lowest point of the map's perimeter: along every edge of the bounds (every 1 m), the
 * tallest brush top within 3 m inside the edge, and the lowest of those. Pure data (box brushes;
 * ramps are ignored). -Infinity when an edge has no brush at all.
 */
export function perimeterTop(map: MapData): number {
  const columnTop = (x: number, z: number): number => {
    let top = Number.NEGATIVE_INFINITY;
    for (const b of map.brushes)
      if (x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2] && b.max[1] > top)
        top = b.max[1];
    return top;
  };
  const [x0, , z0] = map.bounds.min;
  const [x1, , z1] = map.bounds.max;
  let low = Number.POSITIVE_INFINITY;
  const sample = (x: number, z: number, nx: number, nz: number): void => {
    let top = Number.NEGATIVE_INFINITY;
    for (let d = 0.1; d <= 3; d += 0.25) top = Math.max(top, columnTop(x + nx * d, z + nz * d));
    low = Math.min(low, top);
  };
  for (let x = x0 + 0.5; x < x1; x += 1) {
    sample(x, z0, 0, 1);
    sample(x, z1, 0, -1);
  }
  for (let z = z0 + 0.5; z < z1; z += 1) {
    sample(x0, z, 1, 0);
    sample(x1, z, -1, 0);
  }
  return low;
}

/** Jetpack height cap for a map (`PhysicsWorld.jetCeilingY`). */
export function jetCeilingY(map: MapData): number {
  return Math.min(JETPACK.maxFeetY, perimeterTop(map) - JETPACK.perimeterClearanceM);
}

/**
 * Builds the Rapier world for a map. `initPhysics()` must have resolved first (or use `createWorld`).
 * Props are not collidable yet: the map schema gives them no size.
 */
export function createPhysicsWorld(map: MapData): PhysicsWorld {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });

  for (const b of map.brushes) {
    const hx = (b.max[0] - b.min[0]) / 2;
    const hy = (b.max[1] - b.min[1]) / 2;
    const hz = (b.max[2] - b.min[2]) / 2;
    if (!(hx > 0 && hy > 0 && hz > 0)) continue;
    world.createCollider(
      worldCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz)).setTranslation(
        b.min[0] + hx,
        b.min[1] + hy,
        b.min[2] + hz,
      ),
    );
  }
  for (const r of map.ramps) {
    const d = rampDesc(r);
    if (d) world.createCollider(worldCollider(d));
  }

  const capsule = (stance: Stance) =>
    world.createCollider(
      RAPIER.ColliderDesc.capsule(capsuleHalfHeight(stance), BODY.capsuleRadius)
        .setCollisionGroups(groups(GROUP_CHARACTER, 0))
        .setSensor(true)
        .setTranslation(0, -1000, 0),
    );
  const capsules = { stand: capsule('stand'), crouch: capsule('crouch') };

  const controller = world.createCharacterController(CHARACTER_OFFSET);
  controller.setUp({ x: 0, y: 1, z: 0 });
  controller.setSlideEnabled(true);
  controller.enableAutostep(MOVEMENT.stepUpHeight, 0.1, false);
  controller.enableSnapToGround(0.3);
  controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
  controller.setMinSlopeSlideAngle((55 * Math.PI) / 180);
  controller.setApplyImpulsesToDynamicBodies(false);

  // One step builds the broad phase so scene queries see the colliders.
  world.step();

  const ladders = map.ladders.map((ladder): LadderVolume => {
    const facing = facingVector(ladder.facing);
    return {
      ladder,
      facing,
      side: { x: -facing.z, y: 0, z: facing.x },
      top: ladder.base[1] + ladder.height,
    };
  });

  return { map, rapier: world, controller, capsules, ladders, jetCeilingY: jetCeilingY(map) };
}

/** Loads Rapier (once) and builds the world for `map`. */
export async function createWorld(map: MapData): Promise<PhysicsWorld> {
  await initPhysics();
  return createPhysicsWorld(map);
}

/** Frees the WASM memory of a world. Don't use the world afterwards. */
export function disposePhysicsWorld(w: PhysicsWorld): void {
  w.rapier.removeCharacterController(w.controller);
  w.rapier.free();
}

/**
 * First map-geometry hit along a ray (unit `dir`) within `maxDist`, or null. A ray starting inside
 * geometry hits at distance 0. Use for hitscan blocking, spawn line of sight, and mantle probes.
 */
export function raycastWorld(
  w: PhysicsWorld,
  origin: V3,
  dir: V3,
  maxDist: number,
): WorldHit | null {
  const ray = new RAPIER.Ray(origin, dir);
  const hit = w.rapier.castRayAndGetNormal(
    ray,
    maxDist,
    true,
    WORLD_QUERY_FLAGS,
    WORLD_QUERY_GROUPS,
  );
  if (!hit) return null;
  const t = hit.timeOfImpact;
  return {
    dist: t,
    point: { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t },
    normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z },
  };
}

/** Walls closer together than this along a ray (flush brushes) count as one wall. */
const WALL_MERGE_GAP_M = 0.05;
/** Nudge past a surface so the next cast starts on the other side of it. */
const WALL_STEP_M = 1e-3;

/**
 * How many separate pieces of map geometry a ray (unit `dir`) passes through before `dist`
 * (wall penetration, s14). Each solid entered counts once; brushes touching within
 * `WALL_MERGE_GAP_M` along the ray count as one wall. A ray starting inside geometry counts it.
 */
export function countWallsAlong(w: PhysicsWorld, origin: V3, dir: V3, dist: number): number {
  let walls = 0;
  let travelled = 0;
  let lastExit = -Infinity;
  for (let guard = 0; guard < 32 && travelled < dist; guard++) {
    const from = {
      x: origin.x + dir.x * travelled,
      y: origin.y + dir.y * travelled,
      z: origin.z + dir.z * travelled,
    };
    // Solid cast: distance to the next surface we enter (0 if we start inside one).
    const enter = w.rapier.castRay(
      new RAPIER.Ray(from, dir),
      dist - travelled,
      true,
      WORLD_QUERY_FLAGS,
      WORLD_QUERY_GROUPS,
    );
    if (!enter) break;
    const enterAt = travelled + enter.timeOfImpact;
    if (enterAt >= dist) break;
    if (enterAt - lastExit > WALL_MERGE_GAP_M) walls += 1;
    // Hollow cast from just inside: distance to the face we leave through.
    const inside = enterAt + WALL_STEP_M;
    const p = {
      x: origin.x + dir.x * inside,
      y: origin.y + dir.y * inside,
      z: origin.z + dir.z * inside,
    };
    const exit = w.rapier.castRay(
      new RAPIER.Ray(p, dir),
      dist - inside,
      false,
      WORLD_QUERY_FLAGS,
      WORLD_QUERY_GROUPS,
    );
    if (!exit) break; // the target is inside this wall
    lastExit = inside + exit.timeOfImpact;
    travelled = lastExit + WALL_STEP_M;
  }
  return walls;
}

/** True when nothing in the map blocks the straight line from `a` to `b`. */
export function lineOfSight(w: PhysicsWorld, a: V3, b: V3): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return true;
  return raycastWorld(w, a, { x: dx / len, y: dy / len, z: dz / len }, len) === null;
}

const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

/** True when a player capsule of `stance` with feet at `feet` overlaps map geometry. */
export function capsuleBlocked(w: PhysicsWorld, feet: V3, stance: Stance): boolean {
  const shape = w.capsules[stance].shape;
  return (
    w.rapier.intersectionWithShape(
      capsuleCenter(feet, stance),
      IDENTITY,
      shape,
      WORLD_QUERY_FLAGS,
      WORLD_QUERY_GROUPS,
    ) !== null
  );
}

/** Index of the ladder volume containing a player with feet at `feet`, or -1. */
export function ladderAt(w: PhysicsWorld, feet: V3): number {
  for (let i = 0; i < w.ladders.length; i++) {
    const l = w.ladders[i]!;
    const bx = feet.x - l.ladder.base[0];
    const bz = feet.z - l.ladder.base[2];
    const along = bx * l.facing.x + bz * l.facing.z; // negative = in front of the wall
    const lateral = bx * l.side.x + bz * l.side.z;
    if (along > 0.05 || along < -LADDER.depth) continue;
    if (Math.abs(lateral) > LADDER.halfWidth) continue;
    if (feet.y < l.ladder.base[1] - 0.25 || feet.y > l.top - 0.2) continue;
    return i;
  }
  return -1;
}

export { RAPIER };
