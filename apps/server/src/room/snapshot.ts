// PlayerState -> Snapshot entries (doc 04). Pure, so the layout rules are unit-tested here.
import { heldWeapon } from '@game/shared';
import type { PlayerState, SnapshotDrop, SnapshotPlayer, Snapshot } from '@game/shared';

export function toSnapshotPlayer(s: PlayerState, tick: number, own: boolean): SnapshotPlayer {
  const w = s.weapon;
  const p: SnapshotPlayer = {
    id: s.id,
    alive: s.alive,
    crouching: s.stance === 'crouch',
    sprinting: s.sprinting,
    ads: w.adsT > 0,
    reloading: w.reloadEndTick !== null,
    onLadder: s.ladder >= 0,
    spawnProtected: s.alive && s.spawnProtectedUntilTick > tick,
    pos: { x: s.pos.x, y: s.pos.y, z: s.pos.z },
    vel: { x: s.vel.x, y: s.vel.y, z: s.vel.z },
    yaw: s.yaw,
    pitch: s.pitch,
    weapon: heldWeapon(s),
    cls: s.cls,
  };
  if (own) {
    p.own = {
      health: s.health,
      shield: s.shield,
      mag: w.primaryAmmo.mag,
      reserve: w.primaryAmmo.reserve,
      pistolMag: w.pistolAmmo.mag,
      pistolReserve: w.pistolAmmo.reserve,
    };
  }
  return p;
}

/**
 * Builds the snapshot for one receiver: every player, with `own` extras only on the receiver's
 * entry, and the receiver's own lastProcessedSeq.
 */
export function buildSnapshot(
  tick: number,
  receiverId: number,
  lastProcessedSeq: number,
  states: Iterable<PlayerState>,
  drops: SnapshotDrop[],
): Snapshot {
  const players: SnapshotPlayer[] = [];
  for (const s of states) players.push(toSnapshotPlayer(s, tick, s.id === receiverId));
  return { tick, lastProcessedSeq, players, drops };
}
