// Ground scatter (D131) is render-only clutter: it stays low, inside the map, out of every brush, and only
// on full detail.
import { describe, expect, it } from 'vitest';
import { maps } from '@game/shared';
import { buildMap } from './mapBuilder';
import { Solids } from './mapDetail';
import { PAPER_MATERIAL, VEGETATION_MATERIAL, themeFor } from './scatter';

const PLAYABLE = Object.values(maps).filter((m) => m.id !== 'test-box');

describe('ground scatter', () => {
  it('picks clutter by floor material, and leaves decks and interiors clean', () => {
    expect(themeFor('sand')?.grit).toBe('rock');
    expect(themeFor('asphalt_wet')?.paper).toBeGreaterThan(0);
    expect(themeFor('concrete_wet')).not.toBeNull();
    expect(themeFor('wood')).toBeNull();
    expect(themeFor('steel_grating')).toBeNull();
  });

  it.each(PLAYABLE.map((m) => [m.id, m] as const))(
    '%s: weeds and litter lie on open floor, low, inside the bounds',
    (_id, map) => {
      const built = buildMap(map);
      const solids = new Solids(map.brushes);
      const floors = map.brushes.filter((b) => b.tags?.includes('floor'));
      let checked = 0;
      for (const name of [VEGETATION_MATERIAL, PAPER_MATERIAL]) {
        const mesh = built.meshes.get(name);
        if (!mesh) continue;
        const p = mesh.geometry.getAttribute('position');
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i),
            y = p.getY(i),
            z = p.getZ(i);
          expect(x).toBeGreaterThanOrEqual(map.bounds.min[0] - 0.5);
          expect(x).toBeLessThanOrEqual(map.bounds.max[0] + 0.5);
          expect(z).toBeGreaterThanOrEqual(map.bounds.min[2] - 0.5);
          expect(z).toBeLessThanOrEqual(map.bounds.max[2] + 0.5);
          // At most 0.3 m above some floor (D116's limit for free-standing clutter).
          const top = Math.max(
            ...floors
              .filter((f) => x >= f.min[0] - 0.5 && x <= f.max[0] + 0.5)
              .filter((f) => z >= f.min[2] - 0.5 && z <= f.max[2] + 0.5)
              .map((f) => f.max[1]),
          );
          expect(y - top).toBeLessThanOrEqual(0.3);
          checked++;
        }
        // Every blade root (a vertex on a floor top) is on open ground, not inside a brush.
        const tops = new Set(floors.map((f) => f.max[1]));
        for (let i = 0; i < p.count; i++)
          if (tops.has(p.getY(i)))
            expect(solids.inside(p.getX(i), p.getY(i) + 0.05, p.getZ(i))).toBe(false);
      }
      expect(checked).toBeGreaterThan(0);
      built.dispose();
    },
  );

  it.each(PLAYABLE.map((m) => [m.id, m] as const))(
    '%s: adds a few thousand triangles on full detail and nothing on Low',
    (_id, map) => {
      const full = buildMap(map);
      const bare = buildMap(map, undefined, { scatter: false });
      const low = buildMap(map, undefined, { detail: 'low' });
      const added = full.stats.triangles - bare.stats.triangles;
      expect(added).toBeGreaterThan(1000);
      expect(added).toBeLessThan(15_000);
      expect(full.stats.drawCalls - bare.stats.drawCalls).toBeLessThanOrEqual(2);
      expect(low.meshes.has(VEGETATION_MATERIAL)).toBe(false);
      expect(low.meshes.has(PAPER_MATERIAL)).toBe(false);
      // Deterministic: every client draws the same pebbles.
      expect(buildMap(map).stats.triangles).toBe(full.stats.triangles);
      for (const b of [full, bare, low]) b.dispose();
    },
  );
});
