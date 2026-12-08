// Team Deathmatch (s16, doc 06): two teams, Red and Blue. A team scores +1 for every kill by one of
// its members; a suicide or self-kill takes TDM.suicidePenalty off the player's team (personal kills
// and deaths count as in FFA). First team to the score limit wins; on time (or too few players) the
// higher team score wins, an equal score is a draw.
//
// Teams live on the room's players (`ctx.teamOf`), so auto-assignment, switches and rebalancing are
// the MatchController's job. Team scores are banked at kill time, so a player who switches team while
// dead leaves what they earned with the old team.
import { SCORING, TDM } from '@game/shared';
import type { MapSpawn, PlayerId, PlayerMatchStats, TeamId, TeamScores } from '@game/shared';
import { selectSpawn } from '../spawn';
import { FfaMode } from './FfaMode';
import type { GameModeContext, KillInfo, MatchEndResult } from './GameMode';

/** The leading team, or null on equal scores (a draw). */
export function leadingTeam(t: TeamScores): TeamId | null {
  return t.red > t.blue ? 'red' : t.blue > t.red ? 'blue' : null;
}

export class TdmMode extends FfaMode {
  override readonly id = 'tdm';
  private scores: TeamScores = { red: 0, blue: 0 };
  /** Last known team per player (kept for players who left, for the results). */
  private readonly teamById = new Map<PlayerId, TeamId>();

  override onMatchStart(ctx: GameModeContext): void {
    super.onMatchStart(ctx);
    this.scores = { red: 0, blue: 0 };
    this.teamById.clear();
  }

  override onPlayerJoin(ctx: GameModeContext, id: PlayerId, nickname: string): void {
    super.onPlayerJoin(ctx, id, nickname);
    this.team(ctx, id);
  }

  /** The player's current team (remembered, so it's still known after they leave). */
  private team(ctx: GameModeContext, id: PlayerId): TeamId | undefined {
    const t = ctx.teamOf?.(id);
    if (t) this.teamById.set(id, t);
    return t ?? this.teamById.get(id);
  }

  override onKill(ctx: GameModeContext, kill: KillInfo): void {
    super.onKill(ctx, kill); // personal kills and deaths, as in FFA
    if (kill.killerId === kill.victimId) {
      const t = this.team(ctx, kill.victimId);
      if (t) this.scores[t] -= TDM.suicidePenalty;
      return;
    }
    if (kill.weapon === 'melee' && !SCORING.meleeKillsCount) return;
    const killerTeam = this.team(ctx, kill.killerId);
    const victimTeam = this.team(ctx, kill.victimId);
    // Friendly fire is off, so a teamkill can't happen; never reward one if it somehow does.
    if (!killerTeam || killerTeam === victimTeam) return;
    this.scores[killerTeam] += SCORING.pointsPerKill;
  }

  teamScores(_ctx: GameModeContext): TeamScores {
    return { ...this.scores };
  }

  private result(ctx: GameModeContext, reason: MatchEndResult['reason']): MatchEndResult {
    const winnerTeam = leadingTeam(this.scores);
    const winnerIds =
      winnerTeam === null
        ? []
        : [...this.rows.values()]
            .filter((r) => !r.left && this.team(ctx, r.id) === winnerTeam)
            .map((r) => r.id);
    return { reason, winnerIds, teams: { ...this.scores }, winnerTeam };
  }

  override checkEnd(ctx: GameModeContext): MatchEndResult | null {
    // 1. A team reached the score limit.
    if (Math.max(this.scores.red, this.scores.blue) >= ctx.settings.scoreLimit)
      return this.result(ctx, 'score');
    // 3. Too few players left (checked before time so the reason is accurate).
    const present = [...this.rows.values()].filter((r) => !r.left);
    if (present.length < ctx.minActivePlayers) return this.result(ctx, 'players');
    // 2. Time limit: the higher team score wins, equal = draw.
    if (ctx.tick >= ctx.endsAtTick) return this.result(ctx, 'time');
    return null;
  }

  /** Near living teammates, away from (and out of sight of) living enemies (doc 10, s16). */
  override selectSpawn(ctx: GameModeContext, id: PlayerId): MapSpawn {
    const teamOf = ctx.teamOf ?? ((pid: PlayerId) => this.teamById.get(pid));
    return selectSpawn(ctx.map, id, ctx.entities, ctx.hasLineOfSight, ctx.random, teamOf);
  }

  override getStats(ctx: GameModeContext): PlayerMatchStats[] {
    return super.getStats(ctx).map((st) => {
      const team = this.team(ctx, st.id);
      return team ? { ...st, team } : st;
    });
  }
}
