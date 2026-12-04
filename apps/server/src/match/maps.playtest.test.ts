// A six-player match on every real map, in Node: real Room + Combat, driven only by inputs.
// Guards that each registered map can host a match end to end: everyone spawns on the map, ten
// seconds of running, jumping and shooting keeps every player inside the bounds, a melee kill
// scores, and the victim respawns on a spawn point.
import { beforeAll, describe, expect, it } from 'vitest';
import { Button, MAP_IDS, PHASES, RESPAWN, getMap, initPhysics, secToTicks } from '@game/shared';
import { Combat } from '../combat';
import { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { FakeConn } from '../room/testing';

beforeAll(() => initPhysics());

const REAL_MAPS = MAP_IDS.filter((id) => id !== 'test-box');
const DEG2RAD = Math.PI / 180;

describe.each(REAL_MAPS)('six-player match on %s', (mapId) => {
  it('spawns, plays, scores a kill and respawns', () => {
    const map = getMap(mapId)!;
    const combat = new Combat({ onKill: (r, k) => r.match.recordKill(k) });
    const room = new Room({
      maxPlayers: 6,
      minPlayersToStart: 2,
      settings: { map: mapId, scoreLimit: 20, timeLimitSec: 600 },
      snapshotRate: 30,
      hooks: combat.hooks,
      combat,
    });
    let t = 0;
    let seq = 0;
    const conns = Array.from({ length: 6 }, () => new FakeConn());
    const players = conns.map((c, i) => room.addPlayer(c, `P${i}`)!);
    const run = (n: number, input?: (p: RoomPlayer, i: number) => number) => {
      for (let k = 0; k < n; k++) {
        players.forEach((p, i) => {
          if (!input || !p.state.alive) return;
          room.onInput(p.id, [
            {
              seq: ++seq,
              renderTick: t,
              buttons: input(p, i),
              yaw: p.state.yaw + 0.02 * (i % 2 ? 1 : -1),
              pitch: 0,
              moveX: 0,
              moveZ: 127,
            },
          ]);
        });
        room.runTick(t++);
      }
    };

    room.onJson(players[0]!.id, { t: 'startMatch' });
    run(secToTicks(PHASES.countdownSec) + 2);
    expect(room.phase).toBe('playing');
    expect(room.map.id).toBe(mapId);

    const onSpawn = (p: RoomPlayer) =>
      map.spawns.some(
        (s) =>
          Math.hypot(s.pos[0] - p.state.pos.x, s.pos[2] - p.state.pos.z) < 0.05 &&
          Math.abs(s.pos[1] - p.state.pos.y) < 0.1,
      );
    for (const p of players) {
      expect(p.state.alive).toBe(true);
      expect(onSpawn(p)).toBe(true);
    }
    // Nobody shares a spawn.
    const keys = new Set(players.map((p) => `${p.state.pos.x},${p.state.pos.z}`));
    expect(keys.size).toBe(players.length);

    // Ten seconds of everyone running in arcs, jumping now and then, and firing.
    run(600, (_p, i) => {
      let b = Button.Sprint;
      if ((t + i * 7) % 90 === 0) b |= Button.Jump;
      if ((t + i * 13) % 20 < 6) b |= Button.Fire;
      return b;
    });
    const { min, max } = map.bounds;
    for (const p of players) {
      const { x, y, z } = p.state.pos;
      expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(min[0]);
      expect(x).toBeLessThanOrEqual(max[0]);
      expect(z).toBeGreaterThanOrEqual(min[2]);
      expect(z).toBeLessThanOrEqual(max[2]);
      // Nobody fell through the floor.
      expect(y).toBeGreaterThanOrEqual(min[1] - 0.5);
    }
    // Everyone moved off their spawn, so the map is walkable from every spawn used.
    const moved = players.filter((p) => p.state.alive && !onSpawn(p)).length;
    expect(moved).toBeGreaterThanOrEqual(4);
    for (const c of conns) expect(c.of('scoreboard').length).toBeGreaterThan(5);

    // A melee kill at a spawn: the victim stands 1.2 m in front of the attacker, in the open
    // direction the spawn faces.
    const alive = players.filter((p) => p.state.alive);
    expect(alive.length).toBeGreaterThanOrEqual(2);
    const [att, vic] = alive as [RoomPlayer, RoomPlayer];
    const sp = map.spawns[0]!;
    const yaw = sp.yaw * DEG2RAD;
    const place = (p: RoomPlayer, d: number) => {
      p.state.pos = {
        x: sp.pos[0] - Math.sin(yaw) * d,
        y: sp.pos[1] + 0.01,
        z: sp.pos[2] - Math.cos(yaw) * d,
      };
      p.state.vel = { x: 0, y: 0, z: 0 };
      p.state.yaw = yaw;
      p.state.spawnProtectedUntilTick = 0;
    };
    place(att, 0);
    place(vic, 1.2);
    const killsBefore = conns[0]!.events('kill').length;
    const deathsBefore = conns[0]!
      .of('scoreboard')
      .at(-1)!
      .scores.find((s) => s.id === vic.id)!.deaths;
    const still = { yaw, pitch: 0, moveX: 0, moveZ: 0 };
    // Two melee swings (100 damage each: shield, then health), with a release between.
    for (let swing = 0; swing < 2 && vic.state.alive; swing++) {
      for (let k = 0; k < 90 && vic.state.alive; k++) {
        place(att, 0);
        if (vic.state.alive) place(vic, 1.2);
        room.onInput(att.id, [
          { seq: ++seq, renderTick: t, buttons: k === 1 ? Button.Melee : 0, ...still },
        ]);
        room.runTick(t++);
      }
    }
    expect(vic.state.alive).toBe(false);
    expect(conns[0]!.events('kill').length).toBe(killsBefore + 1);
    const sb = conns[0]!.of('scoreboard').at(-1)!.scores;
    expect(sb.find((s) => s.id === vic.id)!.deaths).toBe(deathsBefore + 1);

    run(secToTicks(RESPAWN.delaySec) + 2);
    expect(vic.state.alive).toBe(true);
    expect(onSpawn(vic)).toBe(true);
  });
});
