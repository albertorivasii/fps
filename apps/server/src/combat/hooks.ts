// Combines RoomHooks from several tracks (D combat, E match) into the one object Room accepts.
import type { SnapshotDrop } from '@game/shared';
import type { RoomHooks } from '../room/room';

/** Calls each hook in argument order; `drops` concatenates every provider's drops, `pickups` ORs. */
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
    pickups(room, tick) {
      let bits = 0;
      for (const h of all) if (h.pickups) bits |= h.pickups(room, tick);
      return bits;
    },
  };
}
