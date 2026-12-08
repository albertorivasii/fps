// Team Deathmatch through the room (s16): mode selection, auto-assignment, switching rules,
// rebalancing at match start, mid-match joins/leaves, scoreboard and MatchEnd messages, and a full
// 2v2 match with fake clients and real combat, played to the results.
import { beforeAll, describe, expect, it } from 'vitest';
import { Button, GRENADE, PHASES, RESPAWN, SETTINGS, initPhysics, secToTicks } from '@game/shared';
import type { TeamId } from '@game/shared';
import { Combat } from '../combat';
import { Room } from '../room/room';
import type { RoomOptions } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { FakeConn } from '../room/testing';
import { canSwitchTeam } from './MatchController';
import { FfaMode } from './FfaMode';
import { TdmMode } from './TdmMode';

beforeAll(() => initPhysics());

const COUNTDOWN = secToTicks(PHASES.countdownSec);

function setup(n: number, over: Partial<RoomOptions> = {}, mode: 'ffa' | 'tdm' = 'tdm') {
  const room = new Room({
    maxPlayers: 8,
    minPlayersToStart: 2,
    settings: { mode, map: 'test-box', scoreLimit: mode === 'tdm' ? 40 : 20, timeLimitSec: 180 },
    snapshotRate: 30,
    random: () => 0,
    ...over,
  });
  const conns: FakeConn[] = [];
  const players: RoomPlayer[] = [];
  const add = (name = `P${players.length + 1}`) => {
    const c = new FakeConn();
    conns.push(c);
    const p = room.addPlayer(c, name)!;
    players.push(p);
    return p;
  };
  for (let i = 0; i < n; i++) add();
  let t = 0;
  const run = (ticks: number) => {
    for (let i = 0; i < ticks; i++) room.runTick(t++);
  };
  const start = () => {
    run(1);
    room.onJson(players[0]!.id, { t: 'startMatch' });
    run(COUNTDOWN + 1);
  };
  const teamsOf = () => players.map((p) => p.team);
  return { room, conns, players, add, run, start, teamsOf, match: room.match };
}

describe('mode selection', () => {
  it('the host picks TDM; everyone sees the mode and the teams', () => {
    const { room, players, conns } = setup(2, {}, 'ffa');
    expect(
      conns[1]!
        .of('lobbyState')
        .at(-1)!
        .players.every((p) => p.team === undefined),
    ).toBe(true);
    room.onJson(players[0]!.id, {
      t: 'updateSettings',
      mode: 'tdm',
      map: 'test-box',
      scoreLimit: SETTINGS.teamScoreLimit.default,
      timeLimitSec: 600,
    });
    const lobby = conns[1]!.of('lobbyState').at(-1)!;
    expect(lobby.settings).toMatchObject({ mode: 'tdm', scoreLimit: 40 });
    expect(lobby.players.map((p) => p.team)).toEqual(['red', 'blue']);
    expect(room.match.mode).toBeInstanceOf(TdmMode);
  });

  it('refuses a TDM-only score limit for FFA and vice versa', () => {
    const { room, players } = setup(2, {}, 'ffa');
    const req = (mode: 'ffa' | 'tdm', scoreLimit: number) =>
      room.match.updateSettings(players[0]!, {
        mode,
        map: 'test-box',
        scoreLimit,
        timeLimitSec: 600,
      });
    expect(req('ffa', 100)).toBe(false);
    expect(req('tdm', 5)).toBe(false);
    expect(req('tdm', 100)).toBe(true);
    expect(req('ffa', 50)).toBe(true);
    expect(room.match.mode).toBeInstanceOf(FfaMode);
    expect(room.match.mode).not.toBeInstanceOf(TdmMode);
  });

  it('each match uses the mode in the settings', () => {
    const { room, players, start, run } = setup(2, {}, 'ffa');
    start();
    expect(room.match.mode.id).toBe('ffa');
    room.removePlayer(players[1]!.id);
    run(secToTicks(PHASES.resultsSec) + 5);
    expect(room.phase).toBe('lobby');
  });
});

describe('team assignment', () => {
  it('joiners go to the smaller team, ties to Red', () => {
    const { teamsOf, players, room, add } = setup(3);
    expect(teamsOf()).toEqual(['red', 'blue', 'red']);
    room.removePlayer(players[0]!.id); // red 1, blue 1
    const p = add();
    expect(p.team).toBe('red');
    const q = add();
    expect(q.team).toBe('blue');
  });

  it('canSwitchTeam keeps the teams within one', () => {
    expect(canSwitchTeam({ red: 2, blue: 1 }, 'red', 'blue')).toBe(true); // 1 v 2
    expect(canSwitchTeam({ red: 1, blue: 1 }, 'red', 'blue')).toBe(false); // 0 v 2
    expect(canSwitchTeam({ red: 2, blue: 2 }, 'red', 'blue')).toBe(false); // 1 v 3
    expect(canSwitchTeam({ red: 3, blue: 3 }, 'blue', 'red')).toBe(false);
    expect(canSwitchTeam({ red: 1, blue: 2 }, 'blue', 'red')).toBe(true);
    expect(canSwitchTeam({ red: 2, blue: 2 }, 'red', 'red')).toBe(true);
  });

  it('a switch is allowed only if it keeps the teams within one; refusals resync the sender', () => {
    const { room, players, conns, teamsOf } = setup(4); // red, blue, red, blue
    conns[0]!.clear();
    room.onJson(players[0]!.id, { t: 'selectTeam', team: 'blue' }); // 1 v 3: refused
    expect(teamsOf()).toEqual(['red', 'blue', 'red', 'blue']);
    expect(conns[0]!.of('lobbyState')).toHaveLength(1);
    // Five players: red 3, blue 2. A red player may move (2 v 3).
    const c5 = new FakeConn();
    const five = room.addPlayer(c5, 'Five')!;
    expect(five.team).toBe('red');
    conns[1]!.clear();
    room.onJson(players[0]!.id, { t: 'selectTeam', team: 'blue' });
    expect(players[0]!.team).toBe('blue');
    expect(
      conns[1]!
        .of('lobbyState')
        .at(-1)!
        .players.find((p) => p.id === players[0]!.id),
    ).toEqual(expect.objectContaining({ team: 'blue' }));
  });

  it('switching is refused in FFA', () => {
    const { room, players, teamsOf } = setup(3, {}, 'ffa');
    room.onJson(players[0]!.id, { t: 'selectTeam', team: 'blue' });
    expect(teamsOf()).toEqual(['red', 'blue', 'red']);
  });

  it('mid-match: only while dead; alive switches are refused', () => {
    const { room, players, start, add } = setup(2);
    start();
    add(); // 3rd player: red (2 v 1)
    expect(room.match.selectTeam(players[0]!, 'blue')).toBe(false); // alive
    players[0]!.state.alive = false;
    expect(room.match.selectTeam(players[0]!, 'blue')).toBe(true);
    expect(players[0]!.team).toBe('blue');
  });

  it('at match start, teams more than one apart are rebalanced (most recent joiners move)', () => {
    const { room, players, start, teamsOf } = setup(5, {}, 'ffa');
    // While in FFA the teams drift (switching refused, but leaves still happen).
    players.forEach((p) => (p.team = 'red'));
    room.match.updateSettings(players[0]!, {
      mode: 'tdm',
      map: 'test-box',
      scoreLimit: 40,
      timeLimitSec: 600,
    });
    // Picking TDM rebalances right away: the two newest move.
    expect(teamsOf()).toEqual(['red', 'red', 'red', 'blue', 'blue']);
    players[3]!.team = 'red';
    players[4]!.team = 'red';
    start();
    expect(teamsOf()).toEqual(['red', 'red', 'red', 'blue', 'blue']);
    expect(room.lobbyState().players.map((p) => p.team)).toEqual(teamsOf());
  });

  it('mid-match joiners go to the smaller team; leavers cause no forced swaps', () => {
    const { room, players, start, add, teamsOf } = setup(4);
    start();
    room.removePlayer(players[1]!.id); // a blue leaves: red 2 v blue 1
    room.removePlayer(players[3]!.id); // the other blue: red 2 v blue 0
    expect(players[0]!.team).toBe('red');
    expect(players[2]!.team).toBe('red'); // nobody moved
    const late = add();
    expect(late.team).toBe('blue');
    expect(teamsOf().length).toBe(5);
  });
});

describe('TDM messages', () => {
  it('Scoreboard rows carry teams and the team scores; MatchStart carries the mode', () => {
    const { conns, start } = setup(2);
    start();
    expect(conns[0]!.of('matchStart')[0]!.settings.mode).toBe('tdm');
    const sb = conns[0]!.of('scoreboard').at(-1)!;
    expect(sb.teams).toEqual({ red: 0, blue: 0 });
    expect(sb.scores.map((s) => s.team).sort()).toEqual(['blue', 'red']);
  });

  it('FFA Scoreboard and MatchEnd have no team fields', () => {
    const { conns, start, room, players, run } = setup(2, {}, 'ffa');
    start();
    const sb = conns[0]!.of('scoreboard').at(-1)!;
    expect(sb.teams).toBeUndefined();
    expect(sb.scores.every((s) => s.team === undefined)).toBe(true);
    room.removePlayer(players[1]!.id);
    run(1);
    const end = conns[0]!.of('matchEnd')[0]!;
    expect(end.teams).toBeUndefined();
    expect(end.winnerTeam).toBeUndefined();
  });
});

describe('a 2v2 TDM match with fake clients (real combat)', () => {
  it('plays to the team score limit with a suicide and shows team results', () => {
    const combat = new Combat({ onKill: (r, k) => r.match.recordKill(k) });
    const { room, conns, players } = setup(4, { hooks: combat.hooks, combat });
    const tick = (n = 1) => {
      for (let i = 0; i < n; i++) room.runTick(room.tick + 1);
    };
    // Score limit 10 (the TDM minimum) so the test is short.
    room.onJson(players[0]!.id, {
      t: 'updateSettings',
      mode: 'tdm',
      map: 'test-box',
      scoreLimit: SETTINGS.teamScoreLimit.min,
      timeLimitSec: 600,
    });
    const [a, b, c, d] = players as [RoomPlayer, RoomPlayer, RoomPlayer, RoomPlayer];
    expect([a.team, b.team, c.team, d.team]).toEqual<TeamId[]>(['red', 'blue', 'red', 'blue']);
    for (const p of players) room.onJson(p.id, { t: 'selectClass', cls: 'sniper' });
    tick(1);
    room.onJson(a.id, { t: 'startMatch' });
    tick(COUNTDOWN + 2);
    expect(room.phase).toBe('playing');

    let seq = 0;
    const place = (p: RoomPlayer, x: number, z: number) => {
      p.state.pos = { x, y: 0, z };
      p.state.vel = { x: 0, y: 0, z: 0 };
      p.state.yaw = 0;
      p.state.spawnProtectedUntilTick = 0;
    };
    const send = (p: RoomPlayer, buttons: number, pitch = Math.atan2(1.3 - 1.65, 10)) =>
      room.onInput(p.id, [
        { seq: ++seq, renderTick: room.tick, buttons, yaw: 0, pitch, moveX: 0, moveZ: 0 },
      ]);
    /** `shooter` snipes `target` from 10 m (one scoped sniper body shot kills). */
    const snipe = (shooter: RoomPlayer, target: RoomPlayer, waitRespawn = true) => {
      for (const p of players) if (p !== shooter && p !== target) place(p, -15 + p.id * 2, -15);
      place(shooter, 3, 10);
      place(target, 3, 0);
      const w = shooter.state.weapon;
      w.primaryAmmo.mag = 5;
      w.reloadEndTick = null;
      w.nextFireTick = 0;
      w.adsT = 1;
      w.recoilPitch = 0;
      w.recoilYaw = 0;
      w.recoilComp = 0;
      w.burstCount = 0;
      send(shooter, Button.Ads);
      tick(2);
      send(shooter, Button.Fire | Button.Ads);
      tick(1);
      send(shooter, Button.Ads);
      tick(1);
      expect(target.state.alive).toBe(false);
      if (waitRespawn) tick(secToTicks(RESPAWN.delaySec) + 2);
    };

    // Blue: B gets 3 kills, D blows himself up with his own grenade (3 - 1 = 2).
    snipe(b, a);
    snipe(b, c);
    snipe(b, a);
    for (const p of players) if (p !== d) place(p, -15 + p.id * 2, -15);
    place(d, 3, 10);
    send(d, Button.ThrowGrenade, -Math.PI / 2 + 0.01);
    tick(1);
    send(d, 0, 0);
    tick(secToTicks(GRENADE.fuseSec + 0.3));
    expect(d.state.alive).toBe(false);
    tick(secToTicks(RESPAWN.delaySec) + 2);
    let sb = conns[0]!.of('scoreboard').at(-1)!;
    expect(sb.teams).toEqual({ red: 0, blue: 2 });
    expect(sb.scores.find((s) => s.id === d.id)).toMatchObject({ kills: 0, deaths: 1 });

    // Red: A gets 6, C gets 3, then C's 4th kill reaches 10.
    for (let i = 0; i < 6; i++) snipe(a, i % 2 ? b : d);
    for (let i = 0; i < 3; i++) snipe(c, b);
    sb = conns[0]!.of('scoreboard').at(-1)!;
    expect(sb.teams).toEqual({ red: 9, blue: 2 });
    expect(room.phase).toBe('playing');
    snipe(c, d, false);
    tick(1);
    expect(room.phase).toBe('results');

    const end = conns[1]!.of('matchEnd')[0]!;
    expect(end.winnerTeam).toBe('red');
    expect(end.teams).toEqual({ red: 10, blue: 2 });
    expect([...end.winnerIds].sort()).toEqual([a.id, c.id].sort());
    const byId = new Map(end.stats.map((s) => [s.id, s]));
    expect(byId.get(a.id)).toMatchObject({ team: 'red', kills: 6, deaths: 2 });
    expect(byId.get(c.id)).toMatchObject({ team: 'red', kills: 4, deaths: 1 });
    expect(byId.get(b.id)).toMatchObject({ team: 'blue', kills: 3, deaths: 6 });
    expect(byId.get(d.id)).toMatchObject({ team: 'blue', kills: 0, deaths: 5 });

    // Results, then back to a lobby that still shows the teams.
    tick(secToTicks(PHASES.resultsSec) + 2);
    expect(room.phase).toBe('lobby');
    expect(
      conns[2]!
        .of('lobbyState')
        .at(-1)!
        .players.map((p) => p.team),
    ).toEqual(['red', 'blue', 'red', 'blue']);
  });
});
