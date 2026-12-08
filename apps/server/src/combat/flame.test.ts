// Flamethrower on the server (s15): the flame cone (range, angle, line of sight), damage per tick with
// falloff, afterburn (timing, refresh-not-stack, credited kills), batched events, the snapshot bits,
// and the map pads granting it (replacing a carried rocket launcher and vice versa). Runs the real Room.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  DEG2RAD,
  FLAME,
  PICKUPS,
  createWorld,
  disposePhysicsWorld,
  eyePos,
  fullSpecialAmmo,
  giveSpecialAmmo,
  heldWeapon,
  hitboxesAt,
  initPhysics,
  maps,
  secToTicks,
  spawnPlayer,
  createPlayerState,
  viewDir,
} from '@game/shared';
import type { ClassId, PlayerState, Snapshot } from '@game/shared';
import { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { FakeConn } from '../room/testing';
import {
  AFTERBURN_INTERVAL_TICKS,
  AFTERBURN_TICKS,
  Combat,
  afterburnDue,
  flameDamageAt,
  flameHits,
  ignite,
} from './index';
import type { KillReport } from './index';

beforeAll(() => initPhysics());

interface Harness {
  room: Room;
  combat: Combat;
  kills: KillReport[];
  tick: number;
  seq: Map<number, number>;
}

function harness(map = 'test-box'): Harness {
  const kills: KillReport[] = [];
  const combat = new Combat({ onKill: (_r, k) => kills.push(k) });
  const room = new Room({
    maxPlayers: 6,
    minPlayersToStart: 2,
    settings: { map, scoreLimit: 20, timeLimitSec: 600 },
    snapshotRate: 30,
    hooks: combat.hooks,
  });
  return { room, combat, kills, tick: 1, seq: new Map() };
}

function addAt(h: Harness, x: number, z: number, yawDeg = 0, cls: ClassId = 'ar') {
  const conn = new FakeConn();
  const p = h.room.addPlayer(conn, `P${h.room.players.size}`)!;
  p.state.cls = cls;
  spawnPlayer(p.state, { x, y: 0, z }, yawDeg * DEG2RAD, 0);
  return { p, conn };
}

function tick(h: Harness, who?: RoomPlayer, buttons = 0) {
  if (who) {
    const seq = (h.seq.get(who.id) ?? 0) + 1;
    h.seq.set(who.id, seq);
    h.room.onInput(who.id, [
      {
        seq,
        renderTick: h.tick,
        buttons,
        yaw: who.state.yaw,
        pitch: who.state.pitch,
        moveX: 0,
        moveZ: 0,
      },
    ]);
  }
  h.room.runTick(h.tick++);
}
const hp = (s: PlayerState) => s.health + s.shield;
const snapshots = (c: FakeConn): Snapshot[] => c.of('snapshot');
const lastSnap = (c: FakeConn): Snapshot => snapshots(c).at(-1)!;
type Ev = { kind: string; [k: string]: unknown };
const events = (c: FakeConn, kind: string): Ev[] =>
  (c.of('event') as unknown as Ev[]).filter((e) => e.kind === kind);

/** Hands `p` a full flamethrower, ready to fire. */
function armFlame(p: RoomPlayer, tickNow: number) {
  giveSpecialAmmo(p.state, fullSpecialAmmo('flamethrower'), tickNow);
  p.state.weapon.swapEndTick = null;
}

describe('flame cone (unit)', () => {
  /** Shooter eye at (3, 1.65, 10) looking along -z. */
  const shooter = spawnPlayer(createPlayerState(1, 'ar'), { x: 3, y: 0, z: 10 }, 0, 0);
  const origin = eyePos(shooter);
  const dir = viewDir(0, 0);
  const target = (x: number, z: number) => ({ id: 2, hb: hitboxesAt({ x, y: 0, z }, 'stand') });

  it('hits a player straight ahead within 8 m, nearest point minus body radius', async () => {
    const w = await createWorld(maps['test-box']);
    const hits = flameHits(w, origin, dir, [target(3, 5)]);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.dist).toBeGreaterThan(4.5);
    expect(hits[0]!.dist).toBeLessThan(5);
    expect(flameHits(w, origin, dir, [target(3, 10 - 8.2)])).toHaveLength(1);
    expect(flameHits(w, origin, dir, [target(3, 10 - 8.6)])).toHaveLength(0);
    disposePhysicsWorld(w);
  });

  it('only inside the 12 degree cone (body width allowed for)', async () => {
    const w = await createWorld(maps['test-box']);
    const at = (deg: number, d = 6) =>
      target(3 - Math.sin(deg * DEG2RAD) * d, 10 - Math.cos(deg * DEG2RAD) * d);
    expect(flameHits(w, origin, dir, [at(10)])).toHaveLength(1);
    expect(flameHits(w, origin, dir, [at(-14)])).toHaveLength(1); // edge of the body inside
    expect(flameHits(w, origin, dir, [at(18)])).toHaveLength(0);
    expect(flameHits(w, origin, dir, [at(90, 2)])).toHaveLength(0);
    disposePhysicsWorld(w);
  });

  it('does not go through walls: a target behind the 2.5 m wall takes nothing', async () => {
    const w = await createWorld(maps['test-box']);
    // test-box wall at x -12..-11, z -8..-2. Shooter at (-8, -5) facing -x (yaw +90).
    const s = spawnPlayer(createPlayerState(1, 'ar'), { x: -8, y: 0, z: -5 }, Math.PI / 2, 0);
    const o = eyePos(s);
    const d = viewDir(Math.PI / 2, 0);
    expect(flameHits(w, o, d, [target(-10.2, -5)])).toHaveLength(1); // in front of the wall
    expect(flameHits(w, o, d, [target(-13.5, -5)])).toHaveLength(0); // behind it, 5.5 m away
    disposePhysicsWorld(w);
  });

  it('damage per tick: 4 at the muzzle, linear to 2 (50%) at 8 m', () => {
    expect(flameDamageAt(0)).toBe(4);
    expect(flameDamageAt(4)).toBe(3);
    expect(flameDamageAt(8)).toBe(2);
    expect(flameDamageAt(20)).toBe(2);
  });
});

describe('afterburn (unit)', () => {
  const victim = () => spawnPlayer(createPlayerState(2, 'ar'), { x: 0, y: 0, z: 0 }, 0, 0);
  const dueTicks = (s: PlayerState, from: number, to: number) => {
    const out: number[] = [];
    for (let t = from; t <= to; t++) if (afterburnDue(s, t) !== null) out.push(t);
    return out;
  };

  it('10 damage every 0.25 s for 2 s: 8 ticks after ignition, then out', () => {
    expect(AFTERBURN_INTERVAL_TICKS).toBe(15);
    expect(AFTERBURN_TICKS).toBe(120);
    const s = victim();
    ignite(s, 1, 100);
    const ticks = dueTicks(s, 100, 400);
    expect(ticks).toEqual([115, 130, 145, 160, 175, 190, 205, 220]);
    expect(ticks.length * FLAME.afterburnDamage).toBe(80);
    expect(s.burn).toBeNull();
  });

  it('refreshes instead of stacking: same cadence, later end, last attacker owns it', () => {
    const s = victim();
    ignite(s, 1, 100);
    for (let t = 100; t < 160; t++) afterburnDue(s, t);
    ignite(s, 3, 160); // flamed again (by someone else) 1 s in
    ignite(s, 3, 160); // and again on the same tick: no extra damage
    expect(s.burn!.ownerId).toBe(3);
    const ticks = dueTicks(s, 160, 400);
    expect(ticks).toEqual([160, 175, 190, 205, 220, 235, 250, 265, 280]);
  });

  it('a dead player stops burning', () => {
    const s = victim();
    ignite(s, 1, 0);
    s.alive = false;
    expect(afterburnDue(s, 15)).toBeNull();
    expect(s.burn).toBeNull();
  });
});

describe('flamethrower through the room', () => {
  it('burns a player in front every tick with falloff, sets them on fire, batches events', () => {
    const h = harness();
    const A = addAt(h, 3, 10, 0);
    const B = addAt(h, 3, 4, 0);
    armFlame(A.p, h.tick);
    const before = hp(B.p.state);
    tick(h, A.p, Button.Fire);
    const dist = flameHits(h.room.world, eyePos(A.p.state), viewDir(0, 0), [
      { id: B.p.id, hb: hitboxesAt(B.p.state.pos, 'stand') },
    ])[0]!.dist;
    expect(before - hp(B.p.state)).toBeCloseTo(flameDamageAt(dist), 5);
    expect(B.p.state.burn).toMatchObject({ ownerId: A.p.id });
    for (let i = 1; i < 30; i++) tick(h, A.p, Button.Fire); // 0.5 s of flame
    // 30 flame ticks + 1 afterburn tick (at +15; the one at +30 is the next tick).
    const expected = 30 * flameDamageAt(dist) + FLAME.afterburnDamage;
    expect(before - hp(B.p.state)).toBeCloseTo(expected, 3);
    expect(A.p.state.weapon.specialAmmo!.mag).toBe(90);
    // Bounded events: about one per 0.1 s, not 30.
    const confirms = events(A.conn, 'hitConfirm');
    expect(confirms.length).toBeGreaterThanOrEqual(4);
    expect(confirms.length).toBeLessThanOrEqual(6);
    expect(events(B.conn, 'damaged').length).toBeLessThanOrEqual(6);
    const total = confirms.reduce((n, e) => n + (e.damage as number), 0);
    expect(Math.abs(total - (before - hp(B.p.state)))).toBeLessThan(12);
    // The snapshot tells everyone A is flaming and B is burning.
    const seen = lastSnap(B.conn).players;
    expect(seen.find((p) => p.id === A.p.id)!.flaming).toBe(true);
    expect(seen.find((p) => p.id === B.p.id)!.burning).toBe(true);
    expect(seen.find((p) => p.id === A.p.id)!.burning).toBeUndefined();
  });

  it('never hurts the shooter, and a player behind them is safe', () => {
    const h = harness();
    const A = addAt(h, 3, 10, 0);
    const B = addAt(h, 3, 14, 0);
    armFlame(A.p, h.tick);
    for (let i = 0; i < 30; i++) tick(h, A.p, Button.Fire);
    expect(hp(A.p.state)).toBe(150);
    expect(hp(B.p.state)).toBe(150);
    expect(A.p.state.burn).toBeNull();
  });

  it('a player behind a wall takes nothing', () => {
    const h = harness();
    const A = addAt(h, -8, -5, 90);
    const B = addAt(h, -13.5, -5, 0);
    armFlame(A.p, h.tick);
    for (let i = 0; i < 30; i++) tick(h, A.p, Button.Fire);
    expect(hp(B.p.state)).toBe(150);
    expect(B.p.state.burn).toBeNull();
  });

  it('an afterburn kill is credited to the owner with kill weapon flamethrower', () => {
    const h = harness();
    const A = addAt(h, 3, 10, 0);
    const B = addAt(h, 3, 5, 0);
    armFlame(A.p, h.tick);
    tick(h, A.p, Button.Fire);
    expect(B.p.state.burn).not.toBeNull();
    B.p.state.shield = 0;
    B.p.state.health = 5;
    for (let i = 0; i < AFTERBURN_INTERVAL_TICKS + 1; i++) tick(h);
    expect(B.p.state.alive).toBe(false);
    expect(h.kills).toEqual([
      expect.objectContaining({ killerId: A.p.id, victimId: B.p.id, weapon: 'flamethrower' }),
    ]);
    const kill = events(A.conn, 'hitConfirm').at(-1)!;
    expect(kill.killed).toBe(true);
    expect(events(B.conn, 'kill').at(-1)).toMatchObject({ weapon: 'flamethrower' });
    for (let i = 0; i < 5; i++) tick(h);
    expect(B.p.state.burn).toBeNull();
  });

  it('dies with fuel left: the flamethrower drops with exactly that fuel', () => {
    const h = harness();
    const A = addAt(h, 3, 10, 0);
    armFlame(A.p, h.tick);
    A.p.state.weapon.specialAmmo!.mag = 40;
    h.combat.dropManager.dropOnDeath(h.room.world, A.p.state, h.tick);
    const drop = h.combat.dropManager.list().find((d) => d.cls === 'flamethrower')!;
    expect(drop.ammo).toEqual({ mag: 40, reserve: 0 });
    expect(drop.pistolRounds).toBe(0);
  });
});

describe('flamethrower pads', () => {
  const MAP = 'desert-outpost';
  const ROCKET_PAD = maps[MAP].weaponPickups![0]!.pos;
  const FLAME_PAD = maps[MAP].weaponPickups![1]!.pos;
  const moveTo = (s: PlayerState, p: readonly number[]) => {
    s.pos = { x: p[0]!, y: p[1]!, z: p[2]! };
    s.vel = { x: 0, y: 0, z: 0 };
  };

  it('the pad grants a full flamethrower, replacing a carried rocket launcher; back 60 s later', () => {
    const h = harness(MAP);
    const A = addAt(h, FLAME_PAD[0]! + 3, FLAME_PAD[2]!);
    giveSpecialAmmo(A.p.state, fullSpecialAmmo('rocket'), h.tick);
    tick(h);
    expect(h.combat.pickupBits(h.room, h.tick) & 0b10).toBe(0b10);
    moveTo(A.p.state, FLAME_PAD);
    const takenAt = h.tick;
    tick(h);
    expect(A.p.state.weapon.specialAmmo).toEqual({ weapon: 'flamethrower', mag: 100, reserve: 0 });
    expect(heldWeapon(A.p.state)).toBe('flamethrower');
    expect(h.combat.pickupBits(h.room, h.tick) & 0b10).toBe(0);
    const respawn = secToTicks(PICKUPS.flamethrower.respawnSec);
    expect(h.combat.pickups.availableAtTick(1)).toBe(takenAt + respawn);
    const own = lastSnap(A.conn).players.find((p) => p.own)!;
    expect(own.own!.special).toMatchObject({ weapon: 'flamethrower' });
  });

  it('the rocket pad replaces a carried flamethrower', () => {
    const h = harness(MAP);
    const A = addAt(h, ROCKET_PAD[0]! + 3, ROCKET_PAD[2]!);
    giveSpecialAmmo(A.p.state, fullSpecialAmmo('flamethrower'), h.tick);
    moveTo(A.p.state, ROCKET_PAD);
    tick(h);
    expect(A.p.state.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 2 });
    expect(heldWeapon(A.p.state)).toBe('rocket');
  });

  it('a full flamethrower carrier leaves the flamethrower pad alone', () => {
    const h = harness(MAP);
    const A = addAt(h, FLAME_PAD[0]! + 3, FLAME_PAD[2]!);
    giveSpecialAmmo(A.p.state, fullSpecialAmmo('flamethrower'), h.tick);
    moveTo(A.p.state, FLAME_PAD);
    tick(h);
    expect(h.combat.pickupBits(h.room, h.tick) & 0b10).toBe(0b10);
  });
});
