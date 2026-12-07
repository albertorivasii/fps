import { describe, expect, it } from 'vitest';
import desertOutpost from './desert-outpost.json';
import downtownCrossroads from './downtown-crossroads.json';
import type { Lane, MapBrush, MapData, MapLadder, MapSpawn, Vec3 } from './schema';
import { validateMap } from './validate';

const box = (min: Vec3, max: Vec3, material = 'concrete', tags?: string[]): MapBrush => ({
  min,
  max,
  material,
  ...(tags ? { tags } : {}),
});

/** 20 x 20 m floor at y = 0, closed by 6 m walls, 12 spawns spread over 3 lanes. */
function baseMap(half = 10, length = 10): MapData {
  const spawns: MapSpawn[] = [];
  const xs = [-0.6, -0.2, 0.2, 0.6].map((f) => f * half);
  const zs = [-0.6, 0, 0.6].map((f) => f * length);
  for (const x of xs)
    for (const z of zs) {
      const lane: Lane = x < -half / 3 ? 'long' : x > half / 3 ? 'short' : 'medium';
      spawns.push({ pos: [x, 0, z], yaw: 0, lane });
    }
  return {
    id: 'test',
    name: 'Test',
    bounds: { min: [-half, -1, -length], max: [half, 10, length] },
    environment: {
      hdri: 'x',
      sun: { dir: [0, -1, 0], intensity: 1 },
      fog: { color: '#fff', near: 1, far: 2 },
    },
    brushes: [
      box([-half, -1, -length], [half, 0, length], 'sand', ['floor']),
      box([-half, 0, -length], [-half + 0.5, 6, length], 'adobe_wall', ['wall']),
      box([half - 0.5, 0, -length], [half, 6, length], 'adobe_wall', ['wall']),
      box([-half, 0, -length], [half, 6, -length + 0.5], 'adobe_wall', ['wall']),
      box([-half, 0, length - 0.5], [half, 6, length], 'adobe_wall', ['wall']),
    ],
    ramps: [],
    ladders: [],
    props: [],
    spawns,
    lanes: { long: 'x<-3', medium: '-3<=x<=3', short: 'x>3' },
  };
}

/** A 4 x 4 m platform at 3.5 m centered on (cx, cz), on a solid block. */
function withPlatform(map: MapData, cx = 0, cz = -3): MapData {
  map.brushes.push(box([cx - 2, 0, cz - 2], [cx + 2, 3.5, cz + 2], 'adobe_wall', ['platform']));
  return map;
}
const ladderSouth = (cx = 0, cz = -3): MapLadder => ({
  base: [cx, 0, cz + 2],
  height: 3.5,
  facing: '-z',
});
const ladderEast = (cx = 0, cz = -3): MapLadder => ({
  base: [cx + 2, 0, cz],
  height: 3.5,
  facing: '-x',
});

// spawns that would sit inside the default platform block are moved out of the way
function clearSpawns(map: MapData, x0: number, z0: number, x1: number, z1: number): MapData {
  map.spawns = map.spawns.map((s) =>
    s.pos[0] > x0 - 1 && s.pos[0] < x1 + 1 && s.pos[2] > z0 - 1 && s.pos[2] < z1 + 1
      ? { ...s, pos: [s.pos[0], 0, z1 + 4] as Vec3 }
      : s,
  );
  return map;
}

describe('validateMap: basics', () => {
  it('accepts a simple closed map', () => {
    const v = validateMap(baseMap());
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.stats.spawns).toBe(12);
    expect(v.stats.spawnsPerLane).toEqual({ long: 3, medium: 6, short: 3 });
    expect(v.stats.walkableArea).toBeGreaterThan(250);
    expect(v.stats.platformArea).toBe(0);
  });

  it('requires at least 12 spawns', () => {
    const m = baseMap();
    m.spawns = m.spawns.slice(0, 11);
    expect(validateMap(m).errors.join('\n')).toMatch(/only 11 spawns/);
  });

  it('flags brushes with min >= max', () => {
    const m = baseMap();
    m.brushes.push(box([1, 0, 1], [1, 1, 2]));
    expect(validateMap(m).errors.join('\n')).toMatch(/brush #5: min must be < max on axis x/);
  });

  it('requires all three lane descriptions', () => {
    const m = baseMap();
    m.lanes = { long: 'x<-3', medium: '', short: 'x>3' };
    expect(validateMap(m).errors.join('\n')).toMatch(/lanes\.medium is missing/);
  });

  it('requires spawns in every lane', () => {
    const m = baseMap();
    m.spawns = m.spawns.map((s) => ({ ...s, lane: s.lane === 'short' ? 'medium' : s.lane }));
    expect(validateMap(m).errors.join('\n')).toMatch(/no spawn in the short lane/);
  });
});

describe('validateMap: spawns', () => {
  it('rejects a spawn that is not on a surface', () => {
    const m = baseMap();
    m.spawns[0] = { ...m.spawns[0]!, pos: [m.spawns[0]!.pos[0], 0.3, m.spawns[0]!.pos[2]] };
    expect(validateMap(m).errors.join('\n')).toMatch(/spawn #0 .*not standing on a brush top/);
  });

  it('accepts a spawn within 0.05 m of the surface', () => {
    const m = baseMap();
    m.spawns[0] = { ...m.spawns[0]!, pos: [m.spawns[0]!.pos[0], 0.04, m.spawns[0]!.pos[2]] };
    expect(validateMap(m).errors).toEqual([]);
  });

  it('rejects a spawn whose capsule overlaps a brush', () => {
    const m = baseMap();
    const [x, , z] = m.spawns[4]!.pos;
    m.brushes.push(box([x + 0.2, 0, z - 0.5], [x + 1.2, 1, z + 0.5], 'wood_crate'));
    expect(validateMap(m).errors.join('\n')).toMatch(/spawn #4 .*capsule intersects brush #5/);
  });

  it('rejects a spawn outside the bounds', () => {
    const m = baseMap();
    m.spawns[0] = { ...m.spawns[0]!, pos: [30, 0, 0] };
    expect(validateMap(m).errors.join('\n')).toMatch(/spawn #0 .*outside the bounds/);
  });

  it('accepts a spawn on a ramp', () => {
    const m = baseMap();
    m.ramps.push({ from: [-1, 0, 2], to: [-1, 1, 6], width: 2, material: 'concrete' });
    m.brushes.push(box([-2, 0, 6], [0, 1, 9.5], 'concrete'));
    m.spawns[1] = { ...m.spawns[1]!, pos: [-1, 0.5, 4] };
    // the spawn at (-2, 0, 6) is now inside the step; move it
    m.spawns = m.spawns.map((s) =>
      s.pos[0] === -2 && s.pos[2] === 6 ? { ...s, pos: [-4, 0, 3] } : s,
    );
    expect(validateMap(m).errors).toEqual([]);
  });

  it('rejects a spawn sealed in a room', () => {
    const m = baseMap();
    // 3 x 3 room with 3 m walls around spawn #0 at (-6, 0, -6)
    m.brushes.push(
      box([-8, 0, -8], [-4, 3, -7.6]),
      box([-8, 0, -4.4], [-4, 3, -4]),
      box([-8, 0, -7.6], [-7.6, 3, -4.4]),
      box([-4.4, 0, -7.6], [-4, 3, -4.4]),
    );
    expect(validateMap(m).errors.join('\n')).toMatch(/spawn #\d+: not connected/);
  });
});

describe('validateMap: weapon pickups', () => {
  // 60 x 60 m: spawns sit at x = ±18, ±6 and z = ±18, 0, so (0, 0, 9) is 10.8 m from the nearest.
  const big = (): MapData => baseMap(30, 30);
  const withPickup = (pos: Vec3, map = big()): MapData => {
    map.weaponPickups = [{ weapon: 'rocket', pos }];
    return map;
  };

  it('a map without the field has none and is still valid', () => {
    const v = validateMap(big());
    expect(v.errors).toEqual([]);
    expect(v.stats.weaponPickups).toBe(0);
  });

  it('accepts one on open ground away from every spawn', () => {
    const v = validateMap(withPickup([0, 0, 9]));
    expect(v.errors).toEqual([]);
    expect(v.stats.weaponPickups).toBe(1);
  });

  it('rejects one outside the bounds', () => {
    const v = validateMap(withPickup([0, 0, 31]));
    expect(v.errors.some((e) => /weapon pickup #0.*outside the bounds/.test(e))).toBe(true);
  });

  it('rejects one floating above or sunk below the walking surface', () => {
    for (const y of [0.5, -0.5]) {
      const v = validateMap(withPickup([0, y, 9]));
      expect(v.errors.some((e) => /weapon pickup #0.*not on a brush top or ramp/.test(e))).toBe(
        true,
      );
    }
  });

  it('rejects one inside a brush, or with no room to stand next to one', () => {
    const inside = withPickup([0, 0, 9]);
    inside.brushes.push(box([-1, 0, 8], [1, 2, 10], 'wood_crate', ['cover']));
    expect(validateMap(inside).errors.some((e) => /weapon pickup #0.*brush #5/.test(e))).toBe(true);
    const hugging = withPickup([0, 0, 9]);
    hugging.brushes.push(box([0.1, 0, 8], [2, 2, 10], 'wood_crate', ['cover']));
    expect(validateMap(hugging).errors.some((e) => /weapon pickup #0.*brush #5/.test(e))).toBe(
      true,
    );
  });

  it('rejects one on top of a crate nobody can stand under a ceiling on', () => {
    const map = withPickup([0, 1, 9]);
    map.brushes.push(box([-1, 0, 8], [1, 1, 10], 'wood_crate', ['cover']));
    map.brushes.push(box([-1, 2, 8], [1, 2.5, 10], 'concrete', ['cover']));
    expect(validateMap(map).errors.some((e) => /weapon pickup #0/.test(e))).toBe(true);
  });

  it('rejects one closer than 8 m to a player spawn', () => {
    const v = validateMap(withPickup([6, 0, 5])); // 5 m from the spawn at (6, 0, 0)
    const err = v.errors.find((e) => /weapon pickup #0.*from spawn/.test(e));
    expect(err).toMatch(/5 m from spawn #\d+ \(need ≥ 8 m/);
  });

  it('rejects one that cannot be reached on foot', () => {
    // A pit-free sealed room around the pickup.
    const map = withPickup([0, 0, 9]);
    map.brushes.push(
      box([-2, 0, 7], [2, 4, 7.3], 'adobe_wall', ['wall']),
      box([-2, 0, 10.7], [2, 4, 11], 'adobe_wall', ['wall']),
      box([-2, 0, 7], [-1.7, 4, 11], 'adobe_wall', ['wall']),
      box([1.7, 0, 7], [2, 4, 11], 'adobe_wall', ['wall']),
    );
    expect(validateMap(map).errors.some((e) => /weapon pickup #0.*not reachable/.test(e))).toBe(
      true,
    );
  });

  it('rejects an unknown weapon, a bad position, a non-array, and more than 8 pickups', () => {
    const unknown = withPickup([0, 0, 9]);
    (unknown.weaponPickups![0] as { weapon: string }).weapon = 'shotgun'; // s13: a class now, no longer a pickup
    expect(validateMap(unknown).errors.some((e) => /unknown weapon "shotgun"/.test(e))).toBe(true);
    const bad = big();
    bad.weaponPickups = [{ weapon: 'rocket', pos: [0, Number.NaN, 9] }];
    expect(validateMap(bad).errors.some((e) => /weapon pickup #0: bad pos/.test(e))).toBe(true);
    const notArray = big();
    (notArray as unknown as { weaponPickups: unknown }).weaponPickups = { weapon: 'rocket' };
    expect(validateMap(notArray).errors).toContain('weaponPickups must be an array');
    const many = big();
    many.weaponPickups = Array.from({ length: 9 }, () => ({
      weapon: 'rocket' as const,
      pos: [0, 0, 9] as Vec3,
    }));
    expect(validateMap(many).errors.some((e) => /9 weapon pickups \(at most 8\)/.test(e))).toBe(
      true,
    );
  });
});

describe('validateMap: perimeter', () => {
  it('flags a missing perimeter wall', () => {
    const m = baseMap();
    m.brushes.splice(2, 1); // east wall
    const errs = validateMap(m).errors.join('\n');
    expect(errs).toMatch(/perimeter leak/);
    expect(errs).toMatch(/perimeter is not closed/);
  });

  it('flags a perimeter wall that is too low', () => {
    const m = baseMap();
    m.brushes[3] = box([-10, 0, -10], [10, 4, -9.5], 'adobe_wall', ['wall']);
    expect(validateMap(m).errors.join('\n')).toMatch(/perimeter is not closed by walls ≥ 6 m/);
  });

  it('flags a crate stack that lets players climb out', () => {
    const m = baseMap();
    m.brushes[3] = box([-10, 0, -10], [10, 2.5, -9.5], 'adobe_wall', ['wall']); // 2.5 m wall, also < 6 m
    m.brushes.push(box([0, 0, -9.5], [1.5, 1.2, -8], 'wood_crate'));
    expect(validateMap(m).errors.join('\n')).toMatch(/perimeter leak/);
  });
});

describe('validateMap: platforms', () => {
  it('accepts a platform with two ladders', () => {
    const m = clearSpawns(withPlatform(baseMap()), -2, -5, 2, -1);
    m.ladders.push(ladderSouth(), ladderEast());
    const v = validateMap(m);
    expect(v.errors).toEqual([]);
    expect(v.warnings).toEqual([expect.stringMatching(/platform share/)]);
    expect(v.stats.platforms).toEqual([expect.objectContaining({ reachable: true, ladders: 2 })]);
    expect(v.stats.platformArea).toBeGreaterThan(10);
    expect(v.stats.platformShare).toBeGreaterThan(0);
  });

  it('rejects a platform with no way up', () => {
    const m = clearSpawns(withPlatform(baseMap()), -2, -5, 2, -1);
    expect(validateMap(m).errors.join('\n')).toMatch(/platform brush #5 .*not reachable/);
  });

  it('warns when a platform has only one ladder', () => {
    const m = clearSpawns(withPlatform(baseMap()), -2, -5, 2, -1);
    m.ladders.push(ladderSouth());
    const v = validateMap(m);
    expect(v.errors).toEqual([]);
    expect(v.warnings.join('\n')).toMatch(/platform brush #5: only one way up \(ladder #0\)/);
  });

  it('accepts a ladder + crate-stack mantle chain (1.2 → 2.4 → 3.5)', () => {
    const m = clearSpawns(withPlatform(baseMap()), -2, -5, 2, -1);
    m.ladders.push(ladderSouth());
    m.brushes.push(
      box([-3.4, 0, -4], [-2, 2.4, -2.6], 'wood_crate'),
      box([-4.8, 0, -4], [-3.4, 1.2, -2.6], 'wood_crate'),
    );
    m.spawns = m.spawns.map((s) =>
      s.pos[0] === -6 && s.pos[2] === -6 ? { ...s, pos: [-6, 0, -8] } : s,
    );
    const v = validateMap(m);
    expect(v.errors).toEqual([]);
    expect(v.warnings.join('\n')).not.toMatch(/only one way up/);
  });

  it('rejects a crate chain with a step taller than 1.6 m', () => {
    const m = clearSpawns(withPlatform(baseMap()), -2, -5, 2, -1);
    m.brushes.push(box([-3.4, 0, -4], [-2, 1.8, -2.6], 'wood_crate'));
    expect(validateMap(m).errors.join('\n')).toMatch(/platform brush #5 .*not reachable/);
  });

  it('rejects a ladder that does not reach the platform top', () => {
    const m = clearSpawns(withPlatform(baseMap()), -2, -5, 2, -1);
    m.ladders.push({ ...ladderSouth(), height: 2.8 });
    const errs = validateMap(m).errors.join('\n');
    expect(errs).toMatch(/ladder #0 .*top \(2\.8 m\) is not within 0\.3 m/);
    expect(errs).toMatch(/platform brush #5 .*not reachable/);
  });

  it('rejects a ladder whose base is in the air', () => {
    const m = clearSpawns(withPlatform(baseMap()), -2, -5, 2, -1);
    m.ladders.push({ base: [0, 1, -1], height: 2.5, facing: '-z' });
    expect(validateMap(m).errors.join('\n')).toMatch(
      /ladder #0 .*base is not on a walkable surface/,
    );
  });

  it('rejects a ladder with a blocked climbing column', () => {
    const m = clearSpawns(withPlatform(baseMap()), -2, -5, 2, -1);
    m.ladders.push(ladderSouth(), ladderEast());
    m.brushes.push(box([-1, 2, -1], [1, 2.2, 0], 'rusted_metal')); // a shelf over the ladder
    expect(validateMap(m).errors.join('\n')).toMatch(/ladder #0 .*climbing column is blocked/);
  });

  it('treats a roof split around a hatch as one platform', () => {
    const m = clearSpawns(baseMap(), -3, -6, 3, 0);
    // 6 x 6 hut with a door, roof at 3.5 split around a hatch, interior ladder on the north wall
    m.brushes.push(
      box([-3, 0, -6], [3, 3.2, -5.6]),
      box([-3, 0, -0.4], [-0.7, 3.2, 0]),
      box([0.7, 0, -0.4], [3, 3.2, 0]),
      box([-0.7, 2.4, -0.4], [0.7, 3.2, 0]),
      box([-3, 0, -5.6], [-2.6, 3.2, -0.4]),
      box([2.6, 0, -5.6], [3, 3.2, -0.4]),
      box([-3, 3.2, -6], [-0.6, 3.5, 0], 'adobe_wall', ['platform']),
      box([0.6, 3.2, -6], [3, 3.5, 0], 'adobe_wall', ['platform']),
      box([-0.6, 3.2, -4.4], [0.6, 3.5, 0], 'adobe_wall', ['platform']),
    );
    m.ladders.push(
      { base: [0, 0, -5.6], height: 3.5, facing: '-z' },
      { base: [3, 0, -3], height: 3.5, facing: '-x' },
    );
    const v = validateMap(m);
    expect(v.errors).toEqual([]);
    expect(v.warnings.join('\n')).not.toMatch(/no ladder|only one way/);
    expect(v.stats.platforms).toHaveLength(1);
    expect(v.stats.platforms[0]!.ladders).toBe(2);
  });
});

describe('validateMap: stats', () => {
  it('warns when the farthest spawns are more than 12 s apart', () => {
    const m = baseMap(10, 60); // 20 x 120 m, spawns 72 m apart
    const v = validateMap(m);
    expect(v.errors).toEqual([]);
    expect(v.stats.maxSpawnDistance).toBeGreaterThan(66);
    expect(v.stats.maxSpawnWalkSeconds).toBeCloseTo(v.stats.maxSpawnDistance / 5.5, 1);
    expect(v.warnings.join('\n')).toMatch(/farthest spawns .* target ≤ 12 s/);
  });

  it('reports the ground/platform split', () => {
    const m = clearSpawns(withPlatform(baseMap()), -2, -5, 2, -1);
    m.ladders.push(ladderSouth(), ladderEast());
    const { stats } = validateMap(m);
    expect(stats.walkableArea).toBe(stats.groundArea + stats.platformArea);
    expect(stats.platformShare).toBeCloseTo(stats.platformArea / stats.walkableArea, 1);
  });
});

describe('desert-outpost.json', () => {
  const v = validateMap(desertOutpost as unknown as MapData);

  it('passes with no errors', () => {
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
  });

  it('meets the doc 10 targets', () => {
    expect(v.stats.spawns).toBeGreaterThanOrEqual(12);
    expect(v.stats.spawns).toBeLessThanOrEqual(16);
    expect(v.stats.platformShare).toBeGreaterThanOrEqual(0.15);
    expect(v.stats.platformShare).toBeLessThanOrEqual(0.35);
    expect(v.stats.maxSpawnWalkSeconds).toBeLessThanOrEqual(12);
    expect(v.stats.platforms.every((p) => p.reachable && p.ladders >= 1)).toBe(true);
    expect(v.warnings).toEqual([]);
  });
});

describe('downtown-crossroads.json', () => {
  const map = downtownCrossroads as unknown as MapData;
  const v = validateMap(map);

  it('passes with no errors', () => {
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
  });

  it('meets the doc 10 targets', () => {
    expect(v.stats.spawns).toBeGreaterThanOrEqual(12);
    expect(v.stats.spawns).toBeLessThanOrEqual(16);
    expect(Math.min(...Object.values(v.stats.spawnsPerLane))).toBeGreaterThanOrEqual(4);
    expect(v.stats.platformShare).toBeGreaterThanOrEqual(0.2);
    expect(v.stats.platformShare).toBeLessThanOrEqual(0.3);
    expect(v.stats.maxSpawnWalkSeconds).toBeLessThanOrEqual(12);
    expect(v.stats.platforms.every((p) => p.reachable && p.ladders >= 2)).toBe(true);
    expect(v.warnings).toEqual([]);
  });

  it('has spawns at both ends of every lane', () => {
    for (const lane of ['long', 'medium', 'short'] as const) {
      const zs = map.spawns.filter((s) => s.lane === lane).map((s) => s.pos[2]);
      expect(Math.min(...zs), lane).toBeLessThan(-10);
      expect(Math.max(...zs), lane).toBeGreaterThan(10);
    }
  });

  it('uses only the agreed material ids and the overcast environment', () => {
    const agreed = new Set([
      'asphalt',
      'asphalt_wet',
      'sidewalk',
      'brick',
      'storefront_glass',
      'metal',
      'plaster',
      'taxi_yellow',
      'barrier_orange',
      'concrete',
      'rusted_metal',
      'wood',
      'wood_crate',
    ]);
    const used = new Set([...map.brushes, ...map.ramps].map((b) => b.material));
    expect([...used].filter((m) => !agreed.has(m))).toEqual([]);
    expect(map.environment.hdri).toBe('overcast_city');
  });
});
