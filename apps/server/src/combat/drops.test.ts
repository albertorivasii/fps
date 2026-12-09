import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  createPlayerState,
  createWorld,
  initPhysics,
  maps,
  spawnPlayer,
  SWAP_TICKS,
} from '@game/shared';
import type { ClassId, PhysicsWorld, PlayerState } from '@game/shared';
import { DROP_DESPAWN_TICKS, DropManager, groundBelow } from './drops';

let world: PhysicsWorld;
beforeAll(async () => {
  await initPhysics();
  world = await createWorld(maps['test-box']);
});

const player = (id: number, cls: ClassId, x = 0, z = 0): PlayerState =>
  spawnPlayer(createPlayerState(id, cls), { x, y: 0, z }, 0, 0);

describe('death drops', () => {
  it('drops the primary with its ammo plus one pistol mag, on the ground', () => {
    const dm = new DropManager();
    const v = player(1, 'smg');
    v.weapon.primaryAmmo = { mag: 10, reserve: 32 };
    v.pos.y = 1.3; // died mid-jump
    const d = dm.dropOnDeath(world, v, 5);
    expect(d).toMatchObject({
      cls: 'smg',
      ammo: { mag: 10, reserve: 32 },
      pistolRounds: 12,
      createdTick: 5,
    });
    expect(d.pos.y).toBeCloseTo(0);
  });

  it('an empty primary still drops with one mag', () => {
    const dm = new DropManager();
    const v = player(1, 'ar');
    v.weapon.primaryAmmo = { mag: 0, reserve: 0 };
    expect(dm.dropOnDeath(world, v, 0).ammo).toEqual({ mag: 30, reserve: 0 });
  });

  it('drops the gun carried this life, not the selected class', () => {
    const dm = new DropManager();
    const v = player(1, 'ar');
    v.weapon.primary = 'sniper';
    expect(dm.dropOnDeath(world, v, 0).cls).toBe('sniper');
  });

  it('caps at 12 drops (oldest removed) and despawns after 30 s', () => {
    const dm = new DropManager();
    for (let i = 0; i < 14; i++) dm.add('ar', { x: i, y: 0, z: 0 }, { mag: 1, reserve: 0 }, 0, i);
    expect(dm.list()).toHaveLength(12);
    expect(dm.list()[0]!.pos.x).toBe(2);
    dm.expire(2 + DROP_DESPAWN_TICKS);
    expect(dm.list()[0]!.pos.x).toBe(3);
    dm.expire(100 + DROP_DESPAWN_TICKS);
    expect(dm.list()).toHaveLength(0);
  });

  it('groundBelow snaps onto the platform when above it', () => {
    expect(groundBelow(world, { x: 10, y: 4, z: 0 }).y).toBeCloseTo(3.5);
  });
});

describe('pickups', () => {
  it('same class: walking over takes ammo up to the reserve cap and the drop disappears when empty', () => {
    const dm = new DropManager();
    dm.add('ar', { x: 0.5, y: 0, z: 0 }, { mag: 20, reserve: 10 }, 12, 0);
    const p = player(1, 'ar');
    p.weapon.primaryAmmo = { mag: 30, reserve: 60 };
    p.weapon.pistolAmmo = { mag: 12, reserve: 36 };
    dm.update([p], 1);
    expect(p.weapon.primaryAmmo.reserve).toBe(90);
    expect(dm.list()).toHaveLength(0);
  });

  it('same class but full: the drop stays', () => {
    const dm = new DropManager();
    dm.add('ar', { x: 0, y: 0, z: 0 }, { mag: 20, reserve: 0 }, 0, 0);
    const p = player(1, 'ar');
    dm.update([p], 1);
    expect(dm.list()).toHaveLength(1);
    expect(p.weapon.primaryAmmo).toEqual({ mag: 30, reserve: 90 });
  });

  it('partial take leaves the rest in the drop', () => {
    const dm = new DropManager();
    dm.add('ar', { x: 0, y: 0, z: 0 }, { mag: 30, reserve: 30 }, 0, 0);
    const p = player(1, 'ar');
    p.weapon.primaryAmmo.reserve = 50;
    dm.update([p], 1);
    expect(p.weapon.primaryAmmo.reserve).toBe(90);
    expect(dm.list()[0]!.ammo).toEqual({ mag: 20, reserve: 0 }); // took 30 reserve + 10 from the mag
  });

  it('any class takes the pistol mag up to the cap', () => {
    const dm = new DropManager();
    dm.add('sniper', { x: 0, y: 0, z: 0 }, { mag: 5, reserve: 0 }, 12, 0);
    const p = player(1, 'smg');
    p.weapon.pistolAmmo.reserve = 30;
    dm.update([p], 1);
    expect(p.weapon.pistolAmmo.reserve).toBe(36);
    expect(dm.list()[0]!.pistolRounds).toBe(6);
  });

  it('s17: a revolver carrier takes the secondary mag as one revolver mag (6 rounds)', () => {
    const dm = new DropManager();
    dm.add('sniper', { x: 0, y: 0, z: 0 }, { mag: 5, reserve: 0 }, 12, 0);
    const p = spawnPlayer(createPlayerState(1, 'smg', 'revolver'), { x: 0, y: 0, z: 0 }, 0, 0);
    p.weapon.pistolAmmo.reserve = 6;
    dm.update([p], 1);
    expect(p.weapon.pistolAmmo.reserve).toBe(12);
    expect(dm.list()[0]!.pistolRounds).toBe(0);
    // Near the cap (18) it takes only what fits and leaves the rest for someone else.
    dm.add('ar', { x: 0, y: 0, z: 0 }, { mag: 30, reserve: 0 }, 12, 0);
    p.weapon.pistolAmmo.reserve = 16;
    dm.update([p], 2);
    expect(p.weapon.pistolAmmo.reserve).toBe(18);
    expect(dm.list().find((d) => d.cls === 'ar')!.pistolRounds).toBe(8);
  });

  it('out of range: nothing happens', () => {
    const dm = new DropManager();
    dm.add('ar', { x: 1.5, y: 0, z: 0 }, { mag: 30, reserve: 0 }, 12, 0);
    const p = player(1, 'ar');
    p.weapon.primaryAmmo.reserve = 0;
    dm.update([p], 1);
    expect(p.weapon.primaryAmmo.reserve).toBe(0);
  });

  it('different class: holding E for 18 ticks swaps primaries and leaves ours behind', () => {
    const dm = new DropManager();
    dm.add('sniper', { x: 0, y: 0, z: 0 }, { mag: 3, reserve: 5 }, 0, 0);
    const p = player(1, 'ar');
    p.weapon.primaryAmmo = { mag: 17, reserve: 60 };
    p.prevButtons = Button.Interact;
    for (let t = 1; t < 18; t++) dm.update([p], t);
    expect(p.weapon.primary).toBe('ar');
    const ev = dm.update([p], 18);
    expect(ev.swapped).toEqual([{ playerId: 1, from: 'ar', to: 'sniper' }]);
    expect(p.weapon.primary).toBe('sniper');
    expect(p.weapon.primaryAmmo).toEqual({ mag: 3, reserve: 5 });
    expect(p.weapon.active).toBe('primary');
    expect(p.weapon.swapEndTick).toBe(18 + SWAP_TICKS);
    expect(p.cls).toBe('ar'); // respawn uses the selected class (this life only)
    expect(dm.list()).toHaveLength(1);
    expect(dm.list()[0]).toMatchObject({ cls: 'ar', ammo: { mag: 17, reserve: 60 } });
    // Still holding E on our old gun: no instant swap back.
    for (let t = 19; t < 30; t++) dm.update([p], t);
    expect(p.weapon.primary).toBe('sniper');
  });

  it('releasing E resets the hold', () => {
    const dm = new DropManager();
    dm.add('smg', { x: 0, y: 0, z: 0 }, { mag: 3, reserve: 0 }, 0, 0);
    const p = player(1, 'ar');
    for (let t = 1; t < 30; t++) {
      p.prevButtons = t % 10 === 0 ? 0 : Button.Interact;
      dm.update([p], t);
    }
    expect(p.weapon.primary).toBe('ar');
  });

  it('dead players pick up nothing', () => {
    const dm = new DropManager();
    dm.add('ar', { x: 0, y: 0, z: 0 }, { mag: 30, reserve: 0 }, 12, 0);
    const p = player(1, 'ar');
    p.weapon.primaryAmmo.reserve = 0;
    p.alive = false;
    dm.update([p], 1);
    expect(p.weapon.primaryAmmo.reserve).toBe(0);
  });
});
