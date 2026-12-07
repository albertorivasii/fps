// Health packs on each map (doc 09, D169): one per lane, valid, standing room, away from spawns.
import { beforeAll, describe, expect, it } from 'vitest';
import { HEALTH, HEALTH_PACKS } from '../config';
import { capsuleBlocked, createPlayerState, createWorld, healPlayer, initPhysics } from '../sim';
import { maps } from './index';
import { MAP_RULES, validateMap } from './validate';
import type { MapData } from './schema';

beforeAll(() => initPhysics());

const PLAYABLE = ['desert-outpost', 'downtown-crossroads', 'drydock'] as const;

/** Lane of `x` from the map's `lanes` rules ("x<-15", "-15<=x<=12", "x>12"). */
function laneOf(map: MapData, x: number): string | undefined {
  for (const [lane, rule] of Object.entries(map.lanes)) {
    const lt = /^x<(-?[\d.]+)$/.exec(rule);
    const gt = /^x>(-?[\d.]+)$/.exec(rule);
    const between = /^(-?[\d.]+)<=x<=(-?[\d.]+)$/.exec(rule);
    if (lt && x < Number(lt[1])) return lane;
    if (gt && x > Number(gt[1])) return lane;
    if (between && x >= Number(between[1]) && x <= Number(between[2])) return lane;
  }
  return undefined;
}

describe.each(PLAYABLE)('health packs on %s', (id) => {
  const map = maps[id];
  const packs = map.healthPacks ?? [];

  it('has one pack per lane and the map still validates', () => {
    expect(packs).toHaveLength(3);
    expect(new Set(packs.map((p) => laneOf(map, p.pos[0])))).toEqual(
      new Set(['long', 'medium', 'short']),
    );
    const v = validateMap(map);
    expect(v.errors).toEqual([]);
    expect(v.stats.healthPacks).toBe(3);
  }, 30_000);

  it('keeps away from spawns and the Super Shotgun pad, and a player fits on each', async () => {
    const w = await createWorld(map);
    for (const p of packs) {
      const [x, y, z] = p.pos;
      const nearest = Math.min(...map.spawns.map((s) => Math.hypot(s.pos[0] - x, s.pos[2] - z)));
      expect(nearest).toBeGreaterThanOrEqual(MAP_RULES.healthPackMinSpawnDistance);
      for (const g of map.weaponPickups ?? [])
        expect(Math.hypot(g.pos[0] - x, g.pos[2] - z)).toBeGreaterThanOrEqual(10);
      expect(capsuleBlocked(w, { x, y: y + 0.02, z }, 'stand')).toBe(false);
    }
  });
});

describe('validator', () => {
  it('rejects a health pack next to a spawn, and too many packs', () => {
    const base = maps['desert-outpost'];
    const s = base.spawns[0]!.pos;
    const near = validateMap({ ...base, healthPacks: [{ pos: [s[0] + 1, s[1], s[2]] }] });
    expect(near.errors.some((e) => e.includes('health pack #0') && e.includes('from spawn'))).toBe(
      true,
    );
    const many = validateMap({
      ...base,
      healthPacks: Array.from({ length: HEALTH_PACKS.maxPerMap + 1 }, () => ({
        pos: base.healthPacks![0]!.pos,
      })),
    });
    expect(many.errors.some((e) => e.includes('health packs (at most'))).toBe(true);
  }, 30_000);
});

describe('healPlayer', () => {
  it('adds health up to the max, and does nothing when full or dead', () => {
    const p = createPlayerState(1, 'ar');
    p.alive = true;
    p.health = 30;
    expect(healPlayer(p, HEALTH_PACKS.heal)).toBe(50);
    expect(p.health).toBe(80);
    expect(healPlayer(p, HEALTH_PACKS.heal)).toBe(20);
    expect(p.health).toBe(HEALTH.maxHealth);
    expect(healPlayer(p, HEALTH_PACKS.heal)).toBe(0);
    p.alive = false;
    p.health = 10;
    expect(healPlayer(p, HEALTH_PACKS.heal)).toBe(0);
  });
});
