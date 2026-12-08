import { describe, expect, it } from 'vitest';
import { createPlayerState, maps, spawnPlayer } from '@game/shared';
import type { KillWeapon, MapSpawn, PlayerState, TeamId } from '@game/shared';
import { TdmMode, leadingTeam } from './TdmMode';
import type { GameModeContext } from './GameMode';

// Players 1, 3 are Red; 2, 4 are Blue.
const teams = new Map<number, TeamId>([
  [1, 'red'],
  [2, 'blue'],
  [3, 'red'],
  [4, 'blue'],
]);

const ctx = (over: Partial<GameModeContext> = {}): GameModeContext => ({
  tick: 100,
  map: maps['test-box'],
  settings: { mode: 'tdm', map: 'test-box', scoreLimit: 3, timeLimitSec: 600 },
  entities: new Map(),
  endsAtTick: 1000,
  minActivePlayers: 2,
  combatStats: () => undefined,
  random: () => 0,
  hasLineOfSight: () => false,
  teamOf: (id) => teams.get(id),
  ...over,
});

function mode(n = 4) {
  const m = new TdmMode();
  m.onMatchStart(ctx());
  for (let i = 1; i <= n; i++) m.onPlayerJoin(ctx(), i, `P${i}`);
  return m;
}

const kill = (m: TdmMode, killerId: number, victimId: number, weapon: KillWeapon = 'ar') =>
  m.onKill(ctx(), { killerId, victimId, weapon, headshot: false, tick: 1 });

describe('TdmMode scoring', () => {
  it('a kill scores for the killer’s team (melee too); personal kills/deaths as in FFA', () => {
    const m = mode();
    kill(m, 1, 2);
    kill(m, 3, 4, 'melee');
    kill(m, 2, 1);
    expect(m.teamScores(ctx())).toEqual({ red: 2, blue: 1 });
    const stats = m.getStats(ctx());
    expect(stats.find((s) => s.id === 1)).toMatchObject({ kills: 1, deaths: 1, team: 'red' });
    expect(stats.find((s) => s.id === 4)).toMatchObject({ kills: 0, deaths: 1, team: 'blue' });
  });

  it('a suicide / self-kill takes a point off your team and counts as your death', () => {
    const m = mode();
    kill(m, 1, 2);
    kill(m, 1, 1, 'grenade');
    kill(m, 4, 4, 'rocket');
    kill(m, 4, 4, 'rocket');
    expect(m.teamScores(ctx())).toEqual({ red: 0, blue: -2 });
    expect(m.getStats(ctx()).find((s) => s.id === 1)).toMatchObject({ kills: 1, deaths: 1 });
    expect(m.getStats(ctx()).find((s) => s.id === 4)).toMatchObject({ kills: 0, deaths: 2 });
  });

  it('never rewards a teamkill', () => {
    const m = mode();
    kill(m, 1, 3);
    expect(m.teamScores(ctx())).toEqual({ red: 0, blue: 0 });
  });

  it('banks points at kill time: switching team later does not move them', () => {
    const m = mode();
    kill(m, 1, 2);
    teams.set(1, 'blue');
    try {
      kill(m, 1, 3);
      expect(m.teamScores(ctx())).toEqual({ red: 1, blue: 1 });
      expect(m.getStats(ctx()).find((s) => s.id === 1)?.team).toBe('blue');
    } finally {
      teams.set(1, 'red');
    }
  });

  it('resets team scores at match start', () => {
    const m = mode();
    kill(m, 1, 2);
    m.onMatchStart(ctx());
    expect(m.teamScores(ctx())).toEqual({ red: 0, blue: 0 });
  });
});

describe('TdmMode end conditions', () => {
  it('first team to the score limit wins; winners are its connected members', () => {
    const m = mode();
    kill(m, 1, 2);
    kill(m, 3, 2);
    expect(m.checkEnd(ctx())).toBeNull();
    m.onPlayerLeave(ctx(), 3);
    kill(m, 1, 4);
    expect(m.checkEnd(ctx())).toEqual({
      reason: 'score',
      winnerIds: [1],
      teams: { red: 3, blue: 0 },
      winnerTeam: 'red',
    });
  });

  it('on time the higher team score wins; an equal score is a draw', () => {
    const m = mode();
    kill(m, 2, 1);
    const end = m.checkEnd(ctx({ tick: 1000 }));
    expect(end).toMatchObject({ reason: 'time', winnerTeam: 'blue', teams: { red: 0, blue: 1 } });
    expect(end!.winnerIds.sort()).toEqual([2, 4]);
    kill(m, 1, 2);
    expect(m.checkEnd(ctx({ tick: 1000 }))).toMatchObject({
      reason: 'time',
      winnerTeam: null,
      winnerIds: [],
    });
  });

  it('ends early below the minimum player count, leader (or draw) decided by score', () => {
    const m = mode(2);
    kill(m, 1, 2);
    m.onPlayerLeave(ctx(), 2);
    expect(m.checkEnd(ctx())).toMatchObject({ reason: 'players', winnerTeam: 'red' });
  });

  it('a left player keeps their team in the results', () => {
    const m = mode();
    m.onPlayerLeave(ctx(), 4);
    const st = m.getStats(ctx({ teamOf: (id) => (id === 4 ? undefined : teams.get(id)) }));
    expect(st.find((s) => s.id === 4)).toMatchObject({ left: true, team: 'blue' });
  });

  it('leadingTeam', () => {
    expect(leadingTeam({ red: 2, blue: 1 })).toBe('red');
    expect(leadingTeam({ red: 2, blue: 5 })).toBe('blue');
    expect(leadingTeam({ red: -1, blue: -1 })).toBeNull();
  });
});

describe('TdmMode spawns', () => {
  const sp = (x: number, z: number): MapSpawn => ({ pos: [x, 0, z], yaw: 0, lane: 'medium' });
  const at = (id: number, x: number, z: number): PlayerState =>
    spawnPlayer(createPlayerState(id, 'ar'), { x, y: 0, z }, 0, 0);

  it('spawns near a living teammate when the enemy is far away', () => {
    // Enemy (2) at x=0; teammate (3) at x=100. Spawns at 40, 70, 100, 130 are all > 30 m safe.
    const map = { ...maps['test-box'], spawns: [sp(40, 0), sp(70, 0), sp(100, 0), sp(130, 0)] };
    const entities = new Map([
      [2, at(2, 0, 0)],
      [3, at(3, 100, 0)],
    ]);
    const m = mode();
    const picks = new Set<number>();
    for (const r of [0, 0.5, 0.99])
      picks.add(m.selectSpawn(ctx({ map, entities, random: () => r }), 1).pos[0]);
    // Best 3 by score: 100 (mate 0 m), then 70 and 130 (mate 30 m); never 40.
    expect([...picks].sort((a, b) => a - b)).toEqual([70, 100, 130]);
  });

  it('teammates are not treated as enemies (no 10 m / line-of-sight rejection)', () => {
    const map = { ...maps['test-box'], spawns: [sp(5, 0), sp(60, 0)] };
    const entities = new Map([
      [3, at(3, 0, 0)], // teammate right next to spawn 5
      [2, at(2, 100, 0)], // enemy far off
    ]);
    const los = (from: [number, number, number]) => from[0] === 60; // the enemy can see spawn 60
    const m = mode();
    for (const r of [0, 0.99])
      expect(
        m.selectSpawn(ctx({ map, entities, hasLineOfSight: los, random: () => r }), 1).pos[0],
      ).toBe(5);
  });

  it('still avoids spawns an enemy can see when a hidden one exists', () => {
    const map = { ...maps['test-box'], spawns: [sp(40, 0), sp(80, 0)] };
    const entities = new Map([
      [2, at(2, 0, 0)],
      [3, at(3, 40, 0)], // teammate at the visible spawn
    ]);
    const los = (from: [number, number, number]) => from[0] === 40;
    const m = mode();
    for (const r of [0, 0.99])
      expect(
        m.selectSpawn(ctx({ map, entities, hasLineOfSight: los, random: () => r }), 1).pos[0],
      ).toBe(80);
  });
});
