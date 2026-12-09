// PlayerState -> Snapshot entries (doc 04). Pure, so the layout rules are unit-tested here.
import { heldWeapon, isBurning, isFlaming, isJetting } from '@game/shared';
import type {
  PlayerState,
  Snapshot,
  SnapshotDrop,
  SnapshotPlayer,
  SnapshotProjectile,
  SnapshotShot,
} from '@game/shared';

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
  if (isFlaming(s, tick)) p.flaming = true; // v13 (s15)
  if (isBurning(s, tick)) p.burning = true;
  if (isJetting(s)) p.jetting = true; // v15 (s17)
  if (own) {
    p.own = {
      health: s.health,
      shield: s.shield,
      mag: w.primaryAmmo.mag,
      reserve: w.primaryAmmo.reserve,
      pistolMag: w.pistolAmmo.mag,
      pistolReserve: w.pistolAmmo.reserve,
      secondary: w.secondary,
      slideTicks: s.slideTicks,
      slideCooldownTicks: s.slideCooldownTicks,
      grenades: w.grenades,
      knives: w.knives,
      jetFuel: s.jetFuel,
      jetTicks: s.jetTicks,
      jetDelayTicks: s.jetDelayTicks,
    };
    if (w.specialAmmo)
      p.own.special = {
        weapon: w.specialAmmo.weapon,
        mag: w.specialAmmo.mag,
        reserve: w.specialAmmo.reserve,
      };
  }
  return p;
}

/**
 * Builds the snapshot for one receiver: every player, with `own` extras only on the receiver's
 * entry, the receiver's own lastProcessedSeq, and other players' shots (v5; the receiver's own
 * shots are predicted locally, so they're left out), the map weapon pickups on their pad (v6), and
 * the live thrown projectiles (v11, everyone's, the receiver's own included).
 */
export function buildSnapshot(
  tick: number,
  receiverId: number,
  lastProcessedSeq: number,
  states: Iterable<PlayerState>,
  drops: SnapshotDrop[],
  shots: readonly SnapshotShot[] = [],
  pickups = 0,
  projectiles: readonly SnapshotProjectile[] = [],
): Snapshot {
  const players: SnapshotPlayer[] = [];
  for (const s of states) players.push(toSnapshotPlayer(s, tick, s.id === receiverId));
  const snap: Snapshot = { tick, lastProcessedSeq, players, drops };
  const others = shots.filter((sh) => sh.shooterId !== receiverId);
  if (others.length > 0) snap.shots = others;
  if (pickups !== 0) snap.pickups = pickups;
  if (projectiles.length > 0) snap.projectiles = [...projectiles];
  return snap;
}

/** A fired shot as a snapshot entry: direction as yaw/pitch (same convention as viewDir). */
export function toSnapshotShot(
  shooterId: number,
  shot: { weapon: SnapshotShot['weapon']; dir: { x: number; y: number; z: number } },
  hitDist: number | null,
): SnapshotShot {
  const d = shot.dir;
  return {
    shooterId,
    weapon: shot.weapon,
    yaw: Math.atan2(-d.x, -d.z),
    pitch: Math.asin(Math.max(-1, Math.min(1, d.y))),
    hitDist,
  };
}
