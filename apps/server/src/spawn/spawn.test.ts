import { beforeAll, describe, expect, it } from 'vitest';
import {
  BODY,
  DEG2RAD,
  createPlayerState,
  createWorld,
  decodeServerMessage,
  initPhysics,
  maps,
  spawnPlayer,
} from '@game/shared';
import type { MapData, MapSpawn, PlayerState, ServerMessage, Vec3 } from '@game/shared';
import { Room } from '../room/room';
import type { PlayerConn } from '../room/registry';
import { SPAWN_PROTECTION_TICKS, selectSpawn, spawnAt, worldLineOfSight } from './index';

beforeAll(() => initPhysics());

const sp = (x: number, z: number, yaw = 0): MapSpawn => ({ pos: [x, 0, z], yaw, lane: 'medium' });
const mapOf = (spawns: MapSpawn[]): MapData => ({ ...maps['test-box'], spawns });
const enemy = (id: number, x: number, z: number, alive = true): PlayerState => {
  const p = spawnPlayer(createPlayerState(id, 'ar'), { x, y: 0, z }, 0, 0);
  p.alive = alive;
  return p;
};
const noLos = () => false;
const first = () => 0;

describe('selectSpawn', () => {
  it('prefers the spawns farthest from the nearest enemy, randomly among the best 3', () => {
    const map = mapOf([sp(0, 0), sp(20, 0), sp(40, 0), sp(60, 0), sp(80, 0)]);
    const ents = new Map([[2, enemy(2, 0, 0)]]);
    const picks = new Set<number>();
    for (const r of [0, 0.34, 0.67, 0.99])
      picks.add(selectSpawn(map, 1, ents, noLos, () => r).pos[0]);
    expect([...picks].sort((a, b) => a - b)).toEqual([40, 60, 80]);
  });

  it('rejects spawns an enemy can see', () => {
    const map = mapOf([sp(0, 0), sp(50, 0), sp(30, 0)]);
    const ents = new Map([[2, enemy(2, 0, 0)]]);
    const los = (from: Vec3) => from[0] === 50;
    const picks = new Set<number>();
    for (const r of [0, 0.5, 0.99]) picks.add(selectSpawn(map, 1, ents, los, () => r).pos[0]);
    expect(picks.has(50)).toBe(false);
  });

  it('never spawns within 10 m of an enemy if another spawn exists, even if seen', () => {
    const map = mapOf([sp(5, 0), sp(30, 0)]);
    const ents = new Map([[2, enemy(2, 0, 0)]]);
    const los = (from: Vec3) => from[0] === 30;
    for (const r of [0, 0.99]) expect(selectSpawn(map, 1, ents, los, () => r).pos[0]).toBe(30);
  });

  it('ignores itself and dead players; with no enemies any spawn is fine', () => {
    const map = mapOf([sp(0, 0), sp(50, 0)]);
    const ents = new Map([
      [1, enemy(1, 50, 0)],
      [2, enemy(2, 0, 0, false)],
    ]);
    expect(selectSpawn(map, 1, ents, noLos, first).pos[0]).toBe(0);
    expect(selectSpawn(map, 1, ents, noLos, () => 0.99).pos[0]).toBe(50);
  });

  it('uses real line of sight on test-box', async () => {
    const world = await createWorld(maps['test-box']);
    const los = worldLineOfSight(world);
    // Cover wall at x [-12,-11] z [-8,-2], 2.5 m tall, blocks eye-to-eye along z=-5.
    expect(los([-15, 1.65, -5], [-8, 1.65, -5])).toBe(false);
    expect(los([-15, 1.65, 10], [-8, 1.65, 10])).toBe(true);
  });

  it('works on every real map', () => {
    for (const id of ['test-box', 'desert-outpost'] as const) {
      const map = maps[id];
      const s = selectSpawn(
        map,
        1,
        [enemy(2, map.spawns[0]!.pos[0], map.spawns[0]!.pos[2])],
        noLos,
        first,
      );
      expect(map.spawns).toContain(s);
      expect(s).not.toBe(map.spawns[0]);
    }
  });
});

class FakeConn implements PlayerConn {
  sent: ServerMessage[] = [];
  bufferedAmount = 0;
  send(d: string | Uint8Array) {
    this.sent.push(decodeServerMessage(d));
  }
  close() {}
}

describe('spawnAt', () => {
  it('spawns alive with the selected class, 1 s protection, radians, and a spawn event', () => {
    const room = new Room({
      maxPlayers: 6,
      minPlayersToStart: 2,
      settings: { map: 'test-box', scoreLimit: 20, timeLimitSec: 600 },
      snapshotRate: 30,
    });
    const conn = new FakeConn();
    const other = new FakeConn();
    const p = room.addPlayer(conn, 'A')!;
    room.addPlayer(other, 'B');
    p.state.cls = 'sniper';
    spawnAt(room, p, { pos: [3, 0, 4], yaw: 90, lane: 'long' }, 100);
    expect(p.state.alive).toBe(true);
    expect(p.state.pos).toEqual({ x: 3, y: BODY.skinM, z: 4 }); // feet on the controller skin
    expect(p.state.yaw).toBeCloseTo(90 * DEG2RAD);
    expect(p.state.weapon.primary).toBe('sniper');
    expect(p.state.spawnProtectedUntilTick).toBe(100 + SPAWN_PROTECTION_TICKS);
    for (const c of [conn, other]) {
      const ev = c.sent.find((m) => m.t === 'event' && (m as { kind: string }).kind === 'spawn');
      expect(ev).toMatchObject({ playerId: p.id, pos: [3, 0, 4] });
      expect((ev as unknown as { yaw: number }).yaw).toBeCloseTo(Math.PI / 2);
    }
  });
});
