import { describe, expect, it } from 'vitest';
import { createPlayerState, maps, spawnPlayer } from '@game/shared';
import type { PlayerState } from '@game/shared';
import { FfaMode } from './FfaMode';
import type { GameModeContext } from './GameMode';

const ctx = (over: Partial<GameModeContext> = {}): GameModeContext => ({
  tick: 100,
  map: maps['test-box'],
  settings: { map: 'test-box', scoreLimit: 3, timeLimitSec: 600 },
  entities: new Map(),
  endsAtTick: 1000,
  minActivePlayers: 2,
  combatStats: () => undefined,
  random: () => 0,
  hasLineOfSight: () => false,
  ...over,
});

function mode(names: string[]) {
  const m = new FfaMode();
  m.onMatchStart(ctx());
  names.forEach((n, i) => m.onPlayerJoin(ctx(), i + 1, n));
  return m;
}

const kill = (m: FfaMode, killerId: number, victimId: number, weapon: 'ar' | 'melee' = 'ar') =>
  m.onKill(ctx(), { killerId, victimId, weapon, headshot: false, tick: 1 });

describe('FfaMode scoring', () => {
  it('counts kills (melee too) and deaths', () => {
    const m = mode(['A', 'B']);
    kill(m, 1, 2);
    kill(m, 1, 2, 'melee');
    kill(m, 2, 1);
    const [a, b] = m.getStats(ctx());
    expect(a).toMatchObject({ id: 1, kills: 2, deaths: 1, kd: 2 });
    expect(b).toMatchObject({ id: 2, kills: 1, deaths: 2, kd: 0.5 });
  });

  it('never rewards a self-kill', () => {
    const m = mode(['A', 'B']);
    kill(m, 1, 1);
    expect(m.getStats(ctx())[0]).toMatchObject({ kills: 0 });
    expect(m.getStats(ctx()).find((s) => s.id === 1)?.deaths).toBe(1);
  });

  it('takes damage/shots/headshots from combat counters; accuracy and K/D are derived', () => {
    const m = mode(['A', 'B']);
    m.onDamage(ctx(), 1, 2, 999); // ignored: combat owns damage
    for (let i = 0; i < 3; i++) kill(m, 2, 1);
    kill(m, 1, 2);
    const combat = ctx({
      combatStats: (id) =>
        id === 1 ? { damageDealt: 99.6, headshots: 1, shotsFired: 3, shotsHit: 2 } : undefined,
    });
    const a = m.getStats(combat).find((s) => s.id === 1)!;
    expect(a).toMatchObject({
      damageDealt: 100,
      shotsFired: 3,
      shotsHit: 2,
      headshots: 1,
      accuracy: 0.667,
      kd: 0.33,
    });
    expect(m.getStats(combat).find((s) => s.id === 2)).toMatchObject({
      damageDealt: 0,
      accuracy: 0,
    });
  });

  it('keeps stats of players who left, marked left', () => {
    const m = mode(['A', 'B', 'C']);
    kill(m, 3, 1);
    m.onPlayerLeave(ctx(), 3);
    expect(m.getStats(ctx()).find((s) => s.id === 3)).toMatchObject({ kills: 1, left: true });
  });

  it('resets on match start', () => {
    const m = mode(['A', 'B']);
    kill(m, 1, 2);
    m.onMatchStart(ctx());
    expect(m.getStats(ctx())).toEqual([]);
  });

  it('sorts by kills, then fewer deaths', () => {
    const m = mode(['A', 'B', 'C']);
    kill(m, 2, 1);
    kill(m, 3, 1);
    kill(m, 1, 3);
    expect(m.getStats(ctx()).map((s) => s.nickname)).toEqual(['B', 'C', 'A']); // 1 kill each; 0, 1, 2 deaths
  });
});

describe('FfaMode end conditions', () => {
  it('ends on the score limit with that player winning', () => {
    const m = mode(['A', 'B']);
    for (let i = 0; i < 2; i++) kill(m, 1, 2);
    expect(m.checkEnd(ctx())).toBeNull();
    kill(m, 1, 2);
    expect(m.checkEnd(ctx())).toEqual({ reason: 'score', winnerIds: [1] });
  });

  it('on time: most kills wins, tie broken by fewer deaths, else shared', () => {
    const m = mode(['A', 'B', 'C']);
    kill(m, 1, 3);
    kill(m, 2, 3);
    const late = ctx({ tick: 1000 });
    expect(m.checkEnd(ctx({ tick: 999 }))).toBeNull();
    expect(m.checkEnd(late)).toEqual({ reason: 'time', winnerIds: [1, 2] });
    kill(m, 3, 2); // B now has a death
    expect(m.checkEnd(late)).toEqual({ reason: 'time', winnerIds: [1] });
  });

  it('ends early when fewer than 2 players remain; the remaining leader wins', () => {
    const m = mode(['A', 'B']);
    kill(m, 2, 1);
    m.onPlayerLeave(ctx(), 2);
    expect(m.checkEnd(ctx())).toEqual({ reason: 'players', winnerIds: [1] });
  });

  it('solo testing (minActivePlayers 1) does not end early with one player', () => {
    const m = mode(['A']);
    expect(m.checkEnd(ctx({ minActivePlayers: 1 }))).toBeNull();
  });
});

describe('FfaMode.selectSpawn', () => {
  const alive = (id: number, x: number, z: number): PlayerState => {
    const s = createPlayerState(id, 'ar');
    spawnPlayer(s, { x, y: 0, z }, 0, 0);
    return s;
  };

  it('returns a map spawn', () => {
    const m = new FfaMode();
    expect(maps['test-box'].spawns).toContain(m.selectSpawn(ctx(), 1));
  });

  it('prefers spawns far from living enemies', () => {
    const m = new FfaMode();
    const map = maps['desert-outpost'];
    const enemy = alive(2, map.spawns[0]!.pos[0], map.spawns[0]!.pos[2]);
    const c = ctx({ map, entities: new Map([[2, enemy]]) });
    for (const r of [0, 0.5, 0.99]) {
      const s = m.selectSpawn({ ...c, random: () => r }, 1);
      const d = Math.hypot(s.pos[0] - enemy.pos.x, s.pos[2] - enemy.pos.z);
      expect(d).toBeGreaterThan(10);
    }
  });
});
