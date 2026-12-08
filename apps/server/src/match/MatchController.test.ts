import { beforeAll, describe, expect, it } from 'vitest';
import { PLAYER_COLORS, RESPAWN, SETTINGS, initPhysics, secToTicks } from '@game/shared';
import { CLOSE_KICKED, Room } from '../room/room';
import type { RoomOptions } from '../room/room';
import { FakeConn } from '../room/testing';
import type { MatchCombatPort } from './MatchController';

beforeAll(() => initPhysics());

/** Stand-in for track D's Combat. */
function fakeCombat() {
  const calls: string[] = [];
  const port: MatchCombatPort = {
    stats: (id) =>
      id === 1 ? { damageDealt: 200, headshots: 1, shotsFired: 2, shotsHit: 1 } : undefined,
    resetStats: () => calls.push('resetStats'),
    forget: (id) => calls.push(`forget:${id}`),
    clearDrops: () => calls.push('clearDrops'),
  };
  return { port, calls };
}

const COUNTDOWN = secToTicks(3);
const RESULTS = secToTicks(20);
const RESPAWN_TICKS = secToTicks(RESPAWN.delaySec);

function setup(n: number, over: Partial<RoomOptions> = {}) {
  const room = new Room({
    maxPlayers: 6,
    minPlayersToStart: 2,
    settings: { map: 'desert-outpost', scoreLimit: 5, timeLimitSec: 180 },
    snapshotRate: 30,
    random: () => 0,
    ...over,
  });
  const conns: FakeConn[] = [];
  const players = Array.from({ length: n }, (_, i) => {
    const c = new FakeConn();
    conns.push(c);
    return room.addPlayer(c, `P${i + 1}`)!;
  });
  let t = 0;
  const run = (ticks: number) => {
    for (let i = 0; i < ticks; i++) room.runTick(t++);
  };
  const now = () => t;
  return { room, conns, players, run, now, match: room.match };
}

/** Lobby -> playing. */
function started(n: number, over: Partial<RoomOptions> = {}) {
  const s = setup(n, over);
  s.run(1);
  s.room.onJson(s.players[0]!.id, { t: 'startMatch' });
  s.run(COUNTDOWN + 1);
  expect(s.room.phase).toBe('playing');
  return s;
}

describe('Start Match gate', () => {
  it('only the host can start, only with MIN_PLAYERS_TO_START players', () => {
    const { room, players, conns } = setup(1);
    room.onJson(players[0]!.id, { t: 'startMatch' });
    expect(room.phase).toBe('lobby');
    const c = new FakeConn();
    const p2 = room.addPlayer(c, 'Two')!;
    room.onJson(p2.id, { t: 'startMatch' });
    expect(room.phase).toBe('lobby');
    room.onJson(players[0]!.id, { t: 'startMatch' });
    expect(room.phase).toBe('countdown');
    expect(conns[0]!.of('lobbyState').at(-1)?.phase).toBe('countdown');
  });

  it('MIN_PLAYERS_TO_START=1 allows a solo match that does not end early', () => {
    const { room, run } = started(1, { minPlayersToStart: 1 });
    run(600);
    expect(room.phase).toBe('playing');
  });
});

describe('DEV_AUTOSTART', () => {
  it('starts solo play 3 s after joining, and again after results', () => {
    const { room, players, match, run } = setup(1, { minPlayersToStart: 1, autoStart: true });
    run(1);
    expect(room.phase).toBe('countdown');
    run(COUNTDOWN);
    expect(players[0]!.state.alive).toBe(true);
    room.removePlayer(players[0]!.id);
    run(1);
    expect(match.lastResult?.reason).toBe('players');
    const c = new FakeConn();
    const p = room.addPlayer(c, 'Again')!;
    run(RESULTS + COUNTDOWN + 2);
    expect(room.phase).toBe('playing');
    expect(p.state.alive).toBe(true);
  });

  it('is off by default', () => {
    const { room, run } = setup(2);
    run(COUNTDOWN * 2);
    expect(room.phase).toBe('lobby');
  });
});

describe('countdown -> playing', () => {
  it('announces the match, freezes everyone for 3 s, then spawns everyone at once', () => {
    const { room, players, conns, run } = setup(3);
    run(10);
    room.onJson(players[0]!.id, { t: 'startMatch' });
    const ms = conns[2]!.of('matchStart')[0]!;
    expect(ms).toMatchObject({
      map: 'desert-outpost',
      settings: { scoreLimit: 5, timeLimitSec: 180 },
    });
    expect(ms.startTick).toBe(9 + COUNTDOWN);
    expect(ms.endsAtTick).toBe(ms.startTick + 180 * 60);
    expect(room.map.id).toBe('desert-outpost');

    run(COUNTDOWN - 1);
    expect(room.phase).toBe('countdown');
    expect(players.every((p) => !p.state.alive)).toBe(true);
    run(1);
    expect(room.phase).toBe('playing');
    expect(players.every((p) => p.state.alive)).toBe(true);

    const spawns = conns[0]!.events('spawn');
    expect(spawns.map((e) => e.playerId).sort()).toEqual(players.map((p) => p.id).sort());
    // Different spawn points, yaw converted from degrees to radians.
    expect(new Set(spawns.map((e) => e.pos.join())).size).toBe(3);
    const mapSpawn = room.map.spawns.find((s) => s.pos.join() === spawns[0]!.pos.join())!;
    expect(spawns[0]!.yaw).toBeCloseTo((mapSpawn.yaw * Math.PI) / 180);
    expect(players[0]!.state.spawnProtectedUntilTick).toBeGreaterThan(room.tick);
  });

  it('cancels the countdown when players drop below the minimum', () => {
    const { room, players, run } = setup(2);
    room.onJson(players[0]!.id, { t: 'startMatch' });
    room.removePlayer(players[1]!.id);
    expect(room.phase).toBe('lobby');
    run(COUNTDOWN + 5);
    expect(room.phase).toBe('lobby');
  });
});

describe('settings', () => {
  it('host can change valid settings in the lobby; everyone is told', () => {
    const { room, players, conns } = setup(2);
    room.onJson(players[0]!.id, {
      t: 'updateSettings',
      map: 'test-box',
      scoreLimit: 30,
      timeLimitSec: 900,
    });
    expect(room.settings).toEqual({
      mode: 'ffa',
      map: 'test-box',
      scoreLimit: 30,
      timeLimitSec: 900,
    });
    expect(conns[1]!.of('lobbyState').at(-1)?.settings.scoreLimit).toBe(30);
  });

  it('rejects non-host, invalid values, and changes outside the lobby (re-syncing the sender)', () => {
    const { room, players, conns, run } = setup(2);
    const before = { ...room.settings };
    room.onJson(players[1]!.id, {
      t: 'updateSettings',
      map: 'test-box',
      scoreLimit: 30,
      timeLimitSec: 900,
    });
    room.onJson(players[0]!.id, {
      t: 'updateSettings',
      map: 'test-box',
      scoreLimit: 7,
      timeLimitSec: 900,
    });
    room.onJson(players[0]!.id, {
      t: 'updateSettings',
      map: 'no-such-map',
      scoreLimit: 30,
      timeLimitSec: 900,
    });
    expect(room.settings).toEqual(before);
    conns[0]!.clear();
    room.onJson(players[0]!.id, { t: 'startMatch' });
    run(1);
    conns[0]!.clear();
    room.onJson(players[0]!.id, {
      t: 'updateSettings',
      ...before,
      scoreLimit: SETTINGS.scoreLimit.max,
    });
    expect(room.settings.scoreLimit).toBe(before.scoreLimit);
    expect(conns[0]!.of('lobbyState')).toHaveLength(1);
  });

  it('a new match uses the map from settings', () => {
    const { room, players, run } = setup(2);
    room.onJson(players[0]!.id, {
      t: 'updateSettings',
      map: 'test-box',
      scoreLimit: 5,
      timeLimitSec: 180,
    });
    room.onJson(players[0]!.id, { t: 'startMatch' });
    run(COUNTDOWN + 1);
    expect(room.map.id).toBe('test-box');
    expect(players[0]!.state.alive).toBe(true);
  });
});

describe('class selection', () => {
  it('works in the lobby, not while alive, and again on the death screen for the next spawn', () => {
    const { room, players, match, run, conns } = started(2);
    const [p1, p2] = players;
    room.onJson(p1!.id, { t: 'selectClass', cls: 'sniper' });
    expect(p1!.state.cls).toBe('ar');
    match.recordKill({ killerId: p2!.id, victimId: p1!.id, weapon: 'ar', headshot: false });
    room.onJson(p1!.id, { t: 'selectClass', cls: 'sniper' });
    expect(
      conns[1]!
        .of('lobbyState')
        .at(-1)
        ?.players.find((p) => p.id === p1!.id)?.cls,
    ).toBe('sniper');
    run(RESPAWN_TICKS);
    expect(p1!.state.alive).toBe(true);
    expect(p1!.state.weapon.primary).toBe('sniper');
  });
});

describe('player colors (v7)', () => {
  const colorsOf = (c: FakeConn) =>
    Object.fromEntries(
      c
        .of('lobbyState')
        .at(-1)!
        .players.map((p) => [p.id, p.color]),
    );

  it('a joiner gets the first free color; leaving frees it for the next joiner', () => {
    const { room, players, conns } = setup(3);
    expect(players.map((p) => p.color)).toEqual([0, 1, 2]);
    expect(conns[0]!.of('welcome')[0]!.lobby.players[0]!.color).toBe(0);
    expect(colorsOf(conns[0]!)).toEqual({
      [players[0]!.id]: 0,
      [players[1]!.id]: 1,
      [players[2]!.id]: 2,
    });
    room.removePlayer(players[1]!.id);
    const p4 = room.addPlayer(new FakeConn(), 'P4')!;
    expect(p4.color).toBe(1);
    const p5 = room.addPlayer(new FakeConn(), 'P5')!;
    expect(p5.color).toBe(3);
  });

  it('a free color is granted and broadcast; the old one is freed', () => {
    const { room, players, conns } = setup(2);
    const [p1, p2] = players;
    room.onJson(p1!.id, { t: 'selectColor', color: 5 });
    expect(p1!.color).toBe(5);
    expect(colorsOf(conns[1]!)[p1!.id]).toBe(5);
    room.onJson(p2!.id, { t: 'selectColor', color: 0 });
    expect(p2!.color).toBe(0);
  });

  it('a color someone holds is refused and the sender gets the unchanged lobby back', () => {
    const { room, players, conns } = setup(2);
    const [p1, p2] = players;
    const before = conns[1]!.of('lobbyState').length;
    const p1Before = conns[0]!.of('lobbyState').length;
    room.onJson(p2!.id, { t: 'selectColor', color: p1!.color });
    expect(p2!.color).toBe(1);
    expect(conns[1]!.of('lobbyState')).toHaveLength(before + 1);
    expect(colorsOf(conns[1]!)[p2!.id]).toBe(1);
    // Nobody else hears about a refused request.
    expect(conns[0]!.of('lobbyState')).toHaveLength(p1Before);
  });

  it('two players racing for the same color: the first wins, colors stay unique', () => {
    const { room, players } = setup(6);
    // Every player asks for color 7 in the same tick, then the losers all ask for 6.
    for (const p of players) room.onJson(p.id, { t: 'selectColor', color: 7 });
    expect(players.map((p) => p.color)).toEqual([7, 1, 2, 3, 4, 5]);
    for (const p of players.slice(1)) room.onJson(p.id, { t: 'selectColor', color: 6 });
    expect(players.map((p) => p.color)).toEqual([7, 6, 2, 3, 4, 5]);
    const colors = players.map((p) => p.color);
    expect(new Set(colors).size).toBe(players.length);
    // A full swap cycle through every palette slot never duplicates.
    for (let c = 0; c < PLAYER_COLORS.length; c++)
      for (const p of players) {
        room.onJson(p.id, { t: 'selectColor', color: (c + p.id) % PLAYER_COLORS.length });
        expect(new Set(players.map((q) => q.color)).size).toBe(players.length);
      }
  });

  it('an index outside the palette is refused', () => {
    const { room, players } = setup(1);
    room.onJson(players[0]!.id, { t: 'selectColor', color: PLAYER_COLORS.length });
    room.onJson(players[0]!.id, { t: 'selectColor', color: 255 });
    expect(players[0]!.color).toBe(0);
  });

  it('mid-match: only while dead (death screen), like a class change', () => {
    const { room, players, match } = started(2);
    const [p1, p2] = players;
    room.onJson(p1!.id, { t: 'selectColor', color: 4 });
    expect(p1!.color).toBe(0);
    match.recordKill({ killerId: p2!.id, victimId: p1!.id, weapon: 'ar', headshot: false });
    room.onJson(p1!.id, { t: 'selectColor', color: 4 });
    expect(p1!.color).toBe(4);
  });
});

describe('kills, respawn, and the score limit', () => {
  it('a kill marks the victim dead and respawns them after 2 s (combat broadcasts the kill)', () => {
    const { players, match, run, conns } = started(2);
    const [a, b] = players;
    conns[0]!.clear();
    match.recordKill({ killerId: a!.id, victimId: b!.id, weapon: 'smg', headshot: true });
    expect(b!.state.alive).toBe(false);
    expect(conns[0]!.events('kill')).toEqual([]);
    run(RESPAWN_TICKS - 1);
    expect(b!.state.alive).toBe(false);
    run(1);
    expect(b!.state.alive).toBe(true);
    expect(conns[0]!.events('spawn').map((e) => e.playerId)).toEqual([b!.id]);
  });

  it('reaching the score limit ends the match immediately, then results 20 s, then lobby', () => {
    const combat = fakeCombat();
    const { room, players, match, run, conns } = started(3, { combat: combat.port });
    const [a, b, c] = players;
    expect(combat.calls).toEqual(['resetStats', 'clearDrops']);
    for (let i = 0; i < 4; i++)
      match.recordKill({ killerId: a!.id, victimId: b!.id, weapon: 'ar', headshot: false });
    run(1);
    expect(room.phase).toBe('playing');
    match.recordKill({ killerId: a!.id, victimId: c!.id, weapon: 'melee', headshot: false });
    run(1);
    expect(room.phase).toBe('results');
    expect(players.every((p) => !p.state.alive)).toBe(true);

    const end = conns[1]!.of('matchEnd')[0]!;
    expect(end.winnerIds).toEqual([a!.id]);
    expect(end.stats[0]).toMatchObject({
      id: a!.id,
      nickname: 'P1',
      kills: 5,
      deaths: 0,
      kd: 5,
      damageDealt: 200,
      headshots: 1,
      shotsFired: 2,
      shotsHit: 1,
      accuracy: 0.5,
      left: false,
    });
    expect(end.stats.find((s) => s.id === b!.id)).toMatchObject({ deaths: 4, kd: 0 });
    expect(match.lastResult?.reason).toBe('score');
    expect(combat.calls).toEqual(['resetStats', 'clearDrops', 'clearDrops']);

    // No respawns or scoring during results.
    match.recordKill({ killerId: b!.id, victimId: a!.id, weapon: 'ar', headshot: false });
    run(RESULTS - 1);
    expect(room.phase).toBe('results');
    expect(players.some((p) => p.state.alive)).toBe(false);
    run(1);
    expect(room.phase).toBe('lobby');
    expect(conns[0]!.of('lobbyState').at(-1)?.phase).toBe('lobby');
  });

  it('time limit: most kills, then fewer deaths', () => {
    const { room, players, match, run, conns } = started(3);
    const [a, b, c] = players;
    match.recordKill({ killerId: a!.id, victimId: c!.id, weapon: 'ar', headshot: false });
    match.recordKill({ killerId: b!.id, victimId: c!.id, weapon: 'ar', headshot: false });
    match.recordKill({ killerId: c!.id, victimId: b!.id, weapon: 'ar', headshot: false });
    run(match.endsAtTick - room.tick - 1);
    expect(room.phase).toBe('playing');
    run(1);
    expect(room.phase).toBe('results');
    expect(conns[0]!.of('matchEnd')[0]!.winnerIds).toEqual([a!.id]);
    expect(match.lastResult?.reason).toBe('time');
  });

  it('a new match clears the stats', () => {
    const { room, players, match, run, conns } = started(2);
    const [a, b] = players;
    for (let i = 0; i < 5; i++)
      match.recordKill({ killerId: a!.id, victimId: b!.id, weapon: 'ar', headshot: false });
    run(1 + RESULTS);
    expect(room.phase).toBe('lobby');
    room.onJson(a!.id, { t: 'startMatch' });
    run(COUNTDOWN + 1);
    expect(room.phase).toBe('playing');
    match.recordKill({ killerId: b!.id, victimId: a!.id, weapon: 'ar', headshot: false });
    room.removePlayer(b!.id);
    run(1);
    const end = conns[0]!.of('matchEnd').at(-1)!;
    expect(end.stats.find((s) => s.id === a!.id)).toMatchObject({ kills: 0, deaths: 1 });
  });
});

describe('join in progress and leaving', () => {
  it('a joiner mid-match gets matchStart, a stats row, and spawns within 2 s', () => {
    const { room, match, run } = started(2);
    run(100);
    const c = new FakeConn();
    const late = room.addPlayer(c, 'Late')!;
    expect(c.sent.map((m) => m.t).slice(0, 2)).toEqual(['welcome', 'matchStart']);
    expect(c.of('welcome')[0]!.lobby.phase).toBe('playing');
    expect(late.state.alive).toBe(false);
    room.onJson(late.id, { t: 'selectClass', cls: 'smg' });
    run(secToTicks(RESPAWN.joinInProgressSpawnSec));
    expect(late.state.alive).toBe(true);
    expect(late.state.weapon.primary).toBe('smg');
    expect(match.mode.getStats(match.ctx()).find((s) => s.id === late.id)).toMatchObject({
      kills: 0,
      deaths: 0,
    });
  });

  it('a joiner during the countdown spawns with everyone at the start', () => {
    const { room, players, run } = setup(2);
    room.onJson(players[0]!.id, { t: 'startMatch' });
    run(10);
    const c = new FakeConn();
    const p = room.addPlayer(c, 'Early')!;
    expect(c.of('matchStart')).toHaveLength(1);
    run(COUNTDOWN);
    expect(p.state.alive).toBe(true);
  });

  it('a leaver is kept in the results as left; under 2 players ends the match', () => {
    const combat = fakeCombat();
    const { room, players, match, run, conns } = started(2, { combat: combat.port });
    const [a, b] = players;
    match.recordKill({ killerId: b!.id, victimId: a!.id, weapon: 'ar', headshot: false });
    room.removePlayer(b!.id);
    expect(combat.calls).toContain(`forget:${b!.id}`);
    expect(
      conns[0]!
        .of('lobbyState')
        .at(-1)
        ?.players.map((p) => p.id),
    ).toEqual([a!.id]);
    run(1);
    expect(room.phase).toBe('results');
    expect(match.lastResult).toEqual({ reason: 'players', winnerIds: [a!.id] });
    const end = conns[0]!.of('matchEnd')[0]!;
    expect(end.stats.find((s) => s.id === b!.id)).toMatchObject({ kills: 1, left: true });
  });

  it('3 players, one leaves: the match continues', () => {
    const { room, players, run } = started(3);
    room.removePlayer(players[2]!.id);
    run(10);
    expect(room.phase).toBe('playing');
  });
});

describe('host kick (Q9)', () => {
  it('the host can kick another player, who is told and disconnected', () => {
    const { room, players, conns } = setup(3);
    room.onJson(players[0]!.id, { t: 'kick', playerId: players[2]!.id });
    expect(conns[2]!.of('kicked')).toHaveLength(1);
    expect(conns[2]!.closed?.code).toBe(CLOSE_KICKED);
    expect(room.players.has(players[2]!.id)).toBe(false);
    expect(conns[1]!.events('playerLeft').at(-1)?.playerId).toBe(players[2]!.id);
  });

  it('non-hosts cannot kick, and the host cannot kick themself', () => {
    const { room, players, conns } = setup(2);
    room.onJson(players[1]!.id, { t: 'kick', playerId: players[0]!.id });
    room.onJson(players[0]!.id, { t: 'kick', playerId: players[0]!.id });
    room.onJson(players[0]!.id, { t: 'kick', playerId: 99 });
    expect(room.players.size).toBe(2);
    expect(conns[0]!.closed).toBeNull();
  });
});

describe('Scoreboard (D87)', () => {
  const PERIOD = secToTicks(1);

  it('is broadcast when play starts, then about once a second, only while playing', () => {
    const s = started(2);
    expect(s.conns[1]!.of('scoreboard')).toHaveLength(1);
    s.conns.forEach((c) => c.clear());
    s.run(PERIOD * 3);
    expect(s.conns[0]!.of('scoreboard').length).toBe(3);
  });

  it('is broadcast on every kill with kills, deaths, damage, and ping', () => {
    const { port } = fakeCombat();
    const s = started(2, { combat: port });
    const [a, b] = s.players;
    s.room.setPing(a!.id, 41.6);
    s.conns.forEach((c) => c.clear());
    s.match.recordKill({ killerId: a!.id, victimId: b!.id, weapon: 'ar', headshot: false });
    const [msg] = s.conns[1]!.of('scoreboard');
    expect(msg!.scores).toEqual([
      { id: a!.id, kills: 1, deaths: 0, damage: 200, pingMs: 42 },
      { id: b!.id, kills: 0, deaths: 1, damage: 0, pingMs: null },
    ]);
  });

  it('leaves out players who left, and a mid-match joiner gets it right away', () => {
    const s = started(3);
    s.room.removePlayer(s.players[2]!.id, 1000, 'left');
    const late = new FakeConn();
    const p = s.room.addPlayer(late, 'Late')!;
    const [msg] = late.of('scoreboard');
    expect(msg!.scores.map((r) => r.id).sort()).toEqual(
      [s.players[0]!.id, s.players[1]!.id, p.id].sort(),
    );
  });

  it('is not sent in the lobby or results', () => {
    const s = setup(2);
    s.run(PERIOD * 2);
    expect(s.conns[0]!.of('scoreboard')).toHaveLength(0);
  });
});
