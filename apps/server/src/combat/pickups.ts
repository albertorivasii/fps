// Map weapon pickups (doc 09): the Rocket Launcher (s13; the Super Shotgun before) and the
// Flamethrower (s15) lying at fixed points of the map, arena style.
// Server-authoritative. Clients see which pickups are on their pad through `Snapshot.pickups`.
import { PICKUPS, fullSpecialAmmo, giveSpecialAmmo, secToTicks } from '@game/shared';
import type { MapData, MapWeaponPickup, PlayerState } from '@game/shared';

export const pickupRespawnTicks = (weapon: MapWeaponPickup['weapon']): number =>
  secToTicks(PICKUPS[weapon].respawnSec);

export interface PickupTaken {
  playerId: number;
  index: number;
  weapon: MapWeaponPickup['weapon'];
}

export class WeaponPickups {
  private map: MapData | null = null;
  /** Per map pickup: the tick it is back on its pad. At or before the current tick = lying there. */
  private availableAt: number[] = [];

  /** Every pickup back on its pad (match start, and whenever the map changes). */
  reset(map: MapData | null = this.map): void {
    this.map = map;
    const n = Math.min(map?.weaponPickups?.length ?? 0, PICKUPS.maxPerMap);
    this.availableAt = new Array<number>(n).fill(Number.NEGATIVE_INFINITY);
  }

  /** The map the current state belongs to. */
  mapOf(): MapData | null {
    return this.map;
  }

  private spots(): readonly MapWeaponPickup[] {
    return (this.map?.weaponPickups ?? []).slice(0, this.availableAt.length);
  }

  isPresent(index: number, tick: number): boolean {
    const at = this.availableAt[index];
    return at !== undefined && tick >= at;
  }

  /** Tick pickup `index` is (or was) back on its pad. */
  availableAtTick(index: number): number | undefined {
    return this.availableAt[index];
  }

  /** Snapshot bitmask: bit i set = pickup i is on its pad at `tick`. */
  bits(tick: number): number {
    let b = 0;
    for (let i = 0; i < this.availableAt.length; i++) if (this.isPresent(i, tick)) b |= 1 << i;
    return b;
  }

  /**
   * One tick of walk-over pickups on `map`. A living player inside the pickup radius takes it if it
   * does anything for them (no special gun yet, a different one, which it replaces, or the same one
   * below full; see `giveSpecialAmmo`); a player with the same gun full leaves it lying there.
   * Taken → back exactly `respawnSec` later, counted from this tick.
   */
  update(map: MapData, players: Iterable<PlayerState>, tick: number): PickupTaken[] {
    if (map !== this.map) this.reset(map);
    const taken: PickupTaken[] = [];
    const spots = this.spots();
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
        if (giveSpecialAmmo(p, fullSpecialAmmo(spot.weapon), tick) <= 0) return;
        this.availableAt[i] = tick + pickupRespawnTicks(spot.weapon);
        taken.push({ playerId: p.id, index: i, weapon: spot.weapon });
      });
    }
    return taken;
  }
}
