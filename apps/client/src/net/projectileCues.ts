// Thrown projectile cues (v11) from consecutive snapshots: a new projectile was thrown, one stuck
// (wall, floor or player), or one ended (a grenade exploded, a knife hit a player). Sounds and the
// explosion flash play when the interpolated view reaches the cue's tick. Pure: unit-tested.
import type { ProjectileId, Snapshot, SnapshotProjectile } from '@game/shared';

export type ProjectileCueType = 'thrown' | 'stuck' | 'ended';

export interface ProjectileCue {
  /** Snapshot tick the cue happened by. */
  tick: number;
  type: ProjectileCueType;
  p: SnapshotProjectile;
}

export class ProjectileCues {
  private readonly known = new Map<ProjectileId, { stuck: boolean }>();
  private pending: ProjectileCue[] = [];

  /** Reads one snapshot (in arrival order) and queues its cues. */
  push(s: Snapshot): void {
    const seen = new Set<ProjectileId>();
    for (const p of s.projectiles ?? []) {
      seen.add(p.id);
      const k = this.known.get(p.id);
      const copy = { ...p, pos: { ...p.pos } };
      if (!k) this.pending.push({ tick: s.tick, type: 'thrown', p: copy });
      if (p.stuck && !k?.stuck) this.pending.push({ tick: s.tick, type: 'stuck', p: copy });
      if (p.ended) this.pending.push({ tick: s.tick, type: 'ended', p: copy });
      this.known.set(p.id, { stuck: p.stuck });
    }
    for (const id of [...this.known.keys()]) if (!seen.has(id)) this.known.delete(id);
  }

  /**
   * Cues whose tick the view has reached, oldest first. Cues more than `staleTicks` behind the view
   * (a stall) are dropped instead of all playing at once.
   */
  take(viewTick: number, staleTicks = 60): ProjectileCue[] {
    this.pending = this.pending.filter((c) => c.tick > viewTick - staleTicks);
    const due = this.pending.filter((c) => c.tick <= viewTick);
    if (due.length > 0) this.pending = this.pending.filter((c) => c.tick > viewTick);
    return due;
  }

  clear(): void {
    this.known.clear();
    this.pending = [];
  }
}
