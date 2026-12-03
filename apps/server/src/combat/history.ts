// Lag-compensation history (doc 03): per-player hitbox positions for the last second, so a shot can be
// judged against where the shooter saw targets (`renderTick`), rewound at most MAX_REWIND_MS.
// States are never mutated: rewinding means reading old positions, so there is nothing to restore.
import { LAG_COMP_HISTORY_MS, MAX_REWIND_MS, hitboxesAt, msToTicks } from '@game/shared';
import type { Hitboxes, PlayerId, PlayerState, Stance, V3 } from '@game/shared';

export const HISTORY_TICKS = msToTicks(LAG_COMP_HISTORY_MS);
export const MAX_REWIND_TICKS = msToTicks(MAX_REWIND_MS);

interface Sample {
  tick: number;
  alive: boolean;
  pos: V3;
  stance: Stance;
}

/** Ring buffer of one player's samples, indexed by tick. */
class Track {
  private readonly buf: (Sample | undefined)[] = new Array(HISTORY_TICKS);
  record(s: PlayerState, tick: number): void {
    this.buf[tick % HISTORY_TICKS] = {
      tick,
      alive: s.alive,
      pos: { x: s.pos.x, y: s.pos.y, z: s.pos.z },
      stance: s.stance,
    };
  }
  /** The newest sample at or before `tick` that is still in the window. */
  at(tick: number): Sample | undefined {
    for (let t = tick; t > tick - HISTORY_TICKS; t--) {
      const s = this.buf[((t % HISTORY_TICKS) + HISTORY_TICKS) % HISTORY_TICKS];
      if (s && s.tick === t) return s;
    }
    return undefined;
  }
}

/** The tick a shot is judged at: the client's renderTick, clamped to [now - 200 ms, now]. */
export function rewindTick(renderTick: number, now: number): number {
  return Math.min(now, Math.max(renderTick, now - MAX_REWIND_TICKS));
}

export class HitboxHistory {
  private readonly tracks = new Map<PlayerId, Track>();

  /** Call once per tick after every input was simulated. */
  record(states: Iterable<PlayerState>, tick: number): void {
    for (const s of states) {
      let t = this.tracks.get(s.id);
      if (!t) this.tracks.set(s.id, (t = new Track()));
      t.record(s, tick);
    }
  }

  forget(id: PlayerId): void {
    this.tracks.delete(id);
  }

  /**
   * Hitboxes of `target` as they were at `tick`, or null if the target was dead then or is dead now.
   * `tick >= now` (or no history yet) uses the live state.
   */
  hitboxesAt(target: PlayerState, tick: number, now: number): Hitboxes | null {
    if (!target.alive) return null;
    if (tick >= now) return hitboxesAt(target.pos, target.stance);
    const s = this.tracks.get(target.id)?.at(tick);
    if (!s) return hitboxesAt(target.pos, target.stance);
    return s.alive ? hitboxesAt(s.pos, s.stance) : null;
  }
}
