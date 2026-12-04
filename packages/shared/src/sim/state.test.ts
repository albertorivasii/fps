import { describe, expect, it } from 'vitest';
import { clonePlayerState, createPlayerState, heldWeapon, spawnPlayer } from './state';
import { TOTAL_HP } from '../config';
import { maps } from '../maps';

describe('player state factories', () => {
  it('spawns with full HP and the doc 09 loadout', () => {
    const p = spawnPlayer(createPlayerState(1, 'smg'), { x: 1, y: 0, z: 2 }, 0, 60);
    expect(p.alive).toBe(true);
    expect(p.health + p.shield).toBe(TOTAL_HP);
    expect(p.weapon.primaryAmmo).toEqual({ mag: 32, reserve: 96 });
    expect(p.weapon.pistolAmmo).toEqual({ mag: 12, reserve: 36 });
    expect(heldWeapon(p)).toBe('smg');
    p.weapon.active = 'pistol';
    expect(heldWeapon(p)).toBe('pistol');
  });

  it('clones deeply', () => {
    const a = spawnPlayer(createPlayerState(2, 'ar'), { x: 0, y: 0, z: 0 }, 0, 0);
    const b = clonePlayerState(a);
    b.pos.x = 5;
    b.weapon.primaryAmmo.mag = 0;
    expect(a.pos.x).toBe(0);
    expect(a.weapon.primaryAmmo.mag).toBe(30);
    expect(b).not.toEqual(a);
  });
});

describe('map registry', () => {
  it('loads test-box', () => {
    const m = maps['test-box'];
    expect(m.id).toBe('test-box');
    expect(m.spawns).toHaveLength(4);
    expect(m.ladders[0]?.height).toBe(3.5);
  });
});
