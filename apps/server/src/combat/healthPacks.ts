// Health packs (doc 09, D169): fixed points from the map JSON (`healthPacks`), arena style.
// Server-authoritative. A living, hurt player walking over one gets `HEALTH_PACKS.heal` health; a
// full-health player leaves it lying there. Clients see which are present through bits 8..15 of
// `Snapshot.pickups` (v10).
import { HEALTH_PACKS, HEALTH_PACK_BIT0, PICKUPS, healPlayer, secToTicks } from '@game/shared';
import type { MapData, PlayerState } from '@game/shared';

export const HEALTH_PACK_RESPAWN_TICKS = secToTicks(HEALTH_PACKS.respawnSec);

export interface HealthPackTaken {
  playerId: number;
  index: number;
  healed: number;
}

export class HealthPacks {
  private map: MapData | null = null;
  /** Per pack: the tick it is back on its pad. At or before the current tick = lying there. */
  private availableAt: number[] = [];

  /** Every pack back on its pad (match start, and whenever the map changes). */
  reset(map: MapData | null = this.map): void {
    this.map = map;
    const n = Math.min(map?.healthPacks?.length ?? 0, HEALTH_PACKS.maxPerMap);
    this.availableAt = new Array<number>(n).fill(Number.NEGATIVE_INFINITY);
  }

  mapOf(): MapData | null {
    return this.map;
  }

  isPresent(index: number, tick: number): boolean {
    const at = this.availableAt[index];
    return at !== undefined && tick >= at;
  }

  /** Snapshot bits, already shifted: bit 8 + i set = pack i is on its pad at `tick`. */
  bits(tick: number): number {
    let b = 0;
    for (let i = 0; i < this.availableAt.length; i++)
      if (this.isPresent(i, tick)) b |= 1 << (HEALTH_PACK_BIT0 + i);
    return b;
  }

  /** One tick of walk-over pickups. Taken → back exactly `respawnSec` later, counted from this tick. */
  update(map: MapData, players: Iterable<PlayerState>, tick: number): HealthPackTaken[] {
    if (map !== this.map) this.reset(map);
    const taken: HealthPackTaken[] = [];
    const spots = (this.map?.healthPacks ?? []).slice(0, this.availableAt.length);
    if (spots.length === 0) return taken;
    for (const p of players) {
      if (!p.alive) continue;
      spots.forEach((spot, i) => {
        if (!this.isPresent(i, tick)) return;
        const [x, y, z] = spot.pos;
        if (
          Math.hypot(p.pos.x - x, p.pos.z - z) > PICKUPS.radiusM ||
          Math.abs(p.pos.y - y) > PICKUPS.heightM
        )
          return;
        const healed = healPlayer(p, HEALTH_PACKS.heal);
        if (healed <= 0) return;
        this.availableAt[i] = tick + HEALTH_PACK_RESPAWN_TICKS;
        taken.push({ playerId: p.id, index: i, healed });
      });
    }
    return taken;
  }
}
