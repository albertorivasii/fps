// Rocket Launcher (s13, doc 08): rocket flight, direct hit + splash, occlusion and self-damage on
// test-box, then end to end through a real Room with Combat + FFA (pickup → fire → kill).
import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  PHASES,
  ROCKET,
  TOTAL_HP,
  createPhysicsWorld,
  createPlayerState,
  fullSpecialAmmo,
  getMap,
  giveSpecialAmmo,
  initPhysics,
  secToTicks,
  spawnPlayer,
} from '@game/shared';
import type { InputCmd, PhysicsWorld, PlayerState, ShotFired, Snapshot, V3 } from '@game/shared';
import { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { FakeConn } from '../room/testing';
import { FfaMode } from '../match/FfaMode';
import {
  Combat,
  ProjectileManager,
  ROCKET_MAX_FLIGHT_TICKS,
  rocketBlastHits,
  rocketSplashDamage,
} from './index';
import type { ProjectileEvent } from './index';

let world: PhysicsWorld;
beforeAll(async () => {
  await initPhysics();
  world = createPhysicsWorld(getMap('test-box')!);
});

const EYE_Y = 1.65;

function player(id: number, pos: V3, yaw = 0): PlayerState {
  const s = spawnPlayer(createPlayerState(id, 'ar'), pos, yaw, 0);
  s.pos = { ...pos };
  return s;
}
/** A rocket shot from `from` (eye) along unit `dir`. */
const shot = (from: V3, dir: V3): ShotFired => ({
  weapon: 'rocket',
  shotIndex: 0,
  origin: { ...from },
  dir,
});
function run(m: ProjectileManager, players: PlayerState[], from: number, to: number) {
  const out: { tick: number; ev: ProjectileEvent }[] = [];
  for (let t = from; t < to; t++)
    for (const ev of m.update(world, players, t)) out.push({ tick: t, ev });
  return out;
}

describe('rocket splash numbers', () => {
  it('is 175 (a kill) to 2 m, linear to 75 at 5.5 m, none past it (D202)', () => {
    expect(rocketSplashDamage(0)).toBe(175);
    expect(rocketSplashDamage(2)).toBe(175);
    expect(rocketSplashDamage(3.75)).toBeCloseTo(125, 9);
    expect(rocketSplashDamage(5.5)).toBeCloseTo(75, 9);
    expect(rocketSplashDamage(5.51)).toBe(0);
  });

  it('falls off monotonically', () => {
    let last = Infinity;
    for (let d = 0; d <= 5; d += 0.25) {
      const v = rocketSplashDamage(d);
      expect(v).toBeLessThanOrEqual(last);
      last = v;
    }
  });
});

describe('rocket flight (server)', () => {
  it('flies straight at 35 m/s with no gravity', () => {
    const a = player(1, { x: 0, y: 0, z: 15 });
    const m = new ProjectileManager();
    const r = m.spawnRocket(a, shot({ x: 0, y: EYE_Y, z: 15 }, { x: 0, y: 0, z: -1 }), 0);
    run(m, [a], 0, 10);
    expect(r.kind).toBe('rocket');
    expect(r.pos.y).toBeCloseTo(EYE_Y, 9);
    expect(r.pos.z).toBeCloseTo(15 - (35 * 10) / 60, 6);
    expect(r.endedTick).toBeNull();
  });

  it('explodes on the first wall, just off its face, and is sent once with the ended flag', () => {
    const a = player(1, { x: 15, y: 0, z: 0 }, -Math.PI / 2);
    const m = new ProjectileManager();
    m.spawnRocket(a, shot({ x: 15, y: EYE_Y, z: 0 }, { x: 1, y: 0, z: 0 }), 0);
    const evs = run(m, [a], 0, 10); // the next snapshot must go out within ENDED_KEEP_TICKS
    expect(evs).toHaveLength(1);
    const ev = evs[0]!.ev;
    expect(ev.type).toBe('explode');
    if (ev.type !== 'explode') return;
    expect(ev.weapon).toBe('rocket');
    expect(ev.pos.x).toBeCloseTo(19.45, 2); // the +x wall's face is at 19.5
    // 4.5 m at 35 m/s: about 8 ticks.
    expect(evs[0]!.tick).toBeGreaterThanOrEqual(7);
    expect(evs[0]!.tick).toBeLessThanOrEqual(8);
    // The shooter, about 4.1 m from the blast (to their body), is near the edge: half of ~114 (D202).
    expect(ev.hits.map((h) => h.id)).toEqual([1]);
    expect(ev.hits[0]!.damage).toBeCloseTo(rocketSplashDamage(ev.hits[0]!.dist) / 2, 9);
    expect(ev.hits[0]!.damage).toBeLessThan(60);
    const snap = m.snapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0]).toMatchObject({ kind: 'rocket', ended: true, stuck: false });
    expect(m.snapshot()).toHaveLength(0);
  });

  it('explodes in the air after ROCKET.maxFlightSec', () => {
    const a = player(1, { x: 0, y: 0, z: 0 });
    const m = new ProjectileManager();
    m.spawnRocket(a, shot({ x: 0, y: EYE_Y, z: 0 }, { x: 0, y: 1, z: 0 }), 0); // straight up
    expect(ROCKET_MAX_FLIGHT_TICKS).toBe(180);
    const evs = run(m, [a], 0, 200);
    expect(evs).toHaveLength(1);
    expect(evs[0]!.tick).toBe(ROCKET_MAX_FLIGHT_TICKS);
    expect(evs[0]!.ev.type).toBe('explode');
  });

  it('a direct hit gives the victim 150 plus the splash and never hits the shooter itself', () => {
    const a = player(1, { x: 0, y: 0, z: 10 });
    const b = player(2, { x: 0, y: 0, z: 2 });
    const m = new ProjectileManager();
    m.spawnRocket(a, shot({ x: 0, y: 1.2, z: 10 }, { x: 0, y: 0, z: -1 }), 0);
    const evs = run(m, [a, b], 0, 40);
    expect(evs).toHaveLength(1);
    const ev = evs[0]!.ev;
    if (ev.type !== 'explode') throw new Error('expected an explosion');
    expect(ev.hits.map((h) => h.id)).toEqual([2]);
    // Contact is on the body surface: core distance well inside 1 m, so full splash.
    expect(ev.hits[0]!.damage).toBe(ROCKET.directDamage + ROCKET.maxDamage);
    expect(ev.hits[0]!.damage).toBeGreaterThanOrEqual(TOTAL_HP);
  });
});

describe('rocket blast hits', () => {
  it('splash falls off with distance; a player behind full cover takes nothing', () => {
    const center = { x: -13, y: 0.5, z: -5 };
    const hidden = player(2, { x: -9, y: 0, z: -5 }); // behind the 2.5 m wall at x -12..-11
    const near = player(3, { x: -13.8, y: 0, z: -5 });
    const mid = player(4, { x: -13, y: 0, z: -2.25 });
    const far = player(5, { x: -13, y: 0, z: 1 });
    const hits = rocketBlastHits(world, center, [hidden, near, mid, far], 99, null);
    expect(hits.map((h) => h.id)).toEqual([3, 4]);
    expect(hits[0]!.damage).toBe(ROCKET.maxDamage);
    expect(hits[1]!.damage).toBeCloseTo(rocketSplashDamage(hits[1]!.dist), 9);
    expect(hits[1]!.damage).toBeGreaterThan(ROCKET.minDamage);
    expect(hits[1]!.damage).toBeLessThan(ROCKET.maxDamage);
  });

  it('a wall low enough to see the head over still lets the splash through', () => {
    const center = { x: -7, y: 1, z: -0.4 };
    const target = player(2, { x: -4.4, y: 0, z: -0.4 });
    const hits = rocketBlastHits(world, center, [target], 99, null);
    expect(hits).toHaveLength(1);
  });

  it('the shooter takes half the splash; a direct hit is not reduced', () => {
    const center = { x: 0, y: 0.5, z: 0 };
    const owner = player(1, { x: 0.5, y: 0, z: 0 });
    const other = player(2, { x: -0.5, y: 0, z: 0 });
    const hits = rocketBlastHits(world, center, [owner, other], 1, 2);
    const byId = new Map(hits.map((h) => [h.id, h.damage]));
    expect(byId.get(1)).toBe(ROCKET.maxDamage / 2);
    expect(byId.get(2)).toBe(ROCKET.directDamage + ROCKET.maxDamage);
  });

  it('a rocket into the floor at someone\'s toes, or 1.8 m short of them, kills (D202)', () => {
    const center = { x: 0, y: 0.05, z: 0 }; // floor impact, just off the surface
    for (const x of [0.4, 1, 2.1]) {
      const target = player(2, { x, y: 0, z: 0 });
      const hits = rocketBlastHits(world, center, [target], 99, null);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.damage).toBeGreaterThanOrEqual(TOTAL_HP);
    }
  });
});

function setup() {
  const mode = new FfaMode();
  const combat = new Combat({ onKill: (r, k) => r.match.recordKill(k) });
  const room = new Room({
    maxPlayers: 6,
    minPlayersToStart: 2,
    settings: { map: 'test-box', scoreLimit: 5, timeLimitSec: 180 },
    snapshotRate: 30,
    hooks: combat.hooks,
    combat,
    mode,
    random: () => 0,
  });
  const ca = new FakeConn();
  const cb = new FakeConn();
  const a = room.addPlayer(ca, 'A')!;
  const b = room.addPlayer(cb, 'B')!;
  let t = 0;
  const runT = (n: number) => {
    for (let i = 0; i < n; i++) room.runTick(t++);
  };
  runT(1);
  room.onJson(a.id, { t: 'startMatch' });
  runT(secToTicks(PHASES.countdownSec) + 2);
  expect(room.phase).toBe('playing');
  const place = (p: RoomPlayer, x: number, z: number, yaw: number) => {
    p.state.pos = { x, y: 0, z };
    p.state.vel = { x: 0, y: 0, z: 0 };
    p.state.yaw = yaw;
    p.state.spawnProtectedUntilTick = 0;
  };
  let seq = 0;
  const press = (p: RoomPlayer, buttons: number, yaw: number, pitch = 0) => {
    const cmd: InputCmd = { seq: ++seq, renderTick: t, buttons, yaw, pitch, moveX: 0, moveZ: 0 };
    room.onInput(p.id, [cmd]);
  };
  const snaps = (c: FakeConn) =>
    c.sent.filter((m): m is Snapshot & { t: 'snapshot' } => m.t === 'snapshot');
  const arm = (p: RoomPlayer) => {
    giveSpecialAmmo(p.state, fullSpecialAmmo(), t);
    p.state.weapon.swapEndTick = null;
  };
  return { room, mode, combat, a, b, ca, cb, run: runT, place, press, snaps, arm };
}

describe('Rocket Launcher in a match', () => {
  it('a direct hit kills a full-HP player; the rocket is in snapshots; kill weapon "rocket"', () => {
    const { room, mode, combat, a, b, ca, cb, run, place, press, snaps, arm } = setup();
    place(a, 0, 10, 0);
    place(b, 0, -5, 0);
    run(2);
    arm(a);
    // Aim at B's chest (1.0 m) from the eye 15 m away.
    press(a, Button.Fire, 0, Math.atan2(1.0 - EYE_Y, 15));
    run(2);
    expect(a.state.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 0, reserve: 2 });
    // B sees the launch in the shot block (no hit distance) and the rocket in the projectile block.
    const shots = snaps(cb).flatMap((s) => s.shots ?? []);
    expect(shots).toEqual([
      expect.objectContaining({ shooterId: a.id, weapon: 'rocket', hitDist: null }),
    ]);
    expect(
      snaps(cb)
        .flatMap((s) => s.projectiles ?? [])
        .some((p) => p.kind === 'rocket'),
    ).toBe(true);
    run(40); // 15 m at 35 m/s ≈ 26 ticks
    expect(b.state.alive).toBe(false);
    expect(cb.events('kill')[0]).toMatchObject({
      killerId: a.id,
      victimId: b.id,
      weapon: 'rocket',
      headshot: false,
    });
    expect(ca.events('hitConfirm')[0]).toMatchObject({ targetId: b.id, killed: true });
    expect(combat.stats(a.id)).toMatchObject({ shotsFired: 1, shotsHit: 1, kills: 1 });
    expect(mode.getStats(room.match.ctx()).find((s) => s.id === a.id)).toMatchObject({ kills: 1 });
    // The explosion went out once with the ended flag.
    const ended = snaps(ca)
      .flatMap((s) => s.projectiles ?? [])
      .filter((p) => p.kind === 'rocket' && p.ended);
    expect(ended).toHaveLength(1);
  });

  it('a rocket into the floor at your feet takes half the splash: no hit marker, no kill', () => {
    const { a, b, ca, run, place, press, arm } = setup();
    place(a, 0, 10, 0);
    place(b, 15, -15, 0);
    run(2);
    arm(a);
    const before = a.state.shield + a.state.health;
    press(a, Button.Fire, 0, -Math.PI / 2 + 0.01);
    run(10);
    const lost = before - (a.state.shield + a.state.health);
    expect(a.state.alive).toBe(true);
    expect(lost).toBe(ROCKET.maxDamage * ROCKET.selfDamageMult);
    expect(ca.events('hitConfirm')).toHaveLength(0);
    expect(b.state.shield + b.state.health).toBe(TOTAL_HP);
  });

  it('carries 3 rockets: 1 loaded + 2 spare, reloading between them, then the launcher is gone', () => {
    const { a, b, run, place, press, arm } = setup();
    place(a, 0, 10, 0);
    place(b, 15, -15, 0);
    run(2);
    arm(a);
    let fired = 0;
    for (let i = 0; i < 60 * 9; i++) {
      press(a, i % 4 === 0 ? Button.Fire : 0, Math.PI / 2, 0.6); // up into the open sky, west
      const before = a.state.weapon.shotIndex;
      const holding = a.state.weapon.active === 'special';
      run(1);
      if (holding) fired += a.state.weapon.shotIndex - before;
    }
    expect(fired).toBe(3);
    expect(a.state.weapon.specialAmmo).toBeNull();
    expect(a.state.weapon.active).toBe('primary');
  });
});
