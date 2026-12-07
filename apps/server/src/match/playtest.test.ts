// The docs/playtest.md match flow, in Node (no browser): real Combat wired to the match the way
// createGameServer does it, driven only by player inputs. Lobby -> Start -> kills -> live
// Scoreboard -> join in progress -> score limit -> results -> lobby -> rematch.
import { beforeAll, describe, expect, it } from 'vitest';
import { Button, PHASES, RESPAWN, TOTAL_HP, initPhysics, secToTicks } from '@game/shared';
import { Combat } from '../combat';
import { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { FakeConn } from '../room/testing';

beforeAll(() => initPhysics());

const SCORE_LIMIT = 5;

function setup() {
  const combat = new Combat({ onKill: (r, k) => r.match.recordKill(k) });
  const room = new Room({
    maxPlayers: 6,
    minPlayersToStart: 2,
    settings: { map: 'test-box', scoreLimit: SCORE_LIMIT, timeLimitSec: 180 },
    snapshotRate: 30,
    hooks: combat.hooks,
    combat,
    random: () => 0,
  });
  let t = 0;
  let seq = 0;
  const aim = { yaw: 0, pitch: Math.atan2(1.3 - 1.65, 10), moveX: 0, moveZ: 0 };
  /** Like a real client, the shooter sends an (idle) input every tick, so recoil recovers. */
  let shooterId: number | null = null;
  const run = (n: number) => {
    for (let i = 0; i < n; i++) {
      if (shooterId !== null && room.players.get(shooterId)?.state.alive)
        room.onInput(shooterId, [{ seq: ++seq, renderTick: t, buttons: Button.Ads, ...aim }]);
      room.runTick(t++);
    }
  };
  /** Puts the shooter 10 m from the target in the open (protection off) and fires one scoped shot. */
  const snipe = (shooter: RoomPlayer, target: RoomPlayer) => {
    const place = (p: RoomPlayer, z: number, yaw: number) => {
      p.state.pos = { x: 0, y: 0, z };
      p.state.vel = { x: 0, y: 0, z: 0 };
      p.state.yaw = yaw;
      p.state.spawnProtectedUntilTick = 0;
    };
    place(shooter, 10, 0);
    place(target, 0, Math.PI);
    shooter.state.weapon.adsT = 1;
    shooterId = shooter.id; // idle inputs from run() also release Fire (semi-auto)
    run(2);
    room.onInput(shooter.id, [
      { seq: ++seq, renderTick: t, buttons: Button.Fire | Button.Ads, ...aim },
    ]);
    run(1);
  };
  return { room, run, snipe, now: () => t };
}

describe('playtest flow in Node (docs/playtest.md)', () => {
  it('plays a whole match to the score limit and back to a fresh lobby', () => {
    const { room, run, snipe } = setup();
    const ca = new FakeConn();
    const cb = new FakeConn();
    const a = room.addPlayer(ca, 'Ace')!;
    const b = room.addPlayer(cb, 'Bo')!;
    room.onJson(a.id, { t: 'selectClass', cls: 'sniper' });
    run(1);

    // Only the host can start.
    room.onJson(b.id, { t: 'startMatch' });
    run(1);
    expect(room.phase).toBe('lobby');
    room.onJson(a.id, { t: 'startMatch' });
    run(secToTicks(PHASES.countdownSec) + 2);
    expect(room.phase).toBe('playing');
    expect(
      cb
        .of('scoreboard')
        .at(-1)!
        .scores.every((s) => s.kills === 0),
    ).toBe(true);

    // Kill 1: shooter-only hit confirm, victim-only damage direction, kill for everyone,
    // and a Scoreboard right after it.
    ca.clear();
    cb.clear();
    snipe(a, b);
    expect(b.state.alive).toBe(false);
    expect(ca.events('hitConfirm')).toHaveLength(1);
    expect(cb.events('hitConfirm')).toHaveLength(0);
    expect(ca.events('damaged')).toHaveLength(0);
    const [dmg] = cb.events('damaged');
    // The shooter is at +z from the victim; yaw 0 faces -z, so "toward +z" is yaw ±pi.
    expect(Math.abs(Math.abs(dmg!.fromDir) - Math.PI)).toBeLessThan(0.05);
    expect(ca.events('kill')).toHaveLength(1);
    expect(cb.events('kill')).toHaveLength(1);
    const killIdx = cb.sent.findIndex((m) => m.t === 'event' && m.kind === 'kill');
    const sbIdx = cb.sent.findIndex((m) => m.t === 'scoreboard');
    expect(sbIdx).toBeGreaterThan(killIdx);
    const after1 = cb.of('scoreboard').at(-1)!.scores;
    expect(after1.find((s) => s.id === a.id)).toMatchObject({
      kills: 1,
      deaths: 0,
      damage: TOTAL_HP,
    });
    expect(after1.find((s) => s.id === b.id)).toMatchObject({ kills: 0, deaths: 1 });

    // Respawn after the delay, then a second kill.
    run(secToTicks(RESPAWN.delaySec) + 1);
    expect(b.state.alive).toBe(true);
    snipe(a, b);
    expect(b.state.alive).toBe(false);
    run(secToTicks(RESPAWN.delaySec) + 1);

    // Join in progress: the newcomer gets MatchStart and the current scores at once.
    const cc = new FakeConn();
    const c = room.addPlayer(cc, 'Cyd')!;
    expect(cc.sent.map((m) => m.t).slice(0, 3)).toEqual(['welcome', 'matchStart', 'scoreboard']);
    const joined = cc.of('scoreboard')[0]!.scores;
    expect(joined.find((s) => s.id === a.id)?.kills).toBe(2);
    expect(joined.find((s) => s.id === c.id)).toMatchObject({ kills: 0, deaths: 0 });
    run(secToTicks(RESPAWN.joinInProgressSpawnSec) + 1);
    expect(c.state.alive).toBe(true);

    // Kills 3..5 reach the limit: MatchEnd with combat stats, then results.
    for (let k = 3; k <= SCORE_LIMIT; k++) {
      snipe(a, b);
      if (k < SCORE_LIMIT) run(secToTicks(RESPAWN.delaySec) + 1);
    }
    run(1);
    expect(room.phase).toBe('results');
    const [end] = cb.of('matchEnd');
    expect(end!.winnerIds).toEqual([a.id]);
    expect(end!.stats[0]).toMatchObject({
      id: a.id,
      kills: SCORE_LIMIT,
      damageDealt: TOTAL_HP * SCORE_LIMIT,
      shotsHit: SCORE_LIMIT,
    });
    expect(end!.stats.find((s) => s.id === b.id)).toMatchObject({ deaths: SCORE_LIMIT });
    // No live scoreboard during results.
    const sbBefore = cb.of('scoreboard').length;
    run(secToTicks(PHASES.resultsSec) + 1);
    expect(cb.of('scoreboard').length).toBe(sbBefore);
    expect(room.phase).toBe('lobby');
    expect(cb.of('lobbyState').at(-1)!.phase).toBe('lobby');

    // Rematch: everyone starts from zero.
    room.onJson(a.id, { t: 'startMatch' });
    run(secToTicks(PHASES.countdownSec) + 2);
    expect(room.phase).toBe('playing');
    const fresh = cc.of('scoreboard').at(-1)!.scores;
    expect(fresh).toHaveLength(3);
    expect(fresh.every((s) => s.kills === 0 && s.deaths === 0 && s.damage === 0)).toBe(true);
  });
});
