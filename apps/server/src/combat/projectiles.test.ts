// Thrown projectile physics on test-box (doc 08 "Throwables").
import { beforeAll, describe, expect, it } from 'vitest';
import {
  GRENADE,
  KNIFE,
  createPhysicsWorld,
  createPlayerState,
  getMap,
  initPhysics,
  spawnPlayer,
} from '@game/shared';
import type { PhysicsWorld, PlayerState, V3 } from '@game/shared';
import {
  GRENADE_FUSE_TICKS,
  GRENADE_MAX_FLIGHT_TICKS,
  KNIFE_STUCK_TICKS,
  ProjectileManager,
  blastDamage,
  blastHits,
} from './projectiles';
import type { ProjectileEvent } from './projectiles';

let world: PhysicsWorld;
beforeAll(async () => {
  await initPhysics();
  world = createPhysicsWorld(getMap('test-box')!);
});

/** A living player with feet at `pos`, looking along `yaw` (0 = -z, -PI/2 = +x). */
function player(id: number, pos: V3, yaw = 0, pitch = 0): PlayerState {
  const s = spawnPlayer(createPlayerState(id, 'ar'), pos, yaw, 0);
  s.pos = { ...pos };
  s.pitch = pitch;
  return s;
}

/** Runs ticks [from, to) and returns every event with its tick. */
function run(
  m: ProjectileManager,
  players: PlayerState[],
  from: number,
  to: number,
  each?: (t: number) => void,
): { tick: number; ev: ProjectileEvent }[] {
  const out: { tick: number; ev: ProjectileEvent }[] = [];
  for (let t = from; t < to; t++) {
    each?.(t);
    for (const ev of m.update(world, players, t)) out.push({ tick: t, ev });
  }
  return out;
}

describe('sticky grenade', () => {
  it('sticks to the first wall it touches and explodes GRENADE.fuseSec later', () => {
    const a = player(1, { x: 15, y: 0, z: 0 }, -Math.PI / 2);
    const m = new ProjectileManager();
    const g = m.spawn(a, 'grenade', 0);
    let stuckAt = -1;
    const evs = run(m, [a], 0, 200, (t) => {
      if (stuckAt < 0 && g.stuck) stuckAt = t - 1;
    });
    expect(g.stuck).toEqual({ to: 'world' });
    // The +x wall's face is at x = 19.5; it rests just off it, a little below the eye.
    expect(g.pos.x).toBeCloseTo(19.45, 2);
    expect(g.pos.y).toBeGreaterThan(1);
    expect(g.pos.y).toBeLessThan(1.65);
    expect(stuckAt).toBeGreaterThan(10);
    expect(stuckAt).toBeLessThan(20);
    expect(evs).toHaveLength(1);
    expect(evs[0]!.ev.type).toBe('explode');
    expect(evs[0]!.tick).toBe(stuckAt + GRENADE_FUSE_TICKS);
    expect(GRENADE_FUSE_TICKS).toBe(96);
  });

  it('sticks to a player at the hit point, follows them, and always kills them', () => {
    const a = player(1, { x: 0, y: 0, z: 10 }, 0);
    const b = player(2, { x: 0, y: 0, z: 5 });
    const m = new ProjectileManager();
    const g = m.spawn(a, 'grenade', 0);
    run(m, [a, b], 0, 30);
    expect(g.stuck).toMatchObject({ to: 'player', id: 2 });
    const before = { ...g.pos };
    expect(before.y).toBeGreaterThan(0.5);
    expect(before.z).toBeGreaterThan(5);
    // B runs 3 m away: the grenade goes with them, at the same spot on the body.
    b.pos = { x: 3, y: 0, z: 2 };
    run(m, [a, b], 30, 31);
    expect(g.pos.x - before.x).toBeCloseTo(3, 6);
    expect(g.pos.y).toBeCloseTo(before.y, 6);
    expect(g.pos.z - before.z).toBeCloseTo(-3, 6);
    expect(m.snapshot()[0]).toMatchObject({ stuck: true, stuckTo: 2, ended: false });

    const evs = run(m, [a, b], 31, 200);
    expect(evs).toHaveLength(1);
    const ev = evs[0]!.ev;
    if (ev.type !== 'explode') throw new Error('expected an explosion');
    expect(ev.hits.find((h) => h.id === 2)?.damage).toBe(GRENADE.stuckDamage);
    expect(GRENADE.stuckDamage).toBeGreaterThanOrEqual(150);
    // A is 7 m away: out of range.
    expect(ev.hits.find((h) => h.id === 1)).toBeUndefined();
  });

  it('never sticks to its thrower', () => {
    const a = player(1, { x: 0, y: 0, z: 0 }, 0, -Math.PI / 2 + 0.01);
    const m = new ProjectileManager();
    const g = m.spawn(a, 'grenade', 0);
    run(m, [a], 0, 20);
    expect(g.stuck).toEqual({ to: 'world' }); // the floor under them
    expect(g.pos.y).toBeCloseTo(0.05, 3);
  });

  it('explodes GRENADE.maxFlightSec after the throw if it never touches anything', () => {
    const a = player(1, { x: 0, y: 0, z: 0 });
    const m = new ProjectileManager();
    const g = m.spawn(a, 'grenade', 0);
    g.pos = { x: 0, y: 500, z: 0 };
    g.vel = { x: 0, y: 30, z: 0 };
    const evs = run(m, [a], 0, 400);
    expect(evs).toHaveLength(1);
    expect(evs[0]!.tick).toBe(GRENADE_MAX_FLIGHT_TICKS);
    expect(GRENADE_MAX_FLIGHT_TICKS).toBe(240);
    if (evs[0]!.ev.type === 'explode') expect(evs[0]!.ev.hits).toHaveLength(0);
  });

  it('is sent once more with the ended flag after it explodes, then is gone', () => {
    const a = player(1, { x: 15, y: 0, z: 0 }, -Math.PI / 2);
    const m = new ProjectileManager();
    m.spawn(a, 'grenade', 0);
    for (let t = 0; t < 200 && m.update(world, [a], t).length === 0; t++);
    const snap = m.snapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0]).toMatchObject({ kind: 'grenade', ownerId: 1, ended: true, stuck: true });
    expect(m.snapshot()).toHaveLength(0);
  });
});

describe('blast damage', () => {
  it('is GRENADE.maxDamage to 1.5 m, linear to GRENADE.minDamage at 5 m, none past it', () => {
    expect(blastDamage(0)).toBe(200);
    expect(blastDamage(1.5)).toBe(200);
    expect(blastDamage(3.25)).toBeCloseTo(110, 9);
    expect(blastDamage(5)).toBeCloseTo(20, 9);
    expect(blastDamage(5.01)).toBe(0);
  });

  it('measures to the nearest point of the body and is blocked only when body and head are hidden', () => {
    const center = { x: -13, y: 0.5, z: -5 };
    // Behind the 2.5 m cover wall (x -12..-11, z -8..-2), 4 m away: no damage.
    const hidden = player(2, { x: -9, y: 0, z: -5 });
    // Same side as the blast, 1.2 m away; and 3.25 m away in the open.
    const near = player(3, { x: -14.2, y: 0, z: -5 });
    const mid = player(4, { x: -13, y: 0, z: -1.75 });
    const far = player(5, { x: -13, y: 0, z: 1 });
    const dead = player(6, { x: -13.5, y: 0, z: -5 });
    dead.alive = false;
    const hits = blastHits(world, center, [hidden, near, mid, far, dead], null);
    expect(hits.map((h) => h.id)).toEqual([3, 4]);
    expect(hits[0]!.damage).toBe(200);
    expect(hits[1]!.damage).toBeCloseTo(110, 6);
  });

  it('a wall low enough to see the head over still lets the blast through', () => {
    // The crate at x -6..-4.8, z -1..0.2 is 1.2 m tall: body hidden, head visible.
    const center = { x: -7, y: 1, z: -0.4 };
    const target = player(2, { x: -4.4, y: 0, z: -0.4 });
    const hits = blastHits(world, center, [target], null);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.damage).toBeLessThan(200);
  });
});

describe('throwing knife', () => {
  it('hits the first player in its path (not the thrower) and ends there', () => {
    const a = player(1, { x: 0, y: 0, z: 10 }, 0);
    const b = player(2, { x: 0, y: 0, z: 4 });
    const m = new ProjectileManager();
    const k = m.spawn(a, 'knife', 0);
    const evs = run(m, [a, b], 0, 12);
    expect(evs).toHaveLength(1);
    expect(evs[0]!.ev).toMatchObject({ type: 'knifeHit', ownerId: 1, victimId: 2 });
    expect(evs[0]!.tick).toBeLessThan(12);
    expect(k.endedTick).toBe(evs[0]!.tick);
    expect(m.snapshot()[0]).toMatchObject({ kind: 'knife', ended: true });
    expect(m.live).toHaveLength(0);
  });

  it('flies flatter than a grenade (half gravity)', () => {
    const a = player(1, { x: 0, y: 0, z: 15 }, 0);
    const m = new ProjectileManager();
    const k = m.spawn(a, 'knife', 0);
    const g = m.spawn(a, 'grenade', 0);
    run(m, [a], 0, 15);
    expect(k.pos.y).toBeGreaterThan(g.pos.y);
    expect(KNIFE.gravityMult).toBe(0.5);
  });

  it('sticks in a wall, only its owner takes it back by walking up, and only below the cap', () => {
    const a = player(1, { x: 15, y: 0, z: 0 }, -Math.PI / 2);
    const other = player(2, { x: 0, y: 0, z: 0 });
    const m = new ProjectileManager();
    a.weapon.knives = 0;
    const k = m.spawn(a, 'knife', 0);
    run(m, [a, other], 0, 30);
    expect(k.stuck).toEqual({ to: 'world' });
    // Another player standing on it doesn't take it.
    other.pos = { x: k.pos.x - 0.3, y: 0, z: k.pos.z };
    run(m, [a, other], 30, 40);
    expect(m.live).toHaveLength(1);
    expect(other.weapon.knives).toBe(KNIFE.perLife);
    // The owner just out of reach, then within KNIFE.pickupRadiusM.
    other.pos = { x: 0, y: 0, z: 0 };
    a.pos = { x: k.pos.x - KNIFE.pickupRadiusM - 0.1, y: 0, z: k.pos.z };
    run(m, [a, other], 40, 41);
    expect(m.live).toHaveLength(1);
    // Already carrying the maximum: it stays.
    a.weapon.knives = KNIFE.maxCarried;
    a.pos = { x: k.pos.x - 0.5, y: 0, z: k.pos.z };
    run(m, [a, other], 41, 42);
    expect(m.live).toHaveLength(1);
    a.weapon.knives = 0;
    const evs = run(m, [a, other], 42, 43);
    expect(evs.map((e) => e.ev)).toEqual([{ type: 'knifeReturned', ownerId: 1 }]);
    expect(a.weapon.knives).toBe(1);
    expect(m.live).toHaveLength(0);
  });

  it('a stuck knife disappears after KNIFE.stuckSec', () => {
    const a = player(1, { x: 15, y: 0, z: 0 }, -Math.PI / 2);
    const m = new ProjectileManager();
    const k = m.spawn(a, 'knife', 0);
    a.pos = { x: -15, y: 0, z: 0 };
    let stuckAt = -1;
    run(m, [a], 0, 30, (t) => {
      if (stuckAt < 0 && k.stuck) stuckAt = t - 1;
    });
    run(m, [a], 30, stuckAt + KNIFE_STUCK_TICKS);
    expect(m.live).toHaveLength(1);
    run(m, [a], stuckAt + KNIFE_STUCK_TICKS, stuckAt + KNIFE_STUCK_TICKS + 1);
    expect(m.live).toHaveLength(0);
  });

  it('a player leaving takes their projectiles with them and frees grenades stuck to them', () => {
    const a = player(1, { x: 0, y: 0, z: 10 }, 0);
    const b = player(2, { x: 0, y: 0, z: 5 });
    const m = new ProjectileManager();
    const g = m.spawn(a, 'grenade', 0);
    run(m, [a, b], 0, 30);
    expect(g.stuck).toMatchObject({ to: 'player', id: 2 });
    m.forget(2);
    expect(g.stuck).toEqual({ to: 'world' });
    m.forget(1);
    expect(m.live).toHaveLength(0);
  });
});
