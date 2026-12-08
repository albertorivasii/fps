// v14 Team Deathmatch UI model: lobby columns + Switch team, match bar, scoreboard grouping, kill
// feed tint, results by team, Esc-menu switch while dead, radar teammates. FFA unchanged.
import { describe, expect, it } from 'vitest';
import { TDM } from '@game/shared';
import type { LobbyPlayer, LobbyStateData, ServerJsonMessage, TeamId } from '@game/shared';
import { applyMessage, buildView, initialState, teamSwitch } from './model';
import type { UiState } from './model';
import type { LocalFrame } from './types';

const opts = { viewportWidth: 1920, showFps: false, showPing: false };
const P = (id: number, nickname: string, team: TeamId): LobbyPlayer => ({
  id,
  nickname,
  cls: 'ar',
  color: id - 1,
  team,
});
const tdmLobby = (over: Partial<LobbyStateData> = {}): LobbyStateData => ({
  phase: 'lobby',
  hostId: 1,
  players: [P(1, 'Ace', 'red'), P(2, 'Bo', 'blue'), P(3, 'Cyd', 'red'), P(4, 'Dee', 'blue')],
  settings: { mode: 'tdm', map: 'drydock', scoreLimit: 40, timeLimitSec: 600 },
  ...over,
});
const frame = (over: Partial<LocalFrame> = {}): LocalFrame => ({
  serverTick: 1000,
  pingMs: null,
  fps: null,
  alive: true,
  health: 100,
  shield: 50,
  weapon: 'ar',
  cls: 'ar',
  mag: 24,
  reserve: 90,
  pistolMag: 12,
  pistolReserve: 36,
  adsT: 0,
  spreadDeg: 1,
  hfovDeg: 90,
  yaw: 0,
  spawnProtected: false,
  reloading: false,
  interactPrompt: null,
  ...over,
});

function joined(me = 1, over: Partial<LobbyStateData> = {}): UiState {
  const s = initialState();
  applyMessage(
    s,
    {
      t: 'welcome',
      playerId: me,
      tickRate: 60,
      snapshotRate: 30,
      serverTick: 0,
      lobby: tdmLobby(over),
    },
    0,
  );
  return s;
}

function playing(me = 1): UiState {
  const s = joined(me);
  const msgs: ServerJsonMessage[] = [
    {
      t: 'matchStart',
      map: 'drydock',
      settings: tdmLobby().settings,
      startTick: 600,
      endsAtTick: 600 + 36000,
    },
    { t: 'lobbyState', ...tdmLobby({ phase: 'playing' }) },
  ];
  for (const m of msgs) applyMessage(s, m, 0);
  s.frame = frame();
  return s;
}

describe('TDM lobby', () => {
  it('shows two team columns (Red, Blue) and a Switch team button', () => {
    const v = buildView(joined(3), 0, opts);
    expect(v.lobby.teams!.map((t) => [t.name, t.rows.map((r) => r.nickname)])).toEqual([
      ['Red', ['Ace', 'Cyd']],
      ['Blue', ['Bo', 'Dee']],
    ]);
    expect(v.lobby.teams![0]!.color).toBe(TDM.colors.red);
    expect(v.lobby.players.find((p) => p.me)?.team).toBe('red');
    // 2 v 2: moving makes it 1 v 3, refused.
    expect(v.lobby.teamSwitch).toEqual({
      myTeam: 'red',
      other: 'blue',
      otherName: 'Blue',
      allowed: false,
    });
  });

  it('allows a switch that keeps the teams within one', () => {
    const s = joined(1, {
      players: [P(1, 'Ace', 'red'), P(2, 'Bo', 'blue'), P(3, 'Cyd', 'red')],
    });
    expect(teamSwitch(s)).toMatchObject({ other: 'blue', allowed: true }); // 1 v 2
    const t = joined(2, {
      players: [P(1, 'Ace', 'red'), P(2, 'Bo', 'blue'), P(3, 'Cyd', 'red')],
    });
    expect(teamSwitch(t)).toMatchObject({ other: 'red', allowed: false }); // 3 v 0
  });

  it('FFA: no columns, no switch, no team on rows', () => {
    const s = joined(1, {
      players: [
        { id: 1, nickname: 'Ace', cls: 'ar', color: 0 },
        { id: 2, nickname: 'Bo', cls: 'ar', color: 1 },
      ],
      settings: { mode: 'ffa', map: 'drydock', scoreLimit: 20, timeLimitSec: 600 },
    });
    const v = buildView(s, 0, opts);
    expect(v.lobby.teams).toBeNull();
    expect(v.lobby.teamSwitch).toBeNull();
    expect(v.lobby.players.every((p) => p.team === null)).toBe(true);
    expect(v.lobby.settings.mode).toBe('ffa');
  });
});

describe('TDM in a match', () => {
  const scoreboard: ServerJsonMessage = {
    t: 'scoreboard',
    scores: [
      { id: 1, kills: 5, deaths: 2, damage: 900, pingMs: 30, team: 'red' },
      { id: 2, kills: 7, deaths: 3, damage: 1200, pingMs: 40, team: 'blue' },
      { id: 3, kills: 6, deaths: 4, damage: 1000, pingMs: 20, team: 'red' },
      { id: 4, kills: 1, deaths: 6, damage: 300, pingMs: 50, team: 'blue' },
    ],
    teams: { red: 11, blue: 8 },
  };

  it('the match bar shows RED x — y BLUE instead of the leader', () => {
    const s = playing();
    applyMessage(s, scoreboard, 0);
    const v = buildView(s, 0, opts);
    expect(v.hud.matchBar).toBe('9:54   RED 11 — 8 BLUE  (to 40)');
    expect(v.hud.matchTeams).toMatchObject({ red: 11, blue: 8, limit: 40, myTeam: 'red' });
  });

  it('the scoreboard is grouped by team with totals, my team first, sorted by kills', () => {
    const s = playing(2);
    applyMessage(s, scoreboard, 0);
    s.scoreboardHeld = true;
    const g = buildView(s, 0, opts).scoreboardTeams!;
    expect(g.map((t) => [t.team, t.score, t.mine, t.rows.map((r) => r.id)])).toEqual([
      ['blue', 8, true, [2, 4]],
      ['red', 11, false, [3, 1]],
    ]);
    s.scoreboardHeld = false;
    expect(buildView(s, 0, opts).scoreboardTeams).toBeNull();
  });

  it('kill feed names are tinted by team', () => {
    const s = playing();
    applyMessage(
      s,
      { t: 'event', kind: 'kill', killerId: 2, victimId: 1, weapon: 'ar', headshot: false },
      0,
    );
    const k = buildView(s, 0, opts).killFeed[0]!;
    expect(k.killerTeamColor).toBe(TDM.colors.blue);
    expect(k.victimTeamColor).toBe(TDM.colors.red);
  });

  it('the Esc menu offers Switch team only while dead', () => {
    const s = playing(1);
    s.players = s.players.filter((p) => p.id !== 4); // red 2 v blue 1: a red may move
    s.menuOpen = true;
    expect(buildView(s, 0, opts).menuTeam).toBeNull(); // alive
    s.frame = frame({ alive: false });
    expect(buildView(s, 0, opts).menuTeam).toMatchObject({ other: 'blue', allowed: true });
  });

  it('the radar carries living teammates', () => {
    const s = playing();
    s.frame = frame({ radar: { x: 0, z: 0, pings: [], mates: [{ id: 3, x: 5, z: 5 }] } });
    expect(buildView(s, 0, opts).radar?.mates).toEqual([{ id: 3, x: 5, z: 5 }]);
  });
});

describe('TDM results', () => {
  const end = (winnerTeam: TeamId | null): ServerJsonMessage => ({
    t: 'matchEnd',
    winnerIds: winnerTeam === 'red' ? [1, 3] : winnerTeam === 'blue' ? [2, 4] : [],
    teams: winnerTeam === null ? { red: 20, blue: 20 } : { red: 40, blue: 31 },
    winnerTeam,
    stats: [
      { id: 2, nickname: 'Bo', team: 'blue', kills: 15, deaths: 10 },
      { id: 1, nickname: 'Ace', team: 'red', kills: 14, deaths: 9 },
      { id: 3, nickname: 'Cyd', team: 'red', kills: 13, deaths: 8, left: true },
      { id: 4, nickname: 'Dee', team: 'blue', kills: 2, deaths: 13 },
    ].map((x) => ({
      kd: 1,
      damageDealt: 100,
      headshots: 0,
      shotsFired: 10,
      shotsHit: 5,
      accuracy: 0.5,
      left: false,
      ...x,
    })) as never,
  });
  const results = (me: number, msg: ServerJsonMessage) => {
    const s = playing(me);
    applyMessage(s, msg, 0);
    applyMessage(s, { t: 'lobbyState', ...tdmLobby({ phase: 'results' }) }, 0);
    return buildView(s, 0, opts).results!;
  };

  it('names the winning team, shows the final score, groups players winners first', () => {
    const r = results(1, end('red'));
    expect(r.title).toBe('Red team wins — you win!');
    expect(r.subtitle).toBe('RED 40 — 31 BLUE');
    expect(r.teams!.map((t) => [t.team, t.score, t.rows.map((x) => x.nickname)])).toEqual([
      ['red', 40, ['Ace', 'Cyd']],
      ['blue', 31, ['Bo', 'Dee']],
    ]);
    // Everyone on the winning team is highlighted, leavers too.
    expect(r.teams![0]!.rows.every((x) => x.winner)).toBe(true);
    expect(r.teams![0]!.rows[1]).toMatchObject({ left: true, winner: true });
    expect(r.teams![1]!.rows.some((x) => x.winner)).toBe(false);
    expect(results(2, end('red')).title).toBe('Red team wins — you lose');
  });

  it('a tie is a draw', () => {
    const r = results(1, end(null));
    expect(r.title).toBe('Draw');
    expect(r.subtitle).toBe('RED 20 — 20 BLUE');
    expect(r.rows.some((x) => x.winner)).toBe(false);
  });
});
