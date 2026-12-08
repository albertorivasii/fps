// Map pickup and special slot on the server (s13: the Rocket Launcher; the Super Shotgun is now a
// class): the pickup and its 60 s timer, Super Shotgun blast resolution and its aggregated events,
// death drops, and what a joining client sees. Runs the real Room.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  DEG2RAD,
  HEALTH,
  HEALTH_PACKS,
  HEALTH_PACK_BIT0,
  PHASES,
  PICKUPS,
  SWAP_TICKS,
  TOTAL_HP,
  WEAPONS,
  createPlayerState,
  fullSpecialAmmo,
  giveSpecialAmmo,
  heldWeapon,
  initPhysics,
  maps,
  reloadTicks,
  secToTicks,
  spawnPlayer,
} from '@game/shared';
import type { ClassId, MapData, PlayerState, Snapshot } from '@game/shared';
import { FfaMode } from '../match/FfaMode';
import { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { FakeConn } from '../room/testing';
import { Combat, HEALTH_PACK_RESPAWN_TICKS, WeaponPickups, pickupRespawnTicks } from './index';
import type { KillReport } from './index';
import { DROP_DESPAWN_TICKS } from './drops';

beforeAll(() => initPhysics());

const RESPAWN_TICKS = secToTicks(PICKUPS.rocket.respawnSec);
/** The rocket pad bit only (bit 0; s15: flamethrower pad bit 1, health packs 8..15). Absent = none. */
const wbits = (n: number | undefined): number | undefined => (n ?? 0) & 0x01 || undefined;
const MAP = 'desert-outpost';
const PAD = maps[MAP].weaponPickups![0]!.pos;
const EYE_Y = 1.65;
const CHEST_Y = 1.0;

interface Harness {
  room: Room;
  combat: Combat;
  kills: KillReport[];
  tick: number;
  seq: Map<number, number>;
}

/** Combat hooks on a room that stays in the lobby phase; players are spawned by hand. */
function harness(map: string = MAP): Harness {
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

function tick(
  h: Harness,
  who?: RoomPlayer,
  input: { buttons?: number; yaw?: number; pitch?: number } = {},
) {
  if (who) {
    const seq = (h.seq.get(who.id) ?? 0) + 1;
    h.seq.set(who.id, seq);
    h.room.onInput(who.id, [
      {
        seq,
        renderTick: h.tick,
        buttons: input.buttons ?? 0,
        yaw: input.yaw ?? who.state.yaw,
        pitch: input.pitch ?? who.state.pitch,
        moveX: 0,
        moveZ: 0,
      },
    ]);
  }
  h.room.runTick(h.tick++);
}
const idle = (h: Harness, n: number) => {
  for (let i = 0; i < n; i++) tick(h);
};
const moveTo = (s: PlayerState, x: number, z: number, y = 0) => {
  s.pos = { x, y, z };
  s.vel = { x: 0, y: 0, z: 0 };
};
const snapshots = (c: FakeConn): Snapshot[] => c.of('snapshot');
const lastSnap = (c: FakeConn): Snapshot => snapshots(c).at(-1)!;
/** Makes the Super Shotgun `p`'s primary (s13 class), full and in hand. */
function armShotgun(p: RoomPlayer) {
  const w = p.state.weapon;
  w.primary = 'shotgun';
  w.primaryAmmo = {
    mag: WEAPONS.shotgun.magSize,
    reserve: WEAPONS.shotgun.magSize * WEAPONS.shotgun.spareMags,
  };
  w.active = 'primary';
  w.swapEndTick = null;
  w.reloadEndTick = null;
}
/** Hands `p` a full rocket launcher in the special slot, ready to fire. */
function arm(p: RoomPlayer, tickNow: number) {
  giveSpecialAmmo(p.state, fullSpecialAmmo(), tickNow);
  p.state.weapon.swapEndTick = null;
}

describe('WeaponPickups (unit)', () => {
  const map: MapData = {
    ...maps['test-box'],
    weaponPickups: [
      { weapon: 'rocket', pos: [0, 0, 0] },
      { weapon: 'rocket', pos: [10, 0, 0] },
    ],
  };
  const at = (id: number, x: number, z: number, y = 0): PlayerState =>
    spawnPlayer(createPlayerState(id, 'ar'), { x, y, z }, 0, 0);

  it('starts with every pickup present', () => {
    const wp = new WeaponPickups();
    wp.reset(map);
    expect(wp.bits(0)).toBe(0b11);
    expect(wp.isPresent(0, 0) && wp.isPresent(1, 0)).toBe(true);
    expect(wp.isPresent(2, 0)).toBe(false);
  });

  it('taken on walk-over, absent, and back after exactly 60 s of ticks', () => {
    const wp = new WeaponPickups();
    const p = at(1, 0.6, 0.6); // 0.85 m away: inside the 1 m radius
    const taken = wp.update(map, [p], 1000);
    expect(taken).toEqual([{ playerId: 1, index: 0, weapon: 'rocket' }]);
    expect(p.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 2 });
    expect(heldWeapon(p)).toBe('rocket');
    expect(wp.bits(1000)).toBe(0b10);
    expect(pickupRespawnTicks('rocket')).toBe(RESPAWN_TICKS);
    expect(RESPAWN_TICKS).toBe(60 * 60);
    expect(wp.availableAtTick(0)).toBe(1000 + RESPAWN_TICKS);
    expect(wp.isPresent(0, 1000 + RESPAWN_TICKS - 1)).toBe(false);
    expect(wp.isPresent(0, 1000 + RESPAWN_TICKS)).toBe(true);
    expect(wp.bits(1000 + RESPAWN_TICKS)).toBe(0b11);
  });

  it('is out of reach 1.1 m away, a storey up, or for a dead player', () => {
    const wp = new WeaponPickups();
    const far = at(1, 1.1, 0);
    const above = at(2, 0, 0, 3.5);
    const dead = at(3, 0, 0);
    dead.alive = false;
    expect(wp.update(map, [far, above, dead], 5)).toEqual([]);
    expect(wp.bits(5)).toBe(0b11);
  });

  it('a full player leaves it; one who is short tops up to three rockets and consumes it', () => {
    const wp = new WeaponPickups();
    const p = at(1, 0, 0);
    giveSpecialAmmo(p, fullSpecialAmmo(), 0);
    expect(wp.update(map, [p], 10)).toEqual([]);
    expect(wp.isPresent(0, 10)).toBe(true);
    p.weapon.specialAmmo = { weapon: 'rocket', mag: 1, reserve: 0 };
    expect(wp.update(map, [p], 11)).toHaveLength(1);
    expect(p.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 2 });
    expect(wp.isPresent(0, 11)).toBe(false);
    expect(wp.availableAtTick(0)).toBe(11 + RESPAWN_TICKS);
  });

  it('only the first of two players on the pad in the same tick gets it', () => {
    const wp = new WeaponPickups();
    const a = at(1, 0.2, 0);
    const b = at(2, -0.2, 0);
    expect(wp.update(map, [a, b], 7).map((t) => t.playerId)).toEqual([1]);
    expect(b.weapon.specialAmmo).toBeNull();
  });

  it('reset puts everything back (match start), and a new map starts fresh', () => {
    const wp = new WeaponPickups();
    wp.update(map, [at(1, 0, 0)], 50);
    expect(wp.bits(60)).toBe(0b10);
    wp.reset();
    expect(wp.bits(60)).toBe(0b11);
    wp.update(map, [at(1, 0, 0)], 70);
    wp.update(maps[MAP], [], 71);
    expect(wp.bits(71)).toBe(0b11); // s15: rocket + flamethrower pads
    wp.update(maps['test-box'], [], 72);
    expect(wp.bits(72)).toBe(0);
  });
});

describe('map pickup through the room', () => {
  it('is on its pad in snapshots, taken by walking over it, and back 60 s later to the tick', () => {
    const h = harness();
    const A = addAt(h, PAD[0] + 5, PAD[2]);
    const B = addAt(h, PAD[0] + 5, PAD[2] + 12);
    idle(h, 4);
    expect(wbits(lastSnap(A.conn).pickups)).toBe(1);
    expect(lastSnap(A.conn).players.find((p) => p.own)!.own!.special).toBeUndefined();

    moveTo(A.p.state, PAD[0] + 0.5, PAD[2], PAD[1]);
    const takenAt = h.tick;
    tick(h);
    const s = A.p.state;
    expect(s.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 2 });
    expect(s.weapon.active).toBe('special');
    expect(s.weapon.swapEndTick).toBe(takenAt + SWAP_TICKS);
    // The class primary and the pistol are untouched.
    expect(s.weapon.primary).toBe('ar');
    expect(s.weapon.primaryAmmo).toEqual({
      mag: WEAPONS.ar.magSize,
      reserve: WEAPONS.ar.magSize * WEAPONS.ar.spareMags,
    });
    idle(h, 2);
    const mine = lastSnap(A.conn);
    expect(wbits(mine.pickups)).toBeUndefined(); // absent = taken
    const own = mine.players.find((p) => p.own)!;
    expect(own.weapon).toBe('rocket');
    expect(own.own!.special).toEqual({ weapon: 'rocket', mag: 1, reserve: 2 });
    // Others see the gun in hand, but not the ammo.
    const seenByB = lastSnap(B.conn).players.find((p) => p.id === A.p.id)!;
    expect(seenByB.weapon).toBe('rocket');
    expect(seenByB.own).toBeUndefined();

    // Standing on the empty pad does nothing; step off it.
    moveTo(s, PAD[0] + 5, PAD[2]);
    while (h.tick < takenAt + RESPAWN_TICKS) tick(h);
    // h.tick === takenAt + 3600 has not run yet: the last tick simulated is one short of 60 s.
    expect(h.combat.pickupBits(h.room, h.tick - 1) & 0x01).toBe(0);
    expect(
      snapshots(A.conn)
        .filter((x) => x.tick > takenAt)
        .every((x) => !wbits(x.pickups)),
    ).toBe(true);
    tick(h); // tick takenAt + 3600
    expect(h.combat.pickupBits(h.room, takenAt + RESPAWN_TICKS) & 0x01).toBe(1);
    idle(h, 2);
    expect(wbits(lastSnap(A.conn).pickups)).toBe(1);
    const firstBack = snapshots(B.conn).find((x) => x.tick > takenAt && wbits(x.pickups) === 1)!;
    // Snapshots go out every 2nd tick: the first one at or after the 60 s mark carries it.
    const due = takenAt + RESPAWN_TICKS;
    expect(firstBack.tick).toBe(due + (due % 2));
  });

  it('a full carrier walks over it without taking it; after one rocket it tops them up', () => {
    const h = harness();
    const A = addAt(h, PAD[0] + 5, PAD[2]);
    arm(A.p, h.tick);
    moveTo(A.p.state, PAD[0], PAD[2], PAD[1]);
    idle(h, 3);
    expect(h.combat.pickupBits(h.room, h.tick) & 0x01).toBe(1);
    expect(A.p.state.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 2 });
    A.p.state.weapon.specialAmmo = { weapon: 'rocket', mag: 0, reserve: 1 };
    tick(h);
    expect(A.p.state.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 0, reserve: 3 });
    expect(h.combat.pickupBits(h.room, h.tick) & 0x01).toBe(0);
  });

  it('a client joining mid-match sees the pickup state, and match start resets it', () => {
    const mode = new FfaMode();
    const combat = new Combat({ onKill: (r, k) => r.match.recordKill(k) });
    const room = new Room({
      maxPlayers: 6,
      minPlayersToStart: 2,
      settings: { map: MAP, scoreLimit: 5, timeLimitSec: 300 },
      snapshotRate: 30,
      hooks: combat.hooks,
      combat,
      mode,
      random: () => 0,
    });
    const ca = new FakeConn();
    const a = room.addPlayer(ca, 'A')!;
    room.addPlayer(new FakeConn(), 'B');
    let t = 0;
    const run = (n: number) => {
      for (let i = 0; i < n; i++) room.runTick(t++);
    };
    const start = () => {
      run(1);
      room.onJson(a.id, { t: 'startMatch' });
      run(secToTicks(PHASES.countdownSec) + 2);
      expect(room.phase).toBe('playing');
    };
    start();
    expect(wbits(lastSnap(ca).pickups)).toBe(1);

    // A takes it; a third player joins 10 s later.
    moveTo(a.state, PAD[0], PAD[2], PAD[1]);
    const takenAt = t;
    run(600);
    expect(a.state.weapon.specialAmmo).not.toBeNull();
    const cc = new FakeConn();
    room.addPlayer(cc, 'C');
    run(2);
    expect(snapshots(cc).length).toBeGreaterThan(0);
    expect(snapshots(cc).every((s) => wbits(s.pickups) === undefined)).toBe(true);
    expect(lastSnap(cc).players.find((p) => p.id === a.id)!.weapon).toBe('rocket');

    // A joiner after the respawn sees it back.
    moveTo(a.state, PAD[0] + 6, PAD[2]);
    run(takenAt + RESPAWN_TICKS - t + 1);
    const cd = new FakeConn();
    room.addPlayer(cd, 'D');
    run(2);
    expect(wbits(snapshots(cd)[0]!.pickups)).toBe(1);

    // Taken again, then the match ends and a new one starts: it is back without waiting 60 s.
    moveTo(a.state, PAD[0], PAD[2], PAD[1]);
    a.state.weapon.specialAmmo = null;
    run(2);
    expect(wbits(lastSnap(ca).pickups)).toBeUndefined();
    combat.clearDrops(); // what MatchController calls at match start and end
    run(2);
    expect(wbits(lastSnap(ca).pickups)).toBe(1);
  });
});

describe('blast through the room (lag-compensated pellets, aggregated events)', () => {
  /** Shooter at distance `d` north-facing at the target's chest, on the open test-box diagonal. */
  function duel(d: number) {
    const h = harness('test-box');
    const u = Math.SQRT1_2;
    const T = { x: -17.5, z: -17.5 };
    // Yaw that looks from the shooter (at +d along the diagonal) back at the target.
    const A = addAt(h, T.x + d * u, T.z + d * u, 0);
    const B = addAt(h, T.x, T.z, 0);
    A.p.state.yaw = Math.atan2(d * u, d * u); // toward (-x, -z)
    idle(h, 2);
    armShotgun(A.p);
    const pitch = Math.atan2(CHEST_Y - EYE_Y, d);
    return { h, A, B, pitch };
  }
  const hp = (s: PlayerState) => s.shield + s.health;

  it('3 m: one blast kills a full-HP player; one hitConfirm, one damaged, one kill, one shot', () => {
    const { h, A, B, pitch } = duel(3);
    expect(hp(B.p.state)).toBe(TOTAL_HP);
    tick(h, A.p, { buttons: Button.Fire, pitch });
    expect(B.p.state.alive).toBe(false);
    const confirms = A.conn.events('hitConfirm');
    expect(confirms).toHaveLength(1);
    expect(confirms[0]).toMatchObject({
      targetId: B.p.id,
      damage: TOTAL_HP,
      headshot: false,
      killed: true,
    });
    expect(B.conn.events('damaged')).toHaveLength(1);
    const killsSeen = B.conn.events('kill');
    expect(killsSeen).toHaveLength(1);
    expect(killsSeen[0]).toMatchObject({
      killerId: A.p.id,
      victimId: B.p.id,
      weapon: 'shotgun',
      headshot: false,
    });
    expect(h.kills).toHaveLength(1);
    expect(h.kills[0]!.weapon).toBe('shotgun');
    // One shell per pull (s14); the other is still loaded.
    expect(A.p.state.weapon.primaryAmmo).toEqual({ mag: 1, reserve: 10 });
    expect(h.combat.stats(A.p.id)).toMatchObject({
      shotsFired: 1,
      shotsHit: 1,
      headshots: 0,
      kills: 1,
      damageDealt: TOTAL_HP,
    });
    // One tracer entry for the whole blast reaches the other client (v5 shot block).
    idle(h, 2);
    const shots = snapshots(B.conn).flatMap((s) => s.shots ?? []);
    expect(shots).toHaveLength(1);
    expect(shots[0]).toMatchObject({ shooterId: A.p.id, weapon: 'shotgun' });
    expect(shots[0]!.hitDist).toBeGreaterThan(2.3);
    expect(shots[0]!.hitDist).toBeLessThan(3.5);
    expect(snapshots(A.conn).flatMap((s) => s.shots ?? [])).toHaveLength(0);
  });

  it('10 m: a centred blast still kills a full-HP player (S9: full damage to 10 m)', () => {
    const { h, A, B, pitch } = duel(10);
    tick(h, A.p, { buttons: Button.Fire, pitch });
    expect(B.p.state.alive).toBe(false);
    expect(A.conn.events('hitConfirm')[0]).toMatchObject({ targetId: B.p.id, killed: true });
  });

  it.each([
    // S9: 3° cone, full damage to 10 m, x0.25 at 20 m; never a kill from 15 m.
    [15, 0.3, 0.99],
    [20, 0, 0.3],
    [25, 0, 0.2],
  ])('%i m: a centred blast does %f–%f of 150 HP and does not kill', (d, lo, hi) => {
    const { h, A, B, pitch } = duel(d);
    tick(h, A.p, { buttons: Button.Fire, pitch });
    const tuned = Math.min(TOTAL_HP, 150);
    const dealt = TOTAL_HP - hp(B.p.state);
    expect(B.p.state.alive).toBe(true);
    expect(dealt).toBeGreaterThanOrEqual(lo * tuned);
    expect(dealt).toBeLessThanOrEqual(hi * tuned);
    const confirms = A.conn.events('hitConfirm');
    expect(confirms.length).toBe(dealt > 0 ? 1 : 0);
    if (dealt > 0) expect(confirms[0]!.damage).toBe(Math.round(dealt));
    expect(h.combat.stats(A.p.id)).toMatchObject({ shotsFired: 1, shotsHit: dealt > 0 ? 1 : 0 });
  });

  it('a blast into the sky hits nobody: one shot fired, no hit, no events', () => {
    const { h, A, B } = duel(4);
    tick(h, A.p, { buttons: Button.Fire, pitch: 1.2 });
    expect(hp(B.p.state)).toBe(TOTAL_HP);
    expect(A.conn.events('hitConfirm')).toHaveLength(0);
    expect(h.combat.stats(A.p.id)).toMatchObject({ shotsFired: 1, shotsHit: 0, damageDealt: 0 });
  });

  it('two victims in the cone get one hitConfirm each, and the blast still counts as one hit', () => {
    // 9 m: the 3° cone (S9) is wide enough there to reach a second target 0.6 m to the side.
    const { h, A, B, pitch } = duel(9);
    // A second target shoulder to shoulder with the first (perpendicular to the diagonal).
    const u = Math.SQRT1_2;
    const C = addAt(h, B.p.state.pos.x + 0.6 * u, B.p.state.pos.z - 0.6 * u);
    idle(h, 1);
    tick(h, A.p, { buttons: Button.Fire, pitch });
    const targets = A.conn.events('hitConfirm').map((e) => e.targetId);
    expect([...targets].sort()).toEqual([B.p.id, C.p.id].sort());
    expect(B.conn.events('damaged')).toHaveLength(1);
    expect(C.conn.events('damaged')).toHaveLength(1);
    expect(h.combat.stats(A.p.id)).toMatchObject({ shotsFired: 1, shotsHit: 1 });
  });

  it('twelve single-shell blasts from a full class loadout, reloading between pairs, then the pistol comes up', () => {
    const { h, A, pitch } = duel(20);
    const s = A.p.state;
    tick(h, A.p, { buttons: Button.Fire, pitch });
    expect(s.weapon.primaryAmmo).toEqual({ mag: 1, reserve: 10 });
    while (s.weapon.shotIndex < 2) tick(h, A.p, { buttons: h.tick % 2 ? Button.Fire : 0, pitch });
    expect(s.weapon.primaryAmmo).toEqual({ mag: 0, reserve: 10 });
    idle(h, 1);
    // Tapping fire during the break-open reload does nothing.
    const reloadEnds = h.tick + reloadTicks('shotgun');
    while (h.tick < reloadEnds) {
      tick(h, A.p, { buttons: h.tick % 2 ? Button.Fire : 0, pitch });
      expect(s.weapon.shotIndex).toBe(2);
    }
    while (s.weapon.shotIndex < 12) tick(h, A.p, { buttons: h.tick % 2 ? Button.Fire : 0, pitch });
    expect(s.weapon.primaryAmmo).toEqual({ mag: 0, reserve: 0 });
    idle(h, 1);
    tick(h, A.p, { pitch });
    expect(s.weapon.primary).toBe('shotgun');
    expect(s.weapon.active).toBe('pistol');
    expect(h.combat.stats(A.p.id)!.shotsFired).toBe(12);
  });
});

describe('ammo sources and drops', () => {
  it('a Super Shotgun class drop refills a shotgun player up to 10 reserve shells', () => {
    const h = harness('test-box');
    const A = addAt(h, 0, 0, 0, 'shotgun');
    const s = A.p.state;
    expect(s.weapon.primaryAmmo).toEqual({ mag: 2, reserve: 10 });
    s.weapon.primaryAmmo = { mag: 0, reserve: 2 };
    h.combat.dropManager.add('shotgun', { x: 0, y: 0, z: 0 }, { mag: 2, reserve: 8 }, 12, h.tick);
    idle(h, 3);
    // Takes 8 to reach the 10-shell cap (5 mags, not the usual 3); the drop keeps the rest.
    expect(s.weapon.primaryAmmo.reserve).toBe(10);
    const left = h.combat.dropManager.list().find((d) => d.cls === 'shotgun')!;
    expect(left.ammo.mag + left.ammo.reserve).toBe(2);
  });

  it('a dead shotgun player drops the shotgun as a class drop (2 shells minimum when empty)', () => {
    const h = harness('test-box');
    const A = addAt(h, 0, 0, 0, 'shotgun');
    A.p.state.weapon.primaryAmmo = { mag: 0, reserve: 0 };
    h.combat.dropManager.dropOnDeath(h.room.world, A.p.state, h.tick);
    A.p.state.alive = false;
    const d = h.combat.dropManager.list();
    expect(d.map((x) => x.cls)).toEqual(['shotgun']);
    expect(d[0]!.ammo).toEqual({ mag: 2, reserve: 0 });
    expect(d[0]!.pistolRounds).toBe(WEAPONS.pistol.magSize);
    // Another class swaps for it with hold E and gets its shells as the primary.
    const B = addAt(h, 0, 0, 0, 'ar');
    for (let i = 0; i < 30; i++) tick(h, B.p, { buttons: Button.Interact });
    expect(B.p.state.weapon.primary).toBe('shotgun');
    expect(B.p.state.weapon.primaryAmmo).toEqual({ mag: 2, reserve: 0 });
  });

  it('class ammo pickups never refill the launcher: a same-class drop only fills the primary', () => {
    const h = harness('test-box');
    const A = addAt(h, 0, 0);
    arm(A.p, h.tick);
    const s = A.p.state;
    s.weapon.specialAmmo = { weapon: 'rocket', mag: 1, reserve: 0 };
    s.weapon.primaryAmmo = { mag: 5, reserve: 0 };
    s.weapon.pistolAmmo = { mag: 3, reserve: 0 };
    h.combat.dropManager.add('ar', { x: 0, y: 0, z: 0 }, { mag: 30, reserve: 90 }, 12, h.tick);
    idle(h, 3);
    expect(s.weapon.primaryAmmo.reserve).toBe(90);
    expect(s.weapon.pistolAmmo.reserve).toBe(12);
    expect(s.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 0 });
    h.combat.dropManager.add('smg', { x: 0, y: 0, z: 0 }, { mag: 32, reserve: 96 }, 12, h.tick);
    for (let i = 0; i < 30; i++) tick(h, A.p, { buttons: Button.Interact });
    expect(s.weapon.primary).toBe('smg');
    expect(s.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 0 });
  });

  it('dying with rockets left drops the launcher next to the primary; walking over it takes them', () => {
    const h = harness();
    const A = addAt(h, PAD[0] + 8, PAD[2] + 2);
    const B = addAt(h, PAD[0] + 8, PAD[2] + 6, 0, 'shotgun'); // 4 m south of A, facing it
    idle(h, 2);
    moveTo(A.p.state, PAD[0], PAD[2], PAD[1]);
    const takenAt = h.tick;
    tick(h);
    expect(A.p.state.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 2 });
    moveTo(A.p.state, PAD[0] + 8, PAD[2] + 2);
    A.p.state.weapon.specialAmmo = { weapon: 'rocket', mag: 0, reserve: 2 }; // one rocket spent
    B.p.state.weapon.swapEndTick = null;
    tick(h, B.p, { buttons: Button.Fire, pitch: Math.atan2(CHEST_Y - EYE_Y, 4) });
    expect(A.p.state.alive).toBe(false);

    const drops = h.combat.dropManager.list();
    expect(drops.map((d) => d.cls).sort()).toEqual(['ar', 'rocket']);
    const rl = drops.find((d) => d.cls === 'rocket')!;
    expect(rl.ammo).toEqual({ mag: 0, reserve: 2 });
    expect(rl.pistolRounds).toBe(0);
    idle(h, 2);
    const wire = lastSnap(B.conn).drops.find((d) => d.cls === 'rocket')!;
    expect(wire.id).toBe(rl.id);

    // B has no launcher: walking over the drop takes it as it lies, next to B's shotgun.
    moveTo(B.p.state, rl.pos.x, rl.pos.z, rl.pos.y);
    tick(h);
    expect(B.p.state.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 0, reserve: 2 });
    expect(heldWeapon(B.p.state)).toBe('rocket');
    expect(B.p.state.weapon.primary).toBe('shotgun');
    expect(h.combat.dropManager.list().some((d) => d.cls === 'rocket')).toBe(false);
    expect(h.combat.pickups.availableAtTick(0)).toBe(takenAt + RESPAWN_TICKS);
  });

  it('a full carrier leaves a dropped launcher alone, and it despawns after 30 s', () => {
    const h = harness('test-box');
    const C = addAt(h, 5, 5, 0, 'sniper');
    arm(C.p, h.tick);
    h.combat.dropManager.add('rocket', { x: 0, y: 0, z: 0 }, { mag: 1, reserve: 0 }, 0, h.tick);
    const createdAt = h.tick;
    moveTo(C.p.state, 0.3, 0.3);
    idle(h, 5);
    expect(h.combat.dropManager.list()).toHaveLength(1);
    while (h.tick < createdAt + DROP_DESPAWN_TICKS) tick(h);
    tick(h);
    expect(h.combat.dropManager.list()).toHaveLength(0);
  });

  it('an empty launcher is not dropped on death', () => {
    const h = harness('test-box');
    const A = addAt(h, 0, 0);
    arm(A.p, h.tick);
    A.p.state.weapon.specialAmmo = { weapon: 'rocket', mag: 0, reserve: 0 };
    h.combat.dropManager.dropOnDeath(h.room.world, A.p.state, h.tick);
    expect(h.combat.dropManager.list().map((d) => d.cls)).toEqual(['ar']);
  });
});

describe('health packs through the room (D169)', () => {
  const PACK = maps[MAP].healthPacks![0]!.pos;
  const BIT = 1 << HEALTH_PACK_BIT0;

  it('heal a hurt player who walks over them, then come back 30 s later to the tick', () => {
    const h = harness();
    const A = addAt(h, PACK[0] + 6, PACK[2]);
    idle(h, 4);
    expect((lastSnap(A.conn).pickups ?? 0) & BIT).toBe(BIT);
    // Full health: walks over it, it stays.
    moveTo(A.p.state, PACK[0], PACK[2], PACK[1]);
    idle(h, 2);
    expect(h.combat.pickupBits(h.room, h.tick) & BIT).toBe(BIT);
    expect(A.p.state.health).toBe(HEALTH.maxHealth);
    // Hurt: takes it, +50 health, the shield is left to regen.
    A.p.state.health = 20;
    A.p.state.shield = 0;
    idle(h, 1);
    const takenAt = h.tick - 1;
    expect(A.p.state.health).toBe(20 + HEALTH_PACKS.heal);
    expect(h.combat.pickupBits(h.room, h.tick) & BIT).toBe(0);
    expect(h.combat.healthPacks.isPresent(0, takenAt + HEALTH_PACK_RESPAWN_TICKS - 1)).toBe(false);
    expect(h.combat.healthPacks.isPresent(0, takenAt + HEALTH_PACK_RESPAWN_TICKS)).toBe(true);
    expect(HEALTH_PACK_RESPAWN_TICKS).toBe(secToTicks(30));
  });

  it('are all back at match start, and weapon pickup bits are untouched', () => {
    const h = harness();
    const A = addAt(h, PACK[0], PACK[2]);
    A.p.state.pos.y = PACK[1];
    A.p.state.health = 10;
    idle(h, 2);
    expect(h.combat.pickupBits(h.room, h.tick) & BIT).toBe(0);
    expect(h.combat.pickupBits(h.room, h.tick) & 0x01).toBe(1); // the rocket launcher is still there
    h.combat.clearDrops();
    expect(h.combat.pickupBits(h.room, h.tick) & BIT).toBe(BIT);
  });
});
