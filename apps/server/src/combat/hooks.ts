// Combines RoomHooks from several tracks (D combat, E match) into the one object Room accepts.
import type { SnapshotDrop, SnapshotProjectile } from '@game/shared';
import type { RoomHooks } from '../room/room';

/**
 * Calls each hook in argument order; `drops` and `projectiles` concatenate every provider's
 * entries, `pickups` ORs.
 */
export function composeHooks(...all: RoomHooks[]): RoomHooks {
  return {
    onWeaponStep(room, player, result, input, tick) {
      for (const h of all) h.onWeaponStep?.(room, player, result, input, tick);
    },
    afterTick(room, tick) {
      for (const h of all) h.afterTick?.(room, tick);
    },
    drops(room) {
      const out: SnapshotDrop[] = [];
      for (const h of all) if (h.drops) out.push(...h.drops(room));
      return out;
    },
    projectiles(room, tick) {
      const out: SnapshotProjectile[] = [];
      for (const h of all) if (h.projectiles) out.push(...h.projectiles(room, tick));
      return out;
    },
    pickups(room, tick) {
      let bits = 0;
      for (const h of all) if (h.pickups) bits |= h.pickups(room, tick);
      return bits;
    },
  };
}
