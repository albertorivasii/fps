// Snapshot buffer + interpolation (doc 03): remote players and drops are drawn between the two
// snapshots around the render tick (server now - 100 ms). Pure: unit-tested without a socket.
import type {
  ClassId,
  DropId,
  DropWeaponId,
  PlayerId,
  Snapshot,
  SnapshotPlayer,
  SnapshotProjectile,
  WeaponId,
} from '@game/shared';
import type { V3 } from '@game/shared';

/** About 1 s of 30 Hz snapshots. */
const MAX_SNAPSHOTS = 32;
/** Moves longer than this between two snapshots are respawns/teleports: snap instead of sliding. */
export const TELEPORT_DISTANCE_M = 4;
/** How far past the newest snapshot we extrapolate with velocity when snapshots are late. */
const MAX_EXTRAPOLATE_TICKS = 6;

export interface InterpPlayer {
  id: PlayerId;
  alive: boolean;
  crouching: boolean;
  sprinting: boolean;
  ads: boolean;
  reloading: boolean;
  onLadder: boolean;
  spawnProtected: boolean;
  pos: V3;
  vel: V3;
  yaw: number;
  pitch: number;
  weapon: WeaponId;
  cls: ClassId;
  /** v13: burning flamethrower fuel (draw the stream, play the roar). */
  flaming: boolean;
  /** v13: on fire (afterburn). */
  burning: boolean;
  /** v15: jetpack thrust on (draw the plume, play the burst sound). */
  jetting: boolean;
}

export interface InterpDrop {
  id: DropId;
  cls: DropWeaponId;
  pos: V3;
}

/** A thrown projectile at the render tick (v11). `ended` = its last snapshot (exploded / hit). */
export type InterpProjectile = SnapshotProjectile;

export interface InterpFrame {
  /** Render tick actually used after clamping to the buffer. */
  tick: number;
  players: InterpPlayer[];
  drops: InterpDrop[];
  /** Thrown grenades and knives (v11), interpolated like drops. */
  projectiles: InterpProjectile[];
  /** Map weapon pickups on their pad at this tick (bit i = pickup i). Discrete: not interpolated. */
  pickups: number;
  /** True if we ran past the newest snapshot (late packets). */
  extrapolated: boolean;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Shortest-path angle interpolation (radians). */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

const copyPlayer = (p: SnapshotPlayer): InterpPlayer => ({
  id: p.id,
  alive: p.alive,
  crouching: p.crouching,
  sprinting: p.sprinting,
  ads: p.ads,
  reloading: p.reloading,
  onLadder: p.onLadder,
  spawnProtected: p.spawnProtected,
  pos: { ...p.pos },
  vel: { ...p.vel },
  yaw: p.yaw,
  pitch: p.pitch,
  weapon: p.weapon,
  cls: p.cls,
  flaming: p.flaming === true,
  burning: p.burning === true,
  jetting: p.jetting === true,
});

const copyProjectile = (p: SnapshotProjectile): InterpProjectile => ({ ...p, pos: { ...p.pos } });
const projectilesOf = (s: Snapshot): InterpProjectile[] =>
  (s.projectiles ?? []).map(copyProjectile);

/** Projectiles between snapshots `a` and `b` at `t`: positions lerped by id, the rest from `b`. */
function lerpProjectiles(a: Snapshot, b: Snapshot, t: number): InterpProjectile[] {
  const prev = new Map((a.projectiles ?? []).map((p) => [p.id, p]));
  return (b.projectiles ?? []).map((pb) => {
    const out = copyProjectile(pb);
    const pa = prev.get(pb.id);
    if (!pa) return out;
    out.pos = {
      x: lerp(pa.pos.x, pb.pos.x, t),
      y: lerp(pa.pos.y, pb.pos.y, t),
      z: lerp(pa.pos.z, pb.pos.z, t),
    };
    out.yaw = lerpAngle(pa.yaw, pb.yaw, t);
    out.pitch = lerp(pa.pitch, pb.pitch, t);
    // Sticking or ending shows when the view reaches the snapshot that says so.
    if (t < 0.5) out.stuck = pa.stuck;
    out.ended = pa.ended;
    return out;
  });
}

export class SnapshotBuffer {
  private snaps: Snapshot[] = [];

  get size(): number {
    return this.snaps.length;
  }

  get newest(): Snapshot | undefined {
    return this.snaps[this.snaps.length - 1];
  }

  /** Adds a snapshot. Older-than-newest or duplicate ticks are dropped. Returns whether it was kept. */
  push(s: Snapshot): boolean {
    const newest = this.newest;
    if (newest && s.tick <= newest.tick) return false;
    this.snaps.push(s);
    if (this.snaps.length > MAX_SNAPSHOTS) this.snaps.shift();
    return true;
  }

  clear(): void {
    this.snaps = [];
  }

  /** Interpolated world at `renderTick` (fractional server tick). Null until a snapshot arrives. */
  sample(renderTick: number): InterpFrame | null {
    const n = this.snaps.length;
    if (n === 0) return null;
    const first = this.snaps[0]!;
    const last = this.snaps[n - 1]!;

    if (renderTick <= first.tick || n === 1) {
      return {
        tick: n === 1 ? last.tick : first.tick,
        players: (n === 1 ? last : first).players.map(copyPlayer),
        drops: (n === 1 ? last : first).drops.map((d) => ({ ...d, pos: { ...d.pos } })),
        projectiles: projectilesOf(n === 1 ? last : first),
        pickups: (n === 1 ? last : first).pickups ?? 0,
        extrapolated: n === 1 && renderTick > last.tick,
      };
    }

    if (renderTick >= last.tick) {
      // Late: extrapolate a little with velocity, then hold.
      const ahead = Math.min(renderTick - last.tick, MAX_EXTRAPOLATE_TICKS);
      const sec = ahead / 60;
      return {
        tick: last.tick + ahead,
        players: last.players.map((p) => {
          const c = copyPlayer(p);
          if (c.alive) {
            c.pos.x += c.vel.x * sec;
            c.pos.z += c.vel.z * sec;
            // Vertical extrapolation overshoots floors; keep y.
          }
          return c;
        }),
        drops: last.drops.map((d) => ({ ...d, pos: { ...d.pos } })),
        projectiles: projectilesOf(last),
        pickups: last.pickups ?? 0,
        extrapolated: renderTick > last.tick,
      };
    }

    // Find a.tick <= renderTick < b.tick.
    let i = n - 2;
    while (i > 0 && this.snaps[i]!.tick > renderTick) i--;
    const a = this.snaps[i]!;
    const b = this.snaps[i + 1]!;
    const t = (renderTick - a.tick) / (b.tick - a.tick);

    const prevById = new Map(a.players.map((p) => [p.id, p]));
    const players = b.players.map((pb) => {
      const pa = prevById.get(pb.id);
      const out = copyPlayer(pb);
      // New, dead, or just respawned: show the newer state as is.
      if (!pa || !pa.alive || !pb.alive) return out;
      const dist = Math.hypot(pb.pos.x - pa.pos.x, pb.pos.y - pa.pos.y, pb.pos.z - pa.pos.z);
      if (dist > TELEPORT_DISTANCE_M) return out;
      out.pos = {
        x: lerp(pa.pos.x, pb.pos.x, t),
        y: lerp(pa.pos.y, pb.pos.y, t),
        z: lerp(pa.pos.z, pb.pos.z, t),
      };
      out.vel = {
        x: lerp(pa.vel.x, pb.vel.x, t),
        y: lerp(pa.vel.y, pb.vel.y, t),
        z: lerp(pa.vel.z, pb.vel.z, t),
      };
      out.yaw = lerpAngle(pa.yaw, pb.yaw, t);
      out.pitch = lerp(pa.pitch, pb.pitch, t);
      // Discrete state switches at the midpoint.
      if (t < 0.5) {
        out.crouching = pa.crouching;
        out.sprinting = pa.sprinting;
        out.ads = pa.ads;
        out.weapon = pa.weapon;
      }
      return out;
    });

    const prevDrops = new Map(a.drops.map((d) => [d.id, d]));
    const drops = b.drops.map((db) => {
      const da = prevDrops.get(db.id);
      if (!da) return { ...db, pos: { ...db.pos } };
      return {
        ...db,
        pos: {
          x: lerp(da.pos.x, db.pos.x, t),
          y: lerp(da.pos.y, db.pos.y, t),
          z: lerp(da.pos.z, db.pos.z, t),
        },
      };
    });

    // The item leaves its pad when the view reaches the snapshot that says so.
    return {
      tick: renderTick,
      players,
      drops,
      projectiles: lerpProjectiles(a, b, t),
      pickups: a.pickups ?? 0,
      extrapolated: false,
    };
  }
}
