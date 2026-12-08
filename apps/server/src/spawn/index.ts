// Spawn selection (doc 10) and spawning a player into the world (spawn protection, doc 06 / Q8).
// Track E calls these from FfaMode.selectSpawn and its respawn / match-start / join-in-progress code.
import {
  BODY,
  DEG2RAD,
  SPAWNS,
  SPAWN_PROTECTION,
  lineOfSight,
  secToTicks,
  spawnPlayer,
} from '@game/shared';
import type {
  MapData,
  MapSpawn,
  PhysicsWorld,
  PlayerId,
  PlayerState,
  TeamId,
  Vec3,
} from '@game/shared';
import type { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';

export type HasLineOfSight = (from: Vec3, to: Vec3) => boolean;

/** Line of sight against the map, in the tuple form GameModeContext uses. */
export function worldLineOfSight(world: PhysicsWorld): HasLineOfSight {
  return (a, b) => lineOfSight(world, { x: a[0], y: a[1], z: a[2] }, { x: b[0], y: b[1], z: b[2] });
}

const eye = (p: Vec3): Vec3 => [p[0], p[1] + BODY.standEyeHeight, p[2]];

/** Team lookup for Team Deathmatch spawns (undefined = no team, treated as an enemy of everyone). */
export type TeamOf = (id: PlayerId) => TeamId | undefined;

/**
 * Doc 10: score each spawn by distance to the nearest living enemy, reject spawns an enemy can see
 * (eye to eye), never spawn within 10 m of an enemy if any other spawn is possible, and pick randomly
 * among the best 3. Fallback order: clear and far > far > clear > anything.
 *
 * Team Deathmatch (`teamOf` given): only the other team counts as enemies, and inside a tier spawns
 * rank by `min(nearest enemy, SPAWNS.teamEnemySafeM) - SPAWNS.teammateWeight x nearest living
 * teammate`, so you come in near your team once you're safely away from the enemy.
 */
export function selectSpawn(
  map: MapData,
  selfId: PlayerId,
  entities: ReadonlyMap<PlayerId, PlayerState> | Iterable<PlayerState>,
  hasLos: HasLineOfSight,
  random: () => number,
  teamOf?: TeamOf,
): MapSpawn {
  const spawns = map.spawns;
  if (spawns.length === 0) throw new Error(`map ${map.id} has no spawns`);
  const list =
    entities instanceof Map ? [...entities.values()] : [...(entities as Iterable<PlayerState>)];
  const others = list.filter((e) => e.alive && e.id !== selfId);
  const myTeam = teamOf?.(selfId);
  const isMate = (e: PlayerState) =>
    teamOf !== undefined && myTeam !== undefined && teamOf(e.id) === myTeam;
  const enemies = others.filter((e) => !isMate(e));
  const mates = others.filter(isMate);
  if (enemies.length === 0 && mates.length === 0)
    return spawns[Math.floor(random() * spawns.length)]!;

  const dist = (sp: MapSpawn, e: PlayerState) =>
    Math.hypot(sp.pos[0] - e.pos.x, sp.pos[1] - e.pos.y, sp.pos[2] - e.pos.z);
  const scored = spawns.map((sp) => {
    let nearest = Infinity;
    let seen = false;
    for (const e of enemies) {
      nearest = Math.min(nearest, dist(sp, e));
      if (SPAWNS.rejectInEnemyLineOfSight && !seen) {
        seen = hasLos(eye(sp.pos), [e.pos.x, e.pos.y + BODY.standEyeHeight, e.pos.z]);
      }
    }
    let score = nearest;
    if (teamOf) {
      let mate = Infinity;
      for (const m of mates) mate = Math.min(mate, dist(sp, m));
      const enemyPart = Math.min(nearest, SPAWNS.teamEnemySafeM);
      score = mate === Infinity ? enemyPart : enemyPart - SPAWNS.teammateWeight * mate;
    }
    return { sp, score, seen, far: nearest >= SPAWNS.minEnemyDistanceM };
  });

  const tiers = [
    scored.filter((s) => s.far && !s.seen),
    scored.filter((s) => s.far),
    scored.filter((s) => !s.seen),
    scored,
  ];
  const pool = tiers.find((t) => t.length > 0)!;
  pool.sort((a, b) => b.score - a.score);
  const best = pool.slice(0, SPAWNS.pickAmongBest);
  return best[Math.min(best.length - 1, Math.floor(random() * best.length))]!.sp;
}

export const SPAWN_PROTECTION_TICKS = secToTicks(SPAWN_PROTECTION.durationSec);

/**
 * Brings `player` to life at `spawn` with a fresh loadout of their selected class and 1 s of spawn
 * protection, then broadcasts the `spawn` event. Map yaw is degrees; state and the event use radians.
 */
export function spawnAt(room: Room, player: RoomPlayer, spawn: MapSpawn, tick: number): void {
  const yaw = spawn.yaw * DEG2RAD;
  spawnPlayer(
    player.state,
    { x: spawn.pos[0], y: spawn.pos[1], z: spawn.pos[2] },
    yaw,
    tick + SPAWN_PROTECTION_TICKS,
  );
  room.broadcastEvent({ kind: 'spawn', playerId: player.id, pos: [...spawn.pos], yaw });
}
