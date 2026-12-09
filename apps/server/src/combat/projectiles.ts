// Projectiles (doc 08 "Throwables", "Rocket Launcher"): sticky grenades, throwing knives and (s13)
// rockets, simulated by the server only at the 60 Hz tick. Each tick a flying projectile falls under gravity and sweeps the
// segment it moves along against the map (Rapier raycast) and the current player hitboxes, inflated
// by the kind's hit radius (no lag compensation for projectiles). Pure apart from the physics world:
// it returns what happened and Combat applies the damage and sends the events.
import {
  GRENADE,
  HITBOX,
  KNIFE,
  PROJECTILES,
  ROCKET,
  THROW,
  TICK_DT,
  eyePos,
  hitboxesOf,
  lineOfSight,
  pointSegmentDistSq,
  raycastHitboxes,
  raycastWorld,
  secToTicks,
  throwLaunch,
} from '@game/shared';
import type {
  MapData,
  PhysicsWorld,
  PlayerId,
  PlayerState,
  ProjectileKind,
  ShotFired,
  SnapshotProjectile,
  ThrowableKind,
  V3,
} from '@game/shared';

export const GRENADE_FUSE_TICKS = secToTicks(GRENADE.fuseSec);
export const GRENADE_MAX_FLIGHT_TICKS = secToTicks(GRENADE.maxFlightSec);
export const KNIFE_STUCK_TICKS = secToTicks(KNIFE.stuckSec);
export const KNIFE_MAX_FLIGHT_TICKS = secToTicks(KNIFE.maxFlightSec);
export const ROCKET_MAX_FLIGHT_TICKS = secToTicks(ROCKET.maxFlightSec);
/** A stuck projectile sits this far off the surface, so rays from it don't start inside the map. */
const SURFACE_OFFSET_M = 0.05;
/** Ended projectiles that no snapshot picked up are dropped after this many ticks. */
const ENDED_KEEP_TICKS = 6;

export type StuckTo = { to: 'world' } | { to: 'player'; id: PlayerId; offset: V3 };

export interface Projectile {
  id: number;
  kind: ProjectileKind;
  ownerId: PlayerId;
  pos: V3;
  vel: V3;
  /** Direction of travel (kept once stuck), radians, for drawing. */
  yaw: number;
  pitch: number;
  spawnTick: number;
  stuck: StuckTo | null;
  /**
   * Flying: when it gives up (grenade explodes in the air, knife is removed). Stuck grenade: the
   * explosion (fuse). Stuck knife: when it is removed.
   */
  endTick: number;
  /** Exploded / hit a player at this tick; its last snapshot is still to be sent. */
  endedTick: number | null;
}

export interface BlastHit {
  id: PlayerId;
  damage: number;
  /** Distance from the blast centre to the player's core (m). */
  dist: number;
}

export type ProjectileEvent =
  | { type: 'explode'; weapon: 'grenade' | 'rocket'; ownerId: PlayerId; pos: V3; hits: BlastHit[] }
  | { type: 'knifeHit'; ownerId: PlayerId; victimId: PlayerId; pos: V3; dist: number }
  | { type: 'knifeReturned'; ownerId: PlayerId };

/** Grenade damage at `dist` m from the blast (not counting walls): flat, then linear, then none. */
export function blastDamage(dist: number): number {
  if (dist > GRENADE.radiusM) return 0;
  if (dist <= GRENADE.innerRadiusM) return GRENADE.maxDamage;
  const t = (dist - GRENADE.innerRadiusM) / (GRENADE.radiusM - GRENADE.innerRadiusM);
  return GRENADE.maxDamage + (GRENADE.minDamage - GRENADE.maxDamage) * t;
}

/**
 * Rocket splash at `dist` m (not counting walls): ROCKET.maxDamage within innerRadiusM, linear to
 * ROCKET.minDamage at radiusM, none beyond.
 */
export function rocketSplashDamage(dist: number): number {
  if (dist > ROCKET.radiusM) return 0;
  if (dist <= ROCKET.innerRadiusM) return ROCKET.maxDamage;
  const t = (dist - ROCKET.innerRadiusM) / (ROCKET.radiusM - ROCKET.innerRadiusM);
  return ROCKET.maxDamage + (ROCKET.minDamage - ROCKET.maxDamage) * t;
}

const mid = (a: V3, b: V3): V3 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

/**
 * Who a blast at `center` hurts: every living player whose core (body bottom to head centre) is
 * within GRENADE.radiusM, unless the map blocks both the line to their body centre and to their
 * head. `stuckTo` always takes GRENADE.stuckDamage (always lethal).
 */
export function blastHits(
  world: PhysicsWorld,
  center: V3,
  players: readonly PlayerState[],
  stuckTo: PlayerId | null,
): BlastHit[] {
  const out: BlastHit[] = [];
  for (const p of players) {
    if (!p.alive) continue;
    const hb = hitboxesOf(p);
    const dist = Math.sqrt(pointSegmentDistSq(center, hb.bodyA, hb.headCenter));
    if (p.id === stuckTo) {
      out.push({ id: p.id, damage: GRENADE.stuckDamage, dist });
      continue;
    }
    if (dist > GRENADE.radiusM) continue;
    if (
      !lineOfSight(world, center, mid(hb.bodyA, hb.bodyB)) &&
      !lineOfSight(world, center, hb.headCenter)
    )
      continue;
    out.push({ id: p.id, damage: blastDamage(dist), dist });
  }
  return out.sort((a, b) => a.dist - b.dist);
}

/**
 * Rocket blast centre to the surface of a player's body (core segment minus the body radius, so a
 * blast at their toes is ~0 m, not the 0.3+ m to their core), and whether the map hides them. A
 * rocket that lands on a step or a ledge face below someone's feet must still reach them: the
 * blast also looks from `ROCKET.losLiftM` above the impact and at their feet (D202).
 */
function blastReach(world: PhysicsWorld, center: V3, p: PlayerState) {
  const hb = hitboxesOf(p);
  const core = Math.sqrt(pointSegmentDistSq(center, hb.bodyA, hb.headCenter));
  const dist = Math.max(0, core - hb.bodyRadius);
  const lifted = { x: center.x, y: center.y + ROCKET.losLiftM, z: center.z };
  const feet = { x: p.pos.x, y: p.pos.y + 0.1, z: p.pos.z };
  const targets = [mid(hb.bodyA, hb.bodyB), hb.headCenter, feet];
  const hidden = () =>
    !targets.some((t) => lineOfSight(world, center, t)) &&
    !(lineOfSight(world, center, lifted) && targets.some((t) => lineOfSight(world, lifted, t)));
  return { dist, hidden };
}

/**
 * Who a rocket exploding at `center` hurts. Splash: every living player whose core is within
 * ROCKET.radiusM of their body surface and not hidden from the blast (`blastReach`), `rocketSplashDamage`;
 * the shooter takes ROCKET.selfDamageMult of it. `directId`, the player the rocket hit, takes
 * ROCKET.directDamage on top of the splash (summed into one hit).
 */
export function rocketBlastHits(
  world: PhysicsWorld,
  center: V3,
  players: readonly PlayerState[],
  ownerId: PlayerId,
  directId: PlayerId | null,
): BlastHit[] {
  const out: BlastHit[] = [];
  for (const p of players) {
    if (!p.alive) continue;
    const { dist, hidden } = blastReach(world, center, p);
    const direct = p.id === directId ? ROCKET.directDamage : 0;
    let splash = dist <= ROCKET.radiusM && !hidden() ? rocketSplashDamage(dist) : 0;
    if (p.id === ownerId) splash *= ROCKET.selfDamageMult;
    if (direct + splash > 0) out.push({ id: p.id, damage: direct + splash, dist });
  }
  return out.sort((a, b) => a.dist - b.dist);
}

/** Hitboxes grown by `r`: a swept sphere of radius `r` against them is a ray against these. */
function inflated(p: PlayerState, r: number) {
  const hb = hitboxesOf(p);
  return {
    ...hb,
    headRadius: hb.headRadius + r,
    bodyRadius: hb.bodyRadius + r,
    bodyA: { ...hb.bodyA, y: hb.bodyA.y - r },
    bodyB: hb.bodyB,
  };
}

const angles = (v: V3) => {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return null;
  return { yaw: Math.atan2(-v.x, -v.z), pitch: Math.asin(Math.max(-1, Math.min(1, v.y / len))) };
};

export class ProjectileManager {
  private list: Projectile[] = [];
  private nextId = 1;

  get live(): readonly Projectile[] {
    return this.list;
  }

  /** Launches `kind` from `owner`'s eye along their aim (throwLaunch) at `tick`. */
  spawn(owner: PlayerState, kind: ThrowableKind, tick: number): Projectile {
    const { pos, vel } = throwLaunch(owner, kind);
    const flight = kind === 'grenade' ? GRENADE_MAX_FLIGHT_TICKS : KNIFE_MAX_FLIGHT_TICKS;
    return this.add(owner, kind, pos, vel, tick + flight, tick);
  }

  /**
   * Launches a rocket for a Rocket Launcher shot: from the shot's origin (the eye) along its
   * direction at ROCKET.speedMps. No inherited velocity: it goes where the crosshair is.
   */
  spawnRocket(owner: PlayerState, shot: ShotFired, tick: number): Projectile {
    const v = ROCKET.speedMps;
    const vel = { x: shot.dir.x * v, y: shot.dir.y * v, z: shot.dir.z * v };
    return this.add(owner, 'rocket', { ...shot.origin }, vel, tick + ROCKET_MAX_FLIGHT_TICKS, tick);
  }

  private add(
    owner: PlayerState,
    kind: ProjectileKind,
    pos: V3,
    vel: V3,
    endTick: number,
    tick: number,
  ): Projectile {
    const a = angles(vel) ?? { yaw: owner.yaw, pitch: owner.pitch };
    const p: Projectile = {
      id: this.nextId,
      kind,
      ownerId: owner.id,
      pos,
      vel,
      yaw: a.yaw,
      pitch: a.pitch,
      spawnTick: tick,
      stuck: null,
      endTick,
      endedTick: null,
    };
    this.nextId = (this.nextId % 0xffff) + 1;
    if (this.list.length >= THROW.maxLive) {
      // Make room: the oldest stuck knife, else the oldest projectile of any kind.
      const i = this.list.findIndex((q) => q.kind === 'knife' && q.stuck && q.endedTick === null);
      this.list.splice(i >= 0 ? i : 0, 1);
    }
    this.list.push(p);
    return p;
  }

  /** Match start/end: nothing in the air or on the ground. */
  clear(): void {
    this.list = [];
  }

  /**
   * A player left: their projectiles vanish (nobody to credit), and grenades stuck to them stay
   * where they are.
   */
  forget(id: PlayerId): void {
    this.list = this.list.filter((p) => p.ownerId !== id);
    for (const p of this.list)
      if (p.stuck?.to === 'player' && p.stuck.id === id) p.stuck = { to: 'world' };
  }

  /**
   * One tick. `players` are the room's states (living or not); `map` bounds remove projectiles
   * that fell off the map. Returns explosions, knife hits and knives taken back, in order.
   * `passThrough(ownerId, playerId)` (TDM friendly fire off): projectiles fly through those players.
   */
  update(
    world: PhysicsWorld,
    players: readonly PlayerState[],
    tick: number,
    map: MapData = world.map,
    passThrough?: (ownerId: PlayerId, playerId: PlayerId) => boolean,
  ): ProjectileEvent[] {
    const events: ProjectileEvent[] = [];
    const byId = new Map(players.map((p) => [p.id, p]));
    const floorY = map.bounds.min[1] - THROW.outOfBoundsBelowM;
    const keep: Projectile[] = [];
    for (const p of this.list) {
      if (p.endedTick !== null) {
        if (tick - p.endedTick <= ENDED_KEEP_TICKS) keep.push(p);
        continue;
      }
      if (this.step(p, world, players, byId, tick, events, passThrough) && p.pos.y >= floorY)
        keep.push(p);
    }
    this.list = keep;
    return events;
  }

  /** Advances one projectile. Returns false when it is gone for good (no last snapshot). */
  private step(
    p: Projectile,
    world: PhysicsWorld,
    players: readonly PlayerState[],
    byId: Map<PlayerId, PlayerState>,
    tick: number,
    events: ProjectileEvent[],
    passThrough?: (ownerId: PlayerId, playerId: PlayerId) => boolean,
  ): boolean {
    // Stuck to a player: ride along until they die (then it lies where they fell).
    if (p.stuck?.to === 'player') {
      const host = byId.get(p.stuck.id);
      if (!host || !host.alive) p.stuck = { to: 'world' };
      else {
        const o = p.stuck.offset;
        const top = HITBOX[host.stance].headCenterY;
        p.pos = { x: host.pos.x + o.x, y: host.pos.y + Math.min(o.y, top), z: host.pos.z + o.z };
      }
    }

    if (p.stuck) {
      if (p.kind === 'grenade') {
        if (tick >= p.endTick) this.explode(p, world, players, tick, events);
        return true;
      }
      // A knife in the map: gone after KNIFE.stuckSec, or taken back by its owner walking up to it.
      if (tick >= p.endTick) return false;
      const owner = byId.get(p.ownerId);
      if (owner?.alive && owner.weapon.knives < KNIFE.maxCarried) {
        const feet = owner.pos;
        const r = KNIFE.pickupRadiusM;
        if (pointSegmentDistSq(p.pos, feet, eyePos(owner)) <= r * r) {
          owner.weapon.knives += 1;
          events.push({ type: 'knifeReturned', ownerId: owner.id });
          return false;
        }
      }
      return true;
    }

    // In flight: out of time? Grenades and rockets go off in the air; a knife is just removed.
    if (tick >= p.endTick) {
      if (p.kind !== 'knife') {
        this.explode(p, world, players, tick, events);
        return true;
      }
      return false;
    }

    const stats = PROJECTILES[p.kind];
    p.vel.y -= THROW.gravity * stats.gravityMult * TICK_DT;
    const d = { x: p.vel.x * TICK_DT, y: p.vel.y * TICK_DT, z: p.vel.z * TICK_DT };
    const len = Math.hypot(d.x, d.y, d.z);
    const a = angles(p.vel);
    if (a) {
      p.yaw = a.yaw;
      p.pitch = a.pitch;
    }
    if (len < 1e-9) return true;
    const dir = { x: d.x / len, y: d.y / len, z: d.z / len };

    const wall = raycastWorld(world, p.pos, dir, len);
    let limit = wall ? wall.dist : len;
    let victim: PlayerState | null = null;
    for (const t of players) {
      if (!t.alive || t.id === p.ownerId || passThrough?.(p.ownerId, t.id)) continue;
      const h = raycastHitboxes(p.pos, dir, inflated(t, stats.hitRadiusM), limit);
      if (h && h.dist <= limit) {
        limit = h.dist;
        victim = t;
      }
    }
    const at = {
      x: p.pos.x + dir.x * limit,
      y: p.pos.y + dir.y * limit,
      z: p.pos.z + dir.z * limit,
    };

    if (victim) {
      p.pos = at;
      p.vel = { x: 0, y: 0, z: 0 };
      if (p.kind === 'rocket') {
        this.explode(p, world, players, tick, events, victim.id);
        return true;
      }
      if (p.kind === 'knife') {
        p.endedTick = tick;
        events.push({
          type: 'knifeHit',
          ownerId: p.ownerId,
          victimId: victim.id,
          pos: at,
          dist: Math.hypot(at.x - victim.pos.x, at.z - victim.pos.z),
        });
        return true;
      }
      p.stuck = {
        to: 'player',
        id: victim.id,
        offset: { x: at.x - victim.pos.x, y: at.y - victim.pos.y, z: at.z - victim.pos.z },
      };
      p.endTick = tick + GRENADE_FUSE_TICKS;
      return true;
    }

    if (wall) {
      // Stick (or, a rocket, explode) just off the surface.
      p.pos = {
        x: wall.point.x + wall.normal.x * SURFACE_OFFSET_M,
        y: wall.point.y + wall.normal.y * SURFACE_OFFSET_M,
        z: wall.point.z + wall.normal.z * SURFACE_OFFSET_M,
      };
      p.vel = { x: 0, y: 0, z: 0 };
      if (p.kind === 'rocket') {
        this.explode(p, world, players, tick, events);
        return true;
      }
      p.stuck = { to: 'world' };
      p.endTick = tick + (p.kind === 'grenade' ? GRENADE_FUSE_TICKS : KNIFE_STUCK_TICKS);
      return true;
    }

    p.pos = at;
    return true;
  }

  private explode(
    p: Projectile,
    world: PhysicsWorld,
    players: readonly PlayerState[],
    tick: number,
    events: ProjectileEvent[],
    directId: PlayerId | null = null,
  ): void {
    p.endedTick = tick;
    p.vel = { x: 0, y: 0, z: 0 };
    if (p.kind === 'rocket') {
      events.push({
        type: 'explode',
        weapon: 'rocket',
        ownerId: p.ownerId,
        pos: { ...p.pos },
        hits: rocketBlastHits(world, p.pos, players, p.ownerId, directId),
      });
      return;
    }
    const stuckTo = p.stuck?.to === 'player' ? p.stuck.id : null;
    events.push({
      type: 'explode',
      weapon: 'grenade',
      ownerId: p.ownerId,
      pos: { ...p.pos },
      hits: blastHits(world, p.pos, players, stuckTo),
    });
  }

  /**
   * Snapshot entries for every live projectile. Ended ones (just exploded / hit a player) are sent
   * this once and then dropped, so call it once per snapshot broadcast.
   */
  snapshot(): SnapshotProjectile[] {
    const out = this.list.map((p): SnapshotProjectile => ({
      id: p.id,
      kind: p.kind,
      ownerId: p.ownerId,
      pos: { ...p.pos },
      yaw: p.yaw,
      pitch: p.pitch,
      stuck: p.stuck !== null,
      stuckTo: p.stuck?.to === 'player' ? p.stuck.id : null,
      ended: p.endedTick !== null,
    }));
    this.list = this.list.filter((p) => p.endedTick === null);
    return out;
  }
}
