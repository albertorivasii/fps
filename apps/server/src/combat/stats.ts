// Per-player combat counters. Track E builds the results screen from these (doc 06, D14).
import type { PlayerId } from '@game/shared';

export interface CombatStats {
  kills: number;
  deaths: number;
  damageDealt: number;
  /** Head-hitbox hits that dealt damage. */
  headshots: number;
  /** Gun shots only; melee is excluded. */
  shotsFired: number;
  /** Gun shots that dealt damage to a player. */
  shotsHit: number;
}

export const emptyStats = (): CombatStats => ({
  kills: 0,
  deaths: 0,
  damageDealt: 0,
  headshots: 0,
  shotsFired: 0,
  shotsHit: 0,
});

export class StatsBook {
  private readonly rows = new Map<PlayerId, CombatStats>();
  row(id: PlayerId): CombatStats {
    let r = this.rows.get(id);
    if (!r) this.rows.set(id, (r = emptyStats()));
    return r;
  }
  get(id: PlayerId): CombatStats | undefined {
    return this.rows.get(id);
  }
  reset(): void {
    this.rows.clear();
  }
}
