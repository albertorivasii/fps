// Ground scatter (D131): small render-only clutter on open floor, so the ground stops reading as one
// clean plane. Pebbles and grit everywhere, tufts of weeds or dry grass along wall bases and in corners,
// paper litter on city streets. Everything is at most 0.3 m tall (D116's limit for free-standing props),
// never collides, and is merged into existing per-material meshes plus two small ones of its own
// (vegetation and paper), so it costs a couple of draw calls. Full detail only.
import type { MapBrush } from '@game/shared';
import type { GeometryBuilder } from './geometryBuilder';
import { hash01, prism, valueNoise } from './mapDetail';
import type { DetailCtx, V3 } from './mapDetail';

/** Thin grass blades and weeds: double-sided, coloured by the builder tint. */
export const VEGETATION_MATERIAL = 'detail_vegetation';
/** Sheets of paper and card lying flat. */
export const PAPER_MATERIAL = 'detail_paper';

type XZ = readonly [number, number];

interface Theme {
  /** Map material for pebbles and grit. */
  grit: string;
  /** Chance per 0.9 m cell of open floor (before clumping). */
  gritOpen: number;
  /** Pebble tint (multiplies the grit material) and largest radius (m). */
  gritTint: V3;
  gritSize: number;
  /** Tuft colour (linear RGB tint) and chance per cell next to a wall. */
  tuft: V3;
  tuftWall: number;
  tuftOpen: number;
  /** Paper litter chance per cell (0 = none). */
  paper: number;
}

const DESERT: Theme = {
  grit: 'rock',
  gritOpen: 0.05,
  // The rock set is dark; sun-bleached stones on sand are much lighter.
  gritTint: [1.2, 1.1, 0.95],
  gritSize: 0.09,
  tuft: [0.5, 0.4, 0.21],
  tuftWall: 0.3,
  tuftOpen: 0.012,
  paper: 0,
};
const STREET: Theme = {
  grit: 'concrete',
  gritOpen: 0.035,
  gritTint: [0.85, 0.85, 0.85],
  gritSize: 0.1,
  tuft: [0.2, 0.27, 0.1],
  tuftWall: 0.22,
  tuftOpen: 0,
  paper: 0.025,
};
const YARD: Theme = {
  grit: 'concrete',
  gritOpen: 0.04,
  gritTint: [0.62, 0.61, 0.6],
  gritSize: 0.12,
  tuft: [0.24, 0.27, 0.12],
  tuftWall: 0.25,
  tuftOpen: 0.004,
  paper: 0.006,
};

/** What litters a floor of this material, or null for floors that stay clean (interiors, decks). */
export function themeFor(material: string): Theme | null {
  if (material.startsWith('sand')) return DESERT;
  if (material.startsWith('asphalt') || material === 'sidewalk') return STREET;
  if (material.startsWith('concrete')) return YARD;
  return null;
}

const CELL = 0.9;

/** Irregular pebble outline (winding as `rectLoop`: counter-clockwise from above). */
function pebbleLoop(cx: number, cz: number, r: number, seed: number): XZ[] {
  const n = 5 + Math.floor(hash01(seed, 1) * 3);
  return Array.from({ length: n }, (_, i) => {
    const t = -((i + 0.4 * hash01(seed, i, 2)) / n) * Math.PI * 2;
    const k = 0.65 + 0.35 * hash01(seed, i, 3);
    return [cx + Math.cos(t) * r * k, cz + Math.sin(t) * r * k * 0.8] as XZ;
  });
}

function pebble(
  g: GeometryBuilder,
  x: number,
  y: number,
  z: number,
  seed: number,
  theme: Theme,
): void {
  const r = 0.025 + (theme.gritSize - 0.025) * hash01(seed, 4) ** 2;
  const h = r * (0.45 + 0.35 * hash01(seed, 5));
  const loop = pebbleLoop(x, z, r, seed);
  const k = 0.8 + 0.24 * hash01(seed, 6); // baked colours stay at or under 1.25 (mapPolish test)
  const t = theme.gritTint;
  g.tint = [t[0] * k, t[1] * k, t[2] * k];
  prism(g, loop, y, y + h, {
    topLoop: loop.map((p) => [x + (p[0] - x) * 0.6, z + (p[1] - z) * 0.6] as XZ),
    skipBottom: true,
    base: 0.7,
  });
  g.tint = [1, 1, 1];
}

/** A tuft of 5–8 blades fanning out from a point. */
function tuft(g: GeometryBuilder, x: number, y: number, z: number, seed: number, c: V3): void {
  const n = 5 + Math.floor(hash01(seed, 7) * 4);
  const height = 0.12 + 0.16 * hash01(seed, 8);
  const k = 0.8 + 0.35 * hash01(seed, 9);
  g.tint = [c[0] * k, c[1] * k, c[2] * k];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + hash01(seed, i, 10) * 1.2;
    const lean = 0.25 + 0.5 * hash01(seed, i, 11);
    const hb = height * (0.6 + 0.4 * hash01(seed, i, 12));
    const ca = Math.cos(a),
      sa = Math.sin(a);
    const w = 0.018;
    const bx = x + ca * 0.03,
      bz = z + sa * 0.03;
    g.polygon(
      [
        [bx - sa * w, y, bz + ca * w],
        [bx + sa * w, y, bz - ca * w],
        [bx + ca * hb * lean, y + hb, bz + sa * hb * lean],
      ],
      [0.55, 0.55, 1.15],
    );
  }
  g.tint = [1, 1, 1];
}

/** A sheet lying flat with a slight fold. */
function paper(g: GeometryBuilder, x: number, y: number, z: number, seed: number): void {
  const yaw = hash01(seed, 13) * Math.PI;
  const big = hash01(seed, 14) > 0.7;
  const hw = big ? 0.2 : 0.1,
    hd = big ? 0.15 : 0.14;
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const at = (u: number, v: number, lift: number): V3 => [
    x + u * c - v * s,
    y + 0.012 + lift,
    z + u * s + v * c,
  ];
  const fold = 0.015 * hash01(seed, 15);
  // Weathered and dirty: clean white sheets glow on dark wet ground.
  const k = big ? 0.45 + 0.15 * hash01(seed, 16) : 0.55 + 0.15 * hash01(seed, 16);
  g.tint = big ? [k, k * 0.85, k * 0.62] : [k, k, k * 0.97]; // cardboard or paper
  g.polygon([at(-hw, -hd, 0), at(-hw, hd, 0), at(0, hd, fold), at(0, -hd, fold)]);
  g.polygon([at(0, -hd, fold), at(0, hd, fold), at(hw, hd, 0), at(hw, -hd, 0)]);
  g.tint = [1, 1, 1];
}

/** Scatters clutter over every open `floor` brush of the map. */
export function scatterGround(ctx: DetailCtx): void {
  if (ctx.detail !== 'full') return;
  const { solids, map } = ctx;
  const { min, max } = map.bounds;
  const floors = solids.boxes.filter((b: MapBrush) => b.tags?.includes('floor'));
  for (const b of floors) {
    const theme = themeFor(b.material);
    if (!theme) continue;
    const y = b.max[1];
    const grit = ctx.get(theme.grit);
    const veg = ctx.get(VEGETATION_MATERIAL);
    const litter = ctx.get(PAPER_MATERIAL);
    /** Nothing within `r` of the point at foot height, and this floor is the surface there. */
    const clear = (px: number, pz: number, r: number): boolean => {
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const qx = px + (i === 8 ? 0 : Math.cos(a) * r),
          qz = pz + (i === 8 ? 0 : Math.sin(a) * r);
        if (solids.inside(qx, y + 0.05, qz) || solids.topBelow(qx, qz, y + 0.05) !== y)
          return false;
      }
      return true;
    };
    const x0 = Math.max(b.min[0], min[0]),
      x1 = Math.min(b.max[0], max[0]),
      z0 = Math.max(b.min[2], min[2]),
      z1 = Math.min(b.max[2], max[2]);
    for (let gx = x0; gx < x1; gx += CELL)
      for (let gz = z0; gz < z1; gz += CELL) {
        const x = gx + CELL * (0.15 + 0.7 * hash01(gx, gz, 21));
        const z = gz + CELL * (0.15 + 0.7 * hash01(gx, gz, 22));
        if (x > x1 - 0.1 || z > z1 - 0.1) continue;
        // Open ground only: nothing standing here, and this floor is the surface under the point.
        if (!clear(x, z, 0.1)) continue;
        let nearWall = false;
        for (let i = 0; i < 8 && !nearWall; i++) {
          const a = (i / 8) * Math.PI * 2;
          nearWall = solids.inside(x + Math.cos(a) * 0.4, y + 0.3, z + Math.sin(a) * 0.4);
        }
        // Clumps: some stretches of ground are much messier than others.
        const clump = valueNoise(x, z, 5.5, 31);
        const density = 0.15 + 2.2 * clump * clump * clump;
        const seed = Math.floor(hash01(x, z, 23) * 1e6);
        const r = hash01(x, z, 24);
        const tuftP = (nearWall ? theme.tuftWall : theme.tuftOpen) * (0.5 + clump);
        if (r < tuftP) {
          tuft(veg, x, y, z, seed, theme.tuft);
          const [sx, sz] = [x + 0.17, z + 0.11];
          if (nearWall && hash01(seed, 30) < 0.5 && clear(sx, sz, 0.1))
            tuft(veg, sx, y, sz, seed + 1, theme.tuft);
          continue;
        }
        const gritP = theme.gritOpen * density * (nearWall ? 1.8 : 1);
        if (r < tuftP + gritP) {
          pebble(grit, x, y, z, seed, theme);
          const extra = Math.floor(hash01(seed, 31) * 3);
          for (let k = 0; k < extra; k++) {
            const a = hash01(seed, k, 32) * Math.PI * 2,
              d = 0.12 + 0.25 * hash01(seed, k, 33);
            const px = x + Math.cos(a) * d,
              pz = z + Math.sin(a) * d;
            if (clear(px, pz, 0.1)) pebble(grit, px, y, pz, seed + 7 * (k + 1), theme);
          }
          continue;
        }
        if (r < tuftP + gritP + theme.paper * density && clear(x, z, 0.3))
          paper(litter, x, y, z, seed);
      }
  }
}
