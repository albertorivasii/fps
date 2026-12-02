// Free-for-all (D10). TODO(track E for scoring/end; track D for selectSpawn): implement.
import { RESPAWN, secToTicks } from '@game/shared';
import type { MapSpawn, PlayerId, PlayerMatchStats } from '@game/shared';
import type { GameMode, GameModeContext, KillInfo, MatchEndResult } from './GameMode';

export class FfaMode implements GameMode {
  readonly id = 'ffa';

  onMatchStart(_ctx: GameModeContext): void {
    // TODO(track E): reset scores and stats.
  }

  onPlayerJoin(_ctx: GameModeContext, _id: PlayerId): void {
    // TODO(track E): create a stats row with 0 kills.
  }

  onPlayerLeave(_ctx: GameModeContext, _id: PlayerId): void {
    // TODO(track E): mark the stats row as left.
  }

  onKill(_ctx: GameModeContext, _kill: KillInfo): void {
    // TODO(track E): +1 kill for the killer, +1 death for the victim.
  }

  onDamage(
    _ctx: GameModeContext,
    _attackerId: PlayerId,
    _victimId: PlayerId,
    _dealt: number,
  ): void {
    // TODO(track E/D): accumulate damage dealt.
  }

  onTick(_ctx: GameModeContext): void {
    // Nothing per tick in FFA yet.
  }

  checkEnd(_ctx: GameModeContext): MatchEndResult | null {
    // TODO(track E): score limit, time limit (tie-break by fewer deaths), < 2 players.
    return null;
  }

  selectSpawn(ctx: GameModeContext, _id: PlayerId): MapSpawn {
    // TODO(track D): score spawns by distance to the nearest living enemy, reject line of sight,
    // pick randomly among the best 3. Placeholder: a random spawn.
    const spawns = ctx.map.spawns;
    const s = spawns[Math.floor(ctx.random() * spawns.length)];
    if (!s) throw new Error(`map ${ctx.map.id} has no spawns`);
    return s;
  }

  respawnDelayTicks(_ctx: GameModeContext, _id: PlayerId): number {
    return secToTicks(RESPAWN.delaySec);
  }

  getStats(_ctx: GameModeContext): PlayerMatchStats[] {
    // TODO(track E)
    return [];
  }
}
