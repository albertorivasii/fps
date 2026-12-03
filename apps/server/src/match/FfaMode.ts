// Free-for-all (D10): +1 per kill, first to the score limit wins; on time, most kills wins,
// ties broken by fewer deaths, then a shared win (doc 06).
// The mode counts kills and deaths (scoring). Damage, headshots, and shots come from combat
// (ctx.combatStats) so nothing is counted twice.
import { RESPAWN, RESULTS, SCORING, SPAWNS, secToTicks } from '@game/shared';
import type { MapSpawn, PlayerId, PlayerMatchStats } from '@game/shared';
import type { GameMode, GameModeContext, KillInfo, MatchEndResult } from './GameMode';

interface StatRow {
  id: PlayerId;
  nickname: string;
  kills: number;
  deaths: number;
  left: boolean;
}

const round = (x: number, decimals: number) => {
  const f = 10 ** decimals;
  return Math.round(x * f) / f;
};

/** Higher is better: more kills, then fewer deaths. */
const compareRank = (a: StatRow, b: StatRow) => b.kills - a.kills || a.deaths - b.deaths;

/** Everyone tied for first place (doc 06: a full tie is a shared win). */
function leaders(rows: StatRow[]): PlayerId[] {
  if (rows.length === 0) return [];
  const best = [...rows].sort(compareRank)[0]!;
  return rows.filter((r) => compareRank(r, best) === 0).map((r) => r.id);
}

export class FfaMode implements GameMode {
  readonly id = 'ffa';
  private rows = new Map<PlayerId, StatRow>();

  onMatchStart(_ctx: GameModeContext): void {
    this.rows.clear();
  }

  onPlayerJoin(_ctx: GameModeContext, id: PlayerId, nickname: string): void {
    this.rows.set(id, {
      id,
      nickname,
      kills: 0,
      deaths: 0,
      left: false,
    });
  }

  onPlayerLeave(_ctx: GameModeContext, id: PlayerId): void {
    const r = this.rows.get(id);
    if (r) r.left = true;
  }

  onKill(_ctx: GameModeContext, kill: KillInfo): void {
    const victim = this.rows.get(kill.victimId);
    if (victim) victim.deaths++;
    if (kill.killerId === kill.victimId) return; // no suicides in v1, but never reward one
    if (kill.weapon === 'melee' && !SCORING.meleeKillsCount) return;
    const killer = this.rows.get(kill.killerId);
    if (killer) killer.kills += SCORING.pointsPerKill;
  }

  onDamage(
    _ctx: GameModeContext,
    _attackerId: PlayerId,
    _victimId: PlayerId,
    _dealt: number,
  ): void {
    // Combat keeps damage dealt (ctx.combatStats).
  }

  onTick(_ctx: GameModeContext): void {
    // Nothing per tick in FFA.
  }

  checkEnd(ctx: GameModeContext): MatchEndResult | null {
    const present = [...this.rows.values()].filter((r) => !r.left);
    // 1. Score limit: whoever reached it wins immediately (two on the same tick share it).
    const reached = present.filter((r) => r.kills >= ctx.settings.scoreLimit);
    if (reached.length > 0) return { reason: 'score', winnerIds: leaders(reached) };
    // 3. Too few players left (checked before time so the reason is accurate).
    if (present.length < ctx.minActivePlayers)
      return { reason: 'players', winnerIds: leaders(present) };
    // 2. Time limit.
    if (ctx.tick >= ctx.endsAtTick) return { reason: 'time', winnerIds: leaders(present) };
    return null;
  }

  /**
   * Placeholder until track D's spawn/ module: prefers spawns far from the nearest living enemy,
   * picking randomly among the best SPAWNS.pickAmongBest. No line-of-sight check yet.
   */
  selectSpawn(ctx: GameModeContext, id: PlayerId): MapSpawn {
    const spawns = ctx.map.spawns;
    if (spawns.length === 0) throw new Error(`map ${ctx.map.id} has no spawns`);
    const enemies = [...ctx.entities.values()].filter((e) => e.alive && e.id !== id);
    const scored = spawns.map((s) => {
      let nearest = Number.POSITIVE_INFINITY;
      for (const e of enemies) {
        nearest = Math.min(
          nearest,
          Math.hypot(e.pos.x - s.pos[0], e.pos.y - s.pos[1], e.pos.z - s.pos[2]),
        );
      }
      return { s, nearest };
    });
    scored.sort((a, b) => b.nearest - a.nearest);
    const pool = enemies.length === 0 ? scored : scored.slice(0, SPAWNS.pickAmongBest);
    return pool[Math.min(pool.length - 1, Math.floor(ctx.random() * pool.length))]!.s;
  }

  respawnDelayTicks(_ctx: GameModeContext, _id: PlayerId): number {
    return secToTicks(RESPAWN.delaySec);
  }

  getStats(ctx: GameModeContext): PlayerMatchStats[] {
    return [...this.rows.values()]
      .sort((a, b) => compareRank(a, b) || a.nickname.localeCompare(b.nickname))
      .map((r) => {
        const c = ctx.combatStats(r.id) ?? {
          damageDealt: 0,
          headshots: 0,
          shotsFired: 0,
          shotsHit: 0,
        };
        return {
          id: r.id,
          nickname: r.nickname,
          kills: r.kills,
          deaths: r.deaths,
          kd: round(r.kills / Math.max(r.deaths, 1), RESULTS.kdDecimals),
          damageDealt: Math.round(c.damageDealt),
          headshots: c.headshots,
          shotsFired: c.shotsFired,
          shotsHit: c.shotsHit,
          accuracy: c.shotsFired > 0 ? round(c.shotsHit / c.shotsFired, 3) : 0,
          left: r.left,
        };
      });
  }
}
