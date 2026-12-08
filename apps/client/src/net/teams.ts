// v14 Team Deathmatch on the client: who is on which team, from the latest lobby state (snapshots
// carry no team). Pure, so the rules the renderer, radar and aim assist follow are unit-tested.
import type { LobbyPlayer, LobbyStateData, PlayerId, TeamId } from '@game/shared';

export class TeamView {
  /** Teams are in play (the mode setting is TDM). */
  active = false;
  private myId: PlayerId | null = null;
  private readonly teams = new Map<PlayerId, TeamId>();
  private readonly names = new Map<PlayerId, string>();

  /** Call with every Welcome / LobbyState. */
  update(lobby: Pick<LobbyStateData, 'players' | 'settings'>, myId: PlayerId | null): void {
    this.active = lobby.settings.mode === 'tdm';
    this.myId = myId;
    this.teams.clear();
    this.names.clear();
    for (const p of lobby.players as LobbyPlayer[]) {
      this.names.set(p.id, p.nickname);
      if (this.active && p.team) this.teams.set(p.id, p.team);
    }
  }

  /** A player's team in TDM, else undefined. */
  teamOf(id: PlayerId): TeamId | undefined {
    return this.active ? this.teams.get(id) : undefined;
  }

  get myTeam(): TeamId | undefined {
    return this.myId === null ? undefined : this.teamOf(this.myId);
  }

  /** True for another player on my team (TDM only). */
  isMate(id: PlayerId): boolean {
    const mine = this.myTeam;
    return id !== this.myId && mine !== undefined && this.teams.get(id) === mine;
  }

  /** Nameplate text over a teammate's head (always shown in TDM), or null (enemies, FFA). */
  nameplate(id: PlayerId): string | null {
    return this.isMate(id) ? (this.names.get(id) ?? null) : null;
  }
}
