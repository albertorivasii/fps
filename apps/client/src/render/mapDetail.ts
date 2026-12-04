// Render-only dressing for map brushes (track I2). The map JSON stays a list of plain collision boxes;
// this turns each box into something that reads as an object, driven only by the brush's tags, material
// and size, so every map gets it for free. Nothing here changes collision, so the rules are:
//   - A dressed brush stays inside its box, or sticks out by at most a few centimetres (trim, frames).
//   - Its top stays at the box's top wherever a player can stand on it.
//   - Anything that is not a brush at all (bracing, awning poles) is thin and out of the way.
//
// Tags the dressing understands (any map may use them):
//   floor                     tessellated ground with baked large-scale tone variation
//   wall, perimeter, parapet, gate   coping on exposed tops, a dark plinth, door/window casings around
//                             gaps under lintels; `perimeter` adds pilasters (or a cliff face for rock)
//   door                      a wall brush drawn as a closed plank door
//   platform, roof, catwalk   thin slabs get a fascia along their exposed edges
//   rocks, rubble             chamfered boulders
//   truck, car, vehicle, bus, van, taxi, box-truck, delivery-truck, wreck
//                             a vehicle body with wheels and windows, along the box's long axis. A vehicle
//                             made of several touching brushes is drawn part by part instead (boxes and
//                             containers), with wheels on its lowest part
//   drums, barrels            a grid of drums filling the box
//   pump, machine, generator  a machine housing on a concrete plinth with side pipes
//   pipe, tank, water-tank, silo
//                             a flanged round pipe or drum along the box's longest axis
//   bollard / reel / rope, coil   a mooring bollard, a cable reel on its end, a coil of rope
//   train                     a rail car (the long vehicle body), not grouped with touching brushes
//   cab                       on a part of a multi-brush vehicle: a truck cab facing away from the rest
//   forklift                  the tall brush is a forklift (mast toward a touching low `forklift`
//                             brush, which becomes the forks carrying a pallet)
//   ship (or material ship_hull, thicker than 1 m)   hull plating, boot-top, rub rail and gunwale on
//                             the face toward the map
//   dumpster, planter, ac-unit   what they say
//   phone-booth, bus-shelter, ticket-booth, kiosk, newsstand, booth   a cabin with corner posts, glazing
//                             on its open faces and a roof slab
//   lockers, signal-box, ticket-machines, cabinet   a bank of doors on the long faces
//   dryers, washers, machine-bank, appliance   enamel fronts with round doors
//   shelf, shelves, rack, pallet-rack   uprights, boards and goods in front of a dark core
//   barrier, roadblock, bund (or material barrier_orange), up to 1.3 m high   jersey-barrier units;
//                             taller, or tagged hoarding, billboard, fence: framed panels on feet
//   stall, bench, desk, counter, table   a counter with an overhanging top
//   awning                    (canvas, cloth or tarp material only) striped canvas with a valance, plus thin
//                             poles under unsupported corners; other materials are drawn as a plain canopy
//   well                      a round stone ring with dark water
//   tower, scaffold           thin posts sharing the tag get bracing between them, above head height
//                             (and above anyone standing on a platform between them)
// Materials containing `crate` (and `container_*`) become framed, stacked boxes.
import type { MapBrush, MapData } from '@game/shared';
import type { GeometryBuilder, Placement } from './geometryBuilder';

export type V3 = readonly [number, number, number];
type XZ = readonly [number, number];
export type DetailLevel = 'low' | 'full';

/** Blended ground-contact darkening (one transparent mesh). */
export const AO_MATERIAL = 'detail_ao';
/** Height of the contact-shadow overlay above its surface (above `patch:` floors, which sit at 2 cm). */
export const AO_LIFT = 0.03;
/** Near-black for tyres, window glass, openings and water. */
export const DARK_MATERIAL = 'detail_dark';

export interface DetailCtx {
  map: MapData;
  detail: DetailLevel;
  solids: Solids;
  /** Builder for a material on the current layer; carries the active placement. */
  get(material: string): GeometryBuilder;
  /** Runs `fn` with every builder taking points local to `placement`. */
  place(placement: Placement, fn: () => void): void;
  /** Soft round contact shadow on the ground at a world position. */
  blob(x: number, y: number, z: number, radius: number, alpha?: number): void;
}

const EPS = 1e-3;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Deterministic 0..1 from up to three numbers (positions are fine: they are quantized to 1 cm). */
export function hash01(a: number, b = 0, c = 0): number {
  let h =
    Math.imul(Math.round(a * 100) | 0, 374761393) ^
    Math.imul(Math.round(b * 100) | 0, 668265263) ^
    Math.imul(Math.round(c * 100) | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 0..1 value noise over the ground plane. */
export function valueNoise(x: number, z: number, period: number, seed: number): number {
  const fx = x / period,
    fz = z / period;
  const ix = Math.floor(fx),
    iz = Math.floor(fz);
  const tx = fx - ix,
    tz = fz - iz;
  const sx = tx * tx * (3 - 2 * tx),
    sz = tz * tz * (3 - 2 * tz);
  const h = (i: number, j: number) => hash01(i / 100, j / 100, seed);
  const a = h(ix, iz) + (h(ix + 1, iz) - h(ix, iz)) * sx;
  const b = h(ix, iz + 1) + (h(ix + 1, iz + 1) - h(ix, iz + 1)) * sx;
  return a + (b - a) * sz;
}

/** Large-scale ground tone: breaks up the visible repeat of a tiled texture over a big floor. */
export function groundShade(x: number, z: number): number {
  return 0.74 + 0.2 * valueNoise(x, z, 11, 1) + 0.11 * valueNoise(x, z, 4.3, 2);
}

/** All brushes as boxes, for "is this face exposed" and "what is underneath" queries. */
export class Solids {
  constructor(readonly boxes: readonly MapBrush[]) {}

  /** True when the point is strictly inside a brush other than `skip`. */
  inside(x: number, y: number, z: number, skip = -1): boolean {
    for (let i = 0; i < this.boxes.length; i++) {
      if (i === skip) continue;
      const b = this.boxes[i]!;
      if (
        x > b.min[0] + EPS &&
        x < b.max[0] - EPS &&
        y > b.min[1] + EPS &&
        y < b.max[1] - EPS &&
        z > b.min[2] + EPS &&
        z < b.max[2] - EPS
      )
        return true;
    }
    return false;
  }

  /** Highest brush top at or below `y` under the point, or null over a void. */
  topBelow(x: number, z: number, y: number, skip = -1): number | null {
    let best: number | null = null;
    for (let i = 0; i < this.boxes.length; i++) {
      if (i === skip) continue;
      const b = this.boxes[i]!;
      if (x < b.min[0] - EPS || x > b.max[0] + EPS || z < b.min[2] - EPS || z > b.max[2] + EPS)
        continue;
      if (b.max[1] <= y + EPS && (best === null || b.max[1] > best)) best = b.max[1];
    }
    return best;
  }
}

// ---------- shape helpers ----------

/**
 * Footprint corner order used by every prism here. Sides are emitted between consecutive points and
 * face outward; the same order, seen from above, is counter-clockwise for the top face.
 */
export function rectLoop(x0: number, z0: number, x1: number, z1: number): XZ[] {
  return [
    [x1, z1],
    [x1, z0],
    [x0, z0],
    [x0, z1],
  ];
}

/** Rectangle with each corner cut by `c[k]` (corner order as `rectLoop`). */
export function chamferLoop(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  c: readonly number[],
): XZ[] {
  const [c0, c1, c2, c3] = c as [number, number, number, number];
  return [
    [x1 - c0, z1],
    [x1, z1 - c0],
    [x1, z0 + c1],
    [x1 - c1, z0],
    [x0 + c2, z0],
    [x0, z0 + c2],
    [x0, z1 - c3],
    [x0 + c3, z1],
  ];
}

/** Regular polygon inscribed in the rectangle's inscribed ellipse (loop order as `rectLoop`). */
function roundLoop(x0: number, z0: number, x1: number, z1: number, n: number): XZ[] {
  const cx = (x0 + x1) / 2,
    cz = (z0 + z1) / 2;
  const rx = (x1 - x0) / 2,
    rz = (z1 - z0) / 2;
  // Decreasing angle in (x, z) matches rectLoop's winding.
  return Array.from({ length: n }, (_, i) => {
    const t = -((i + 0.5) / n) * Math.PI * 2;
    return [cx + Math.cos(t) * rx, cz + Math.sin(t) * rz] as XZ;
  });
}

export interface PrismOpts {
  skipTop?: boolean;
  skipBottom?: boolean;
  /** Vertex shade at the bottom of the sides (grime / occlusion toward the ground). Default 1. */
  base?: number;
  /** Height over which `base` fades back to 1. 0 or omitted fades over the full height. */
  band?: number;
  /** A different (usually inset) outline for the top: sloped sides. Same point count as the loop. */
  topLoop?: readonly XZ[];
}

/** Vertical extrusion of a footprint loop from y0 to y1, with a baked dark-to-light gradient up the sides. */
export function prism(
  g: GeometryBuilder,
  loop: readonly XZ[],
  y0: number,
  y1: number,
  o: PrismOpts = {},
): void {
  if (y1 - y0 <= 0) return;
  const top = o.topLoop ?? loop;
  const n = loop.length;
  const base = o.base ?? 1;
  const band = o.band ?? 0;
  const split = base < 1 && band > 0 && y1 - y0 > band * 1.5 && !o.topLoop;
  for (let i = 0; i < n; i++) {
    const a = loop[i]!,
      b = loop[(i + 1) % n]!;
    const ta = top[i]!,
      tb = top[(i + 1) % n]!;
    if (split) {
      const ym = y0 + band;
      g.polygon(
        [
          [a[0], y0, a[1]],
          [b[0], y0, b[1]],
          [b[0], ym, b[1]],
          [a[0], ym, a[1]],
        ],
        [base, base, 1, 1],
      );
      g.polygon([
        [a[0], ym, a[1]],
        [b[0], ym, b[1]],
        [b[0], y1, b[1]],
        [a[0], y1, a[1]],
      ]);
    } else {
      g.polygon(
        [
          [a[0], y0, a[1]],
          [b[0], y0, b[1]],
          [tb[0], y1, tb[1]],
          [ta[0], y1, ta[1]],
        ],
        [base, base, 1, 1],
      );
    }
  }
  if (!o.skipTop) g.polygon(top.map((p) => [p[0], y1, p[1]] as V3));
  if (!o.skipBottom) {
    const under = base * 0.75;
    g.polygon(
      [...loop].reverse().map((p) => [p[0], y0, p[1]] as V3),
      loop.map(() => under),
    );
  }
}

/** Axis-aligned box with the shading of `prism`. */
export function shadedBox(g: GeometryBuilder, min: V3, max: V3, o: PrismOpts = {}): void {
  if (max[0] - min[0] <= 0 || max[2] - min[2] <= 0) return;
  prism(g, rectLoop(min[0], min[2], max[0], max[2]), min[1], max[1], o);
}

/** Runs [from, to] along a 0..len edge where `exposed(t)` holds, sampled about every `step` meters. */
function exposedRuns(
  len: number,
  step: number,
  exposed: (t: number) => boolean,
): [number, number][] {
  const n = Math.max(1, Math.round(len / step));
  const runs: [number, number][] = [];
  let start = -1;
  for (let i = 0; i < n; i++) {
    const open = exposed(((i + 0.5) / n) * len);
    if (open && start < 0) start = i;
    if (!open && start >= 0) {
      runs.push([(start / n) * len, (i / n) * len]);
      start = -1;
    }
  }
  if (start >= 0) runs.push([(start / n) * len, len]);
  return runs;
}

const tinted = (k: number, t: V3 = [1, 1, 1]): [number, number, number] => [
  t[0] * k,
  t[1] * k,
  t[2] * k,
];

/** Slight per-object brightness variation, so repeated boxes don't look stamped. */
function jitter(i: number, amp: number): number {
  return 1 + (hash01(i, 7.31) - 0.5) * 2 * amp;
}

// ---------- style tables ----------

const has = (b: MapBrush, ...tags: string[]) => tags.some((t) => b.tags?.includes(t));

/** The vertical sides of a floor brush show what the ground is made of underneath. */
const BANK_MATERIAL: Record<string, string> = { sand: 'rock', sand_dark: 'rock' };

/** Casing material for openings, by the wall they are in. */
const FRAME_MATERIAL: Record<string, { door: string; window: string }> = {
  adobe_wall: { door: 'teal_paint', window: 'wood' },
  adobe: { door: 'teal_paint', window: 'wood' },
  mudbrick: { door: 'teal_paint', window: 'wood' },
  concrete: { door: 'rusted_metal', window: 'rusted_metal' },
  concrete_wall: { door: 'rusted_metal', window: 'rusted_metal' },
  concrete_wet: { door: 'metal', window: 'metal' },
  brick: { door: 'wood', window: 'wood' },
  plaster: { door: 'wood', window: 'wood' },
};
const DEFAULT_FRAME = { door: 'metal', window: 'metal' };

const DOOR_MATERIAL = 'teal_paint';

/** Faded canvas dyes for awning stripes (multiplied into the canvas texture). */
const AWNING_DYES: V3[] = [
  [0.5, 0.78, 0.76],
  [0.86, 0.5, 0.42],
  [0.93, 0.76, 0.42],
];

const VEHICLE_TAGS = [
  'truck',
  'car',
  'vehicle',
  'bus',
  'taxi',
  'van',
  'box-truck',
  'delivery-truck',
  'wreck',
];

export type BrushStyle =
  | 'floor'
  | 'cliff'
  | 'wall'
  | 'door'
  | 'slab'
  | 'rock'
  | 'vehicle'
  | 'drums'
  | 'machine'
  | 'pipe'
  | 'counter'
  | 'awning'
  | 'well'
  | 'crate'
  | 'hull'
  | 'forklift'
  | 'train'
  | 'dumpster'
  | 'planter'
  | 'booth'
  | 'acunit'
  | 'lockers'
  | 'appliance'
  | 'shelf'
  | 'barrier'
  | 'hoarding'
  | 'bollard'
  | 'reel'
  | 'coil'
  | 'box';

export function styleFor(b: MapBrush): BrushStyle {
  const w = b.max[0] - b.min[0],
    h = b.max[1] - b.min[1],
    d = b.max[2] - b.min[2];
  if (has(b, 'floor')) return 'floor';
  if (has(b, 'perimeter') && b.material.startsWith('rock')) return 'cliff';
  if ((has(b, 'ship') || b.material === 'ship_hull') && Math.min(w, d) > 1 && h >= 3) return 'hull';
  if (has(b, 'door')) return 'door';
  if (has(b, 'wall', 'perimeter', 'parapet', 'gate')) return 'wall';
  if (has(b, 'rocks', 'rubble', 'rock', 'boulder')) return 'rock';
  if (has(b, 'forklift')) return 'forklift';
  if (has(b, ...VEHICLE_TAGS)) return 'vehicle';
  if (has(b, 'train') && Math.max(w, d) >= 6) return 'train';
  if (has(b, 'drums', 'barrels')) return 'drums';
  if (has(b, 'pump', 'machine', 'generator')) return 'machine';
  if (has(b, 'bollard')) return 'bollard';
  if (has(b, 'reel')) return 'reel';
  if (has(b, 'rope', 'coil')) return 'coil';
  if (has(b, 'pipe', 'tank', 'water-tank', 'silo')) return 'pipe';
  if (has(b, 'dumpster')) return 'dumpster';
  if (has(b, 'planter')) return 'planter';
  if (has(b, 'phone-booth', 'bus-shelter', 'ticket-booth', 'kiosk', 'newsstand', 'booth'))
    return 'booth';
  if (has(b, 'ac-unit')) return 'acunit';
  if (has(b, 'lockers', 'signal-box', 'ticket-machines', 'cabinet')) return 'lockers';
  if (has(b, 'dryers', 'washers', 'machine-bank', 'appliance')) return 'appliance';
  if (has(b, 'shelf', 'shelves', 'rack', 'pallet-rack')) return 'shelf';
  if (has(b, 'hoarding', 'billboard', 'fence')) return 'hoarding';
  if (has(b, 'barrier', 'roadblock', 'bund') || b.material === 'barrier_orange')
    return h <= 1.3 ? 'barrier' : 'hoarding';
  // A steel canopy or a signal arm is tagged awning too: only cloth gets stripes, a valance and poles.
  if (has(b, 'awning') && /canvas|cloth|tarp/.test(b.material)) return 'awning';
  if (has(b, 'awning') && h <= 0.5) return 'slab';
  if (has(b, 'well') && h <= 1.3 && Math.abs(w - d) < 0.5) return 'well';
  if (has(b, 'stall', 'bench', 'desk', 'counter', 'table')) return 'counter';
  if (has(b, 'platform', 'roof', 'catwalk') && h <= 0.5) return 'slab';
  if (b.material.includes('crate') || b.material.startsWith('container_')) return 'crate';
  if (b.material.startsWith('rock') && Math.max(w, d) <= 6) return 'rock';
  return 'box';
}

// ---------- styles ----------

function floor(ctx: DetailCtx, b: MapBrush): void {
  const [x0, , z0] = b.min;
  const [x1, y1, z1] = b.max;
  const g = ctx.get(b.material);
  const cell = ctx.detail === 'low' ? 5 : 2.5;
  const lines = (a: number, c: number): number[] => {
    if ((x1 - x0) * (z1 - z0) < 60) return [a, c];
    const out = [a];
    for (let v = Math.ceil((a + 0.5) / cell) * cell; v < c - 0.5; v += cell) out.push(v);
    out.push(c);
    return out;
  };
  const xs = lines(x0, x1),
    zs = lines(z0, z1);
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < zs.length; j++) {
      const xa = xs[i]!,
        xb = xs[i + 1]!,
        za = zs[j]!,
        zb = zs[j + 1]!;
      g.polygon(
        [
          [xa, y1, za],
          [xa, y1, zb],
          [xb, y1, zb],
          [xb, y1, za],
        ],
        [groundShade(xa, za), groundShade(xa, zb), groundShade(xb, zb), groundShade(xb, za)],
      );
    }
  // Floors never show their underside. The sides sit a hair inside the slab, so a wall standing flush
  // with the edge of a raised floor (a shop on its kerb) is not coplanar with the kerb face.
  const side0: V3 = [x0 + 0.015, b.min[1], z0 + 0.015],
    side1: V3 = [x1 - 0.015, y1, z1 - 0.015];
  shadedBox(ctx.get(BANK_MATERIAL[b.material] ?? b.material), side0, side1, {
    skipTop: true,
    skipBottom: true,
    base: 0.7,
    band: 0.6,
  });
}

function rock(ctx: DetailCtx, b: MapBrush, i: number): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const g = ctx.get(b.material);
  g.tint = tinted(jitter(i, 0.1));
  const m = Math.min(x1 - x0, z1 - z0);
  const c = [0, 1, 2, 3].map((k) => m * (0.1 + 0.12 * hash01(i, k, 3)));
  const bevel = Math.min(0.3 * (y1 - y0), 0.3 * m) * (0.6 + 0.5 * hash01(i, 9));
  const inset = bevel * (0.7 + 0.5 * hash01(i, 11));
  const loop = chamferLoop(x0, z0, x1, z1, c);
  const top = chamferLoop(
    x0 + inset,
    z0 + inset,
    x1 - inset,
    z1 - inset,
    c.map((v) => v * 0.8),
  );
  prism(g, loop, y0, y1 - bevel, { skipTop: true, skipBottom: true, base: 0.68 });
  prism(g, loop, y1 - bevel, y1, { topLoop: top, skipBottom: true });
  g.tint = [1, 1, 1];
}

/** Which axis a wall is thin along (0 = x, 2 = z), or -1 for a block that is not wall-like. */
function thinAxis(b: MapBrush, limit = 1.0): 0 | 2 | -1 {
  const w = b.max[0] - b.min[0],
    d = b.max[2] - b.min[2];
  if (Math.min(w, d) > limit) return -1;
  return w <= d ? 0 : 2;
}

/** Point at `l` along the wall's long axis and `t` along its thin axis. */
function onWall(thin: 0 | 2, l: number, y: number, t: number): V3 {
  return thin === 0 ? [t, y, l] : [l, y, t];
}

/** Box given as ranges along a wall's long axis, height and thin axis. */
function wallBox(
  g: GeometryBuilder,
  thin: 0 | 2,
  l0: number,
  l1: number,
  y0: number,
  y1: number,
  t0: number,
  t1: number,
  o: PrismOpts = {},
): void {
  if (thin === 0) shadedBox(g, [t0, y0, l0], [t1, y1, l1], o);
  else shadedBox(g, [l0, y0, t0], [l1, y1, t1], o);
}

function wall(ctx: DetailCtx, b: MapBrush, i: number): void {
  const { solids } = ctx;
  const g = ctx.get(b.material);
  const h = b.max[1] - b.min[1];
  g.tint = tinted(jitter(i, 0.03));
  shadedBox(g, b.min, b.max, { base: h >= 1.5 ? 0.66 : 0.78, band: 0.9 });
  g.tint = [1, 1, 1];
  const thin = thinAxis(b);
  if (ctx.detail === 'low' || thin === -1) return;
  const long = thin === 0 ? 2 : 0;
  const l0 = b.min[long],
    l1 = b.max[long],
    t0 = b.min[thin],
    t1 = b.max[thin];
  const y0 = b.min[1],
    y1 = b.max[1];
  const lc = (l0 + l1) / 2,
    tc = (t0 + t1) / 2;

  // Coping along tops that nothing sits on: stays inside the wall's height, 4 cm proud of both faces.
  const open = [0.2, 0.5, 0.8].some(
    (f) => !solids.inside(...onWall(thin, l0 + (l1 - l0) * f, y1 + 0.05, tc), i),
  );
  if (open && h >= 0.8) {
    g.tint = tinted(0.9);
    wallBox(g, thin, l0, l1, y1 - 0.12, y1 + 0.015, t0 - 0.04, t1 + 0.04, { skipBottom: false });
    g.tint = [1, 1, 1];
  }

  // Dark plinth where the wall meets the ground, on each face that is not buried in something else.
  const gc = onWall(thin, lc, 0, tc);
  const grounded = solids.topBelow(gc[0], gc[2], y0, i);
  if (grounded !== null && Math.abs(grounded - y0) < 0.01 && h >= 1 && !has(b, 'perimeter')) {
    g.tint = tinted(0.6);
    for (const [ta, tb, probe] of [
      [t0 - 0.03, t0 + 0.01, t0 - 0.06],
      [t1 - 0.01, t1 + 0.03, t1 + 0.06],
    ] as const) {
      const runs = exposedRuns(
        l1 - l0,
        0.5,
        (s) => !solids.inside(...onWall(thin, l0 + s, y0 + 0.15, probe), i),
      );
      for (const [ra, rb] of runs)
        wallBox(g, thin, l0 + ra, l0 + rb, y0, y0 + 0.28, ta, tb, { skipBottom: true });
    }
    g.tint = [1, 1, 1];
  }

  if (has(b, 'perimeter')) pilasters(ctx, b, i, thin);
}

/** Shallow piers along the inside face of a long boundary wall, to break up the flat run. */
function pilasters(ctx: DetailCtx, b: MapBrush, i: number, thin: 0 | 2): void {
  const long = thin === 0 ? 2 : 0;
  const len = b.max[long] - b.min[long];
  if (len < 12) return;
  const mid = (ctx.map.bounds.min[thin] + ctx.map.bounds.max[thin]) / 2;
  const inward = (b.min[thin] + b.max[thin]) / 2 < mid ? 1 : -1;
  const face = inward > 0 ? b.max[thin] : b.min[thin];
  const g = ctx.get(b.material);
  const n = Math.max(2, Math.round(len / 7));
  g.tint = tinted(0.93);
  for (let k = 0; k <= n; k++) {
    const l = b.min[long] + 0.6 + ((len - 1.2) * k) / n;
    if (ctx.solids.inside(...onWall(thin, l, b.max[1] - 0.5, face + inward * 0.06), i)) continue;
    const ta = Math.min(face, face + inward * 0.12),
      tb = Math.max(face, face + inward * 0.12);
    wallBox(g, thin, l - 0.45, l + 0.45, b.min[1], b.max[1] - 0.12, ta, tb, {
      skipBottom: true,
      skipTop: true,
      base: 0.66,
      band: 0.9,
    });
  }
  g.tint = [1, 1, 1];
}

/** A rock boundary wall: raised slabs on the inside face and a broken crest, instead of a flat sheet. */
function cliff(ctx: DetailCtx, b: MapBrush, i: number): void {
  const g = ctx.get(b.material);
  shadedBox(g, b.min, b.max, { base: 0.62, band: 1.4 });
  const thin = thinAxis(b, 3);
  if (thin === -1) return;
  const long = thin === 0 ? 2 : 0;
  const mid = (ctx.map.bounds.min[thin] + ctx.map.bounds.max[thin]) / 2;
  const inward = (b.min[thin] + b.max[thin]) / 2 < mid ? 1 : -1;
  const face = inward > 0 ? b.max[thin] : b.min[thin];
  const back = inward > 0 ? b.min[thin] : b.max[thin];
  const y0 = b.min[1],
    y1 = b.max[1];
  const H = y1 - y0;
  // Strata slabs: up to 16 cm proud, edges sloped back to the face.
  let k = 0;
  for (let l = b.min[long] + 0.3; l < b.max[long] - 2; k++) {
    const r = (s: number) => hash01(i, k, s);
    const wdt = Math.min(2.2 + 4 * r(1), b.max[long] - 0.3 - l);
    if (r(2) > 0.25) {
      const hgt = H * (0.3 + 0.62 * r(3));
      const dep = inward * (0.05 + 0.11 * r(4));
      const sl = Math.min(0.35, wdt / 4);
      g.tint = tinted(0.86 + 0.2 * r(5));
      const p = (dl: number, y: number, out: number): V3 => onWall(thin, l + dl, y, face + out);
      const outer = [
        p(sl, y0, dep),
        p(wdt - sl, y0, dep),
        p(wdt - sl, y0 + hgt - sl, dep),
        p(sl, y0 + hgt - sl, dep),
      ];
      const inner = [p(0, y0, 0), p(wdt, y0, 0), p(wdt, y0 + hgt, 0), p(0, y0 + hgt, 0)];
      // Winding depends on which way the face points; emit each quad facing away from the wall.
      const quad = (q: V3[], shades?: number[]) => {
        const flip = (thin === 0) === inward > 0;
        g.polygon(flip ? [...q].reverse() : q, shades && flip ? [...shades].reverse() : shades);
      };
      quad(outer, [0.66, 0.66, 1, 1]);
      quad([inner[0]!, outer[0]!, outer[3]!, inner[3]!]);
      quad([outer[1]!, inner[1]!, inner[2]!, outer[2]!]);
      quad([outer[3]!, outer[2]!, inner[2]!, inner[3]!]);
    }
    l += wdt * (0.75 + 0.5 * r(6));
  }
  // Broken crest above the wall top (out of reach), leaning away from the play area.
  if (ctx.detail === 'full') {
    k = 0;
    for (let l = b.min[long]; l < b.max[long] - 1; k++) {
      const r = (s: number) => hash01(i, k, s + 20);
      const wdt = Math.min(2 + 4.5 * r(1), b.max[long] - l);
      const hgt = 0.3 + 2.4 * r(2) * r(2);
      const out = 0.4 + 1.2 * r(3);
      const ta = Math.min(face, back - inward * out),
        tb = Math.max(face, back - inward * out);
      const [ax, az] = thin === 0 ? [ta, l] : [l, ta];
      const [bx, bz] = thin === 0 ? [tb, l + wdt] : [l + wdt, tb];
      const m = Math.min(bx - ax, bz - az);
      const c = [0, 1, 2, 3].map((q) => m * (0.1 + 0.25 * r(4 + q)));
      const ins = Math.min(0.4 * hgt, 0.25 * m);
      g.tint = tinted(0.88 + 0.18 * r(9));
      prism(g, chamferLoop(ax, az, bx, bz, c), y1, y1 + hgt, {
        topLoop: chamferLoop(
          ax + ins,
          az + ins,
          bx - ins,
          bz - ins,
          c.map((v) => v * 0.7),
        ),
        skipBottom: true,
        base: 0.8,
      });
      l += wdt;
    }
  }
  g.tint = [1, 1, 1];
}

/** A wall brush tagged `door`: plank leaves with straps on each exposed face. */
function door(ctx: DetailCtx, b: MapBrush, i: number): void {
  const g = ctx.get(b.material);
  shadedBox(g, b.min, b.max, { base: 0.66, band: 0.9 });
  const thin = thinAxis(b);
  if (thin === -1) return;
  const long = thin === 0 ? 2 : 0;
  const l0 = b.min[long];
  const y0 = b.min[1],
    y1 = b.max[1];
  const leaf = ctx.get(DOOR_MATERIAL);
  const strap = ctx.get('rusted_metal');
  const dark = ctx.get(DARK_MATERIAL);
  for (const dir of [-1, 1]) {
    const face = dir < 0 ? b.min[thin] : b.max[thin];
    const runs = exposedRuns(
      b.max[long] - l0,
      0.1,
      (s) => !ctx.solids.inside(...onWall(thin, l0 + s, (y0 + y1) / 2, face + dir * 0.05), i),
    );
    const run = runs.sort((p, q) => q[1] - q[0] - (p[1] - p[0]))[0];
    if (!run) continue;
    const a = l0 + run[0],
      c = l0 + run[1];
    const t = (d: number): [number, number] =>
      dir < 0 ? [face - d, face + 0.005] : [face - 0.005, face + d];
    // Planks: alternating shade per board.
    const boards = Math.max(2, Math.round((c - a) / 0.32));
    for (let k = 0; k < boards; k++) {
      leaf.tint = tinted(0.78 + 0.22 * hash01(i, k, dir));
      wallBox(
        leaf,
        thin,
        a + ((c - a) * k) / boards,
        a + ((c - a) * (k + 1)) / boards,
        y0,
        y1 - 0.02,
        ...t(0.03),
        {
          skipBottom: true,
          base: 0.7,
          band: 0.8,
        },
      );
    }
    leaf.tint = [1, 1, 1];
    if (ctx.detail === 'full') {
      for (const f of [0.12, 0.5, 0.88])
        wallBox(
          strap,
          thin,
          a,
          c,
          y0 + (y1 - y0) * f - 0.07,
          y0 + (y1 - y0) * f + 0.07,
          ...t(0.045),
        );
      const mid = (a + c) / 2;
      wallBox(dark, thin, mid - 0.015, mid + 0.015, y0, y1 - 0.02, ...t(0.06));
    }
  }
}

/** Roof / platform slab: a darker fascia along every edge that is open to the air. */
function slab(ctx: DetailCtx, b: MapBrush, i: number): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const g = ctx.get(b.material);
  shadedBox(g, b.min, b.max, { base: 0.8 });
  if (ctx.detail === 'low') return;
  const ym = (y0 + y1) / 2;
  g.tint = tinted(0.7);
  const edge = (thin: 0 | 2, face: number, dir: number, la: number, lb: number) => {
    const runs = exposedRuns(
      lb - la,
      0.5,
      (s) => !ctx.solids.inside(...onWall(thin, la + s, ym, face + dir * 0.03), i),
    );
    const ta = dir < 0 ? face - 0.05 : face - 0.04,
      tb = dir < 0 ? face + 0.04 : face + 0.05;
    for (const [ra, rb] of runs)
      wallBox(g, thin, la + ra - 0.05, la + rb + 0.05, y0 - 0.06, y1 + 0.012, ta, tb);
  };
  edge(0, x0, -1, z0, z1);
  edge(0, x1, 1, z0, z1);
  edge(2, z0, -1, x0, x1);
  edge(2, z1, 1, x0, x1);
  g.tint = [1, 1, 1];
}

function crate(ctx: DetailCtx, b: MapBrush, i: number): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const container = b.material.startsWith('container_');
  const unit = container ? 2.6 : 1.2;
  const h = y1 - y0;
  const n = h >= unit * 1.55 ? Math.max(1, Math.round(h / unit)) : 1;
  const g = ctx.get(b.material);
  const f = ctx.get(container ? b.material : 'wood');
  const size = Math.min(x1 - x0, z1 - z0, h / n);
  const w = container ? 0.12 : clamp(size * 0.07, 0.04, 0.08);
  const p = container ? 0.03 : 0.018;
  for (let k = 0; k < n; k++) {
    const r = (s: number) => hash01(i, k, s);
    // Upper crates sit a little off square from the one below (always inside the collision box).
    const ins = (s: number) => (k === 0 ? 0 : 0.01 + 0.035 * r(s));
    const ax = x0 + ins(1),
      bx = x1 - ins(2),
      az = z0 + ins(3),
      bz = z1 - ins(4);
    const ay = y0 + (h * k) / n,
      by = y0 + (h * (k + 1)) / n;
    g.uvOrigin = [ax, ay, az];
    g.tint = tinted(0.86 + 0.2 * r(5));
    shadedBox(g, [ax, ay, az], [bx, by, bz], { base: k === 0 ? 0.74 : 0.9, skipBottom: k === 0 });
    if (ctx.detail === 'low') continue;
    // Frame: 4 corner posts, then top and bottom rails.
    f.tint = tinted(container ? 0.72 : 0.62 + 0.14 * r(6));
    for (const cx of [ax - p, bx - w])
      for (const cz of [az - p, bz - w])
        shadedBox(f, [cx, ay, cz], [cx + w + p, by, cz + w + p], {
          skipBottom: true,
          skipTop: true,
        });
    for (const [ya, yb] of [
      [ay, ay + w],
      [by - w, by + p * 0.6],
    ] as const) {
      for (const cz of [az - p, bz - w]) shadedBox(f, [ax + w, ya, cz], [bx - w, yb, cz + w + p]);
      for (const cx of [ax - p, bx - w]) shadedBox(f, [cx, ya, az - p], [cx + w + p, yb, bz + p]);
    }
  }
  g.uvOrigin = [0, 0, 0];
  g.tint = [1, 1, 1];
  f.tint = [1, 1, 1];
}

/** Local frame for objects with a direction: x along the box's long horizontal axis, origin at its base center. */
function alongLongAxis(
  b: MapBrush,
  flip: boolean,
): { placement: Placement; L: number; W: number; H: number } {
  const w = b.max[0] - b.min[0],
    d = b.max[2] - b.min[2];
  const alongX = w >= d;
  return {
    placement: {
      pos: [(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2],
      yaw: (alongX ? 0 : Math.PI / 2) + (flip ? Math.PI : 0),
      scale: [1, 1, 1],
    },
    L: alongX ? w : d,
    W: alongX ? d : w,
    H: b.max[1] - b.min[1],
  };
}

function vehicle(ctx: DetailCtx, b: MapBrush, i: number): void {
  const { placement, L, W, H } = alongLongAxis(b, hash01(i, 5) > 0.5);
  const long = has(b, 'bus', 'van', 'train') || L > 7.5;
  const truck = !long && (has(b, 'truck', 'box-truck', 'delivery-truck', 'wreck') || L >= 4.8);
  ctx.place(placement, () => {
    const body = ctx.get(b.material);
    const dark = ctx.get(DARK_MATERIAL);
    const k = jitter(i, 0.06);
    body.tint = tinted(k);
    const r = Math.min(0.44, H * 0.27);
    const hw = W / 2;
    const belt = H * (truck ? 0.5 : 0.56); // top of the lower body
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const x = sx * (L / 2 - Math.max(r + 0.25, L * 0.17));
        dark.cylinder([x, r, sz * (hw - 0.27)], [x, r, sz * (hw - 0.02)], r, r, 12, false, true);
      }
    // Lower body between the bumpers, clear of the ground.
    shadedBox(body, [-L / 2 + 0.03, r * 0.75, -hw + 0.05], [L / 2 - 0.03, belt, hw - 0.05], {
      base: 0.6,
    });
    shadedBox(dark, [L / 2 - 0.05, r * 0.75, -hw + 0.12], [L / 2, r * 1.45, hw - 0.12]);
    shadedBox(dark, [-L / 2, r * 0.75, -hw + 0.12], [-L / 2 + 0.05, r * 1.45, hw - 0.12]);
    const glass = (x0: number, x1: number, y0: number, y1: number) => {
      shadedBox(dark, [x0, y0, -hw + 0.068], [x1, y1, -hw + 0.09]);
      shadedBox(dark, [x0, y0, hw - 0.09], [x1, y1, hw - 0.068]);
    };
    if (truck) {
      // Cab-over truck: cab at the front, a tarped load behind. Both reach the box's top.
      const cab = L / 2 - Math.min(1.5, L * 0.3);
      shadedBox(body, [cab, belt, -hw + 0.08], [L / 2 - 0.05, H, hw - 0.08], { skipBottom: true });
      glass(cab + 0.2, L / 2 - 0.3, belt + 0.12, H - 0.14);
      shadedBox(dark, [L / 2 - 0.06, belt + 0.12, -hw + 0.2], [L / 2 - 0.035, H - 0.14, hw - 0.2]);
      const tarp = ctx.get('canvas');
      tarp.tint = tinted(0.85);
      shadedBox(tarp, [-L / 2 + 0.06, belt, -hw + 0.06], [cab - 0.12, H, hw - 0.06], {
        skipBottom: true,
        base: 0.8,
      });
      tarp.tint = [1, 1, 1];
    } else if (long) {
      shadedBox(body, [-L / 2 + 0.05, belt, -hw + 0.07], [L / 2 - 0.05, H, hw - 0.07], {
        skipBottom: true,
      });
      const bays = Math.max(2, Math.round(L / 1.6));
      for (let q = 0; q < bays; q++) {
        const xa = -L / 2 + 0.3 + ((L - 0.6) * q) / bays;
        glass(xa + 0.1, xa + (L - 0.6) / bays - 0.1, belt + 0.15, H - 0.25);
      }
      shadedBox(dark, [L / 2 - 0.06, belt + 0.15, -hw + 0.2], [L / 2 - 0.035, H - 0.2, hw - 0.2]);
    } else {
      // Boxy 4x4: a short, high bonnet, then the cabin up to the box's top.
      const hood = L / 2 - L * 0.2;
      shadedBox(body, [hood - 0.02, belt, -hw + 0.07], [L / 2 - 0.06, H * 0.8, hw - 0.07], {
        skipBottom: true,
      });
      shadedBox(body, [-L / 2 + 0.06, belt, -hw + 0.08], [hood, H, hw - 0.08], {
        skipBottom: true,
      });
      glass(-L / 2 + 0.3, hood - 0.18, belt + 0.1, H - 0.12);
      shadedBox(dark, [hood - 0.005, H * 0.8 + 0.04, -hw + 0.2], [hood + 0.02, H - 0.1, hw - 0.2]);
    }
    body.tint = [1, 1, 1];
  });
}

/** One oil drum standing at (x, y, z). Shared by the `drums` style and the barrel props. */
export function drum(
  g: GeometryBuilder,
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
): void {
  g.cylinder([x, y, z], [x, y + h, z], r, r, 12, false, false);
  // Recessed lid and two rolling hoops.
  g.cylinder([x, y + h - 0.03, z], [x, y + h, z], r * 0.93, r * 0.93, 12, false, true);
  g.cylinder([x, y + h, z], [x, y + h - 0.03, z], r, r * 0.93, 12, false, false);
  for (const f of [0.33, 0.67])
    g.cylinder(
      [x, y + h * f - 0.02, z],
      [x, y + h * f + 0.02, z],
      r + 0.012,
      r + 0.012,
      12,
      true,
      true,
    );
}

/**
 * One part of a vehicle built from several brushes (chassis + cab + load): each part keeps its own
 * shape, and the lowest one gets the wheels.
 */
function vehiclePart(ctx: DetailCtx, b: MapBrush, i: number, lowest: boolean): void {
  if (b.material.includes('crate') || b.material.startsWith('container_')) crate(ctx, b, i);
  else plainBox(ctx, b, i);
  if (!lowest) return;
  const { placement, L, W, H } = alongLongAxis(b, false);
  ctx.place(placement, () => {
    const dark = ctx.get(DARK_MATERIAL);
    const r = Math.min(0.46, H * 0.48);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const x = sx * (L / 2 - Math.max(r + 0.25, L * 0.17));
        // Just proud of the chassis side, so the wheel shows without leaving the box by more than 3 cm.
        dark.cylinder(
          [x, r, sz * (W / 2 - 0.25)],
          [x, r, sz * (W / 2 + 0.03)],
          r,
          r,
          12,
          false,
          true,
        );
      }
  });
}

function drums(ctx: DetailCtx, b: MapBrush, i: number): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const g = ctx.get(b.material);
  const nx = Math.max(1, Math.round((x1 - x0) / 0.6)),
    nz = Math.max(1, Math.round((z1 - z0) / 0.6));
  const r = Math.min((x1 - x0) / nx, (z1 - z0) / nz) / 2 - 0.012;
  for (let a = 0; a < nx; a++)
    for (let c = 0; c < nz; c++) {
      g.tint = tinted(0.8 + 0.3 * hash01(i, a, c));
      drum(g, x0 + ((a + 0.5) * (x1 - x0)) / nx, y0, z0 + ((c + 0.5) * (z1 - z0)) / nz, r, y1 - y0);
    }
  g.tint = [1, 1, 1];
}

function machine(ctx: DetailCtx, b: MapBrush, i: number): void {
  const { placement, L, W, H } = alongLongAxis(b, false);
  ctx.place(placement, () => {
    const g = ctx.get(b.material);
    const base = ctx.get('concrete');
    const hl = L / 2,
      hw = W / 2;
    const plinth = Math.min(0.16, H * 0.2);
    shadedBox(base, [-hl, 0, -hw], [hl, plinth, hw], { skipBottom: true, base: 0.7 });
    g.tint = tinted(jitter(i, 0.05));
    const side = Math.min(0.24, W * 0.14);
    const loop = rectLoop(-hl + 0.08, -hw + side, hl - 0.08, hw - side);
    prism(g, loop, plinth, H - 0.1, { skipTop: true, skipBottom: true, base: 0.66, band: 0.5 });
    prism(g, loop, H - 0.1, H, {
      topLoop: rectLoop(-hl + 0.16, -hw + side + 0.08, hl - 0.16, hw - side - 0.08),
      skipBottom: true,
    });
    if (ctx.detail === 'full') {
      // Cooling fins on both long faces, and a pipe with flanges along each side.
      g.tint = tinted(0.8);
      const fins = Math.max(2, Math.round((L - 0.6) / 0.45));
      for (let k = 0; k <= fins; k++) {
        const x = -hl + 0.3 + ((L - 0.6) * k) / fins;
        for (const s of [-1, 1])
          shadedBox(
            g,
            [x - 0.025, plinth + 0.25, s < 0 ? -hw + side - 0.05 : hw - side],
            [x + 0.025, H - 0.18, s < 0 ? -hw + side : hw - side + 0.05],
          );
      }
      const pr = Math.min(0.09, side * 0.4);
      for (const s of [-1, 1]) {
        const z = s * (hw - pr - 0.03);
        const y = plinth + pr + 0.08;
        g.cylinder([-hl + 0.02, y, z], [hl - 0.02, y, z], pr, pr, 8);
        for (const f of [0.2, 0.5, 0.8])
          g.cylinder(
            [-hl + L * f - 0.03, y, z],
            [-hl + L * f + 0.03, y, z],
            pr + 0.03,
            pr + 0.03,
            8,
          );
      }
    }
    g.tint = [1, 1, 1];
  });
}

function pipe(ctx: DetailCtx, b: MapBrush, i: number): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const size = [x1 - x0, y1 - y0, z1 - z0];
  const axis = size[1]! >= Math.max(size[0]!, size[2]!) ? 1 : size[0]! >= size[2]! ? 0 : 2;
  const others = [0, 1, 2].filter((a) => a !== axis);
  const r = Math.min(size[others[0]!]!, size[others[1]!]!) / 2 - 0.05;
  const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  const at = (v: number): V3 => {
    const p = [...c];
    p[axis] = v;
    return p as unknown as V3;
  };
  const a = b.min[axis],
    e = b.max[axis];
  const g = ctx.get(b.material);
  g.tint = tinted(jitter(i, 0.06));
  g.cylinder(at(a), at(e), r, r, 14);
  const n = Math.max(1, Math.round((e - a) / 1.6));
  g.tint = tinted(0.78);
  for (let k = 0; k <= n; k++) {
    const v = clamp(a + ((e - a) * k) / n, a + 0.05, e - 0.05);
    g.cylinder(at(v - 0.05), at(v + 0.05), r + 0.045, r + 0.045, 14);
  }
  g.tint = [1, 1, 1];
}

function counter(ctx: DetailCtx, b: MapBrush, i: number): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const g = ctx.get(b.material);
  const top = Math.min(0.07, (y1 - y0) * 0.2);
  g.tint = tinted(jitter(i, 0.06) * 0.86);
  shadedBox(g, [x0 + 0.05, y0, z0 + 0.05], [x1 - 0.05, y1 - top, z1 - 0.05], {
    skipTop: true,
    skipBottom: true,
    base: 0.66,
  });
  g.tint = tinted(jitter(i, 0.06));
  shadedBox(g, [x0 - 0.02, y1 - top, z0 - 0.02], [x1 + 0.02, y1, z1 + 0.02]);
  g.tint = [1, 1, 1];
}

function awning(ctx: DetailCtx, b: MapBrush, i: number): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const g = ctx.get(b.material);
  const dye = AWNING_DYES[Math.floor(hash01(i, 4) * AWNING_DYES.length)]!;
  const alongX = x1 - x0 >= z1 - z0;
  const len = alongX ? x1 - x0 : z1 - z0;
  const n = ctx.detail === 'low' ? 1 : Math.max(2, Math.round(len / 0.48));
  for (let k = 0; k < n; k++) {
    const a = (alongX ? x0 : z0) + (len * k) / n,
      c = (alongX ? x0 : z0) + (len * (k + 1)) / n;
    const [ax, az, bx, bz] = alongX ? [a, z0, c, z1] : [x0, a, x1, c];
    g.tint = k % 2 ? dye : [1, 1, 1];
    g.polygon([
      [ax, y1, az],
      [ax, y1, bz],
      [bx, y1, bz],
      [bx, y1, az],
    ]);
    // Underside: darker, it only gets bounce light.
    g.tint = tinted(0.62, k % 2 ? dye : [1, 1, 1]);
    g.polygon([
      [ax, y0, az],
      [bx, y0, az],
      [bx, y0, bz],
      [ax, y0, bz],
    ]);
  }
  g.tint = tinted(0.8, dye);
  shadedBox(g, b.min, b.max, { skipTop: true, skipBottom: true });
  if (ctx.detail === 'full') {
    // Valance hanging from every edge.
    const drop = 0.2;
    shadedBox(g, [x0, y0 - drop, z0], [x1, y0, z0 + 0.02], { skipTop: true });
    shadedBox(g, [x0, y0 - drop, z1 - 0.02], [x1, y0, z1], { skipTop: true });
    shadedBox(g, [x0, y0 - drop, z0], [x0 + 0.02, y0, z1], { skipTop: true });
    shadedBox(g, [x1 - 0.02, y0 - drop, z0], [x1, y0, z1], { skipTop: true });
  }
  g.tint = [1, 1, 1];
  // A thin pole under each corner that nothing holds up (render-only, 5 cm).
  const pole = ctx.get('wood');
  pole.tint = tinted(0.7);
  for (const x of [x0 + 0.075, x1 - 0.075])
    for (const z of [z0 + 0.075, z1 - 0.075]) {
      if (ctx.solids.inside(x, y0 - 0.1, z, i)) continue;
      const ground = ctx.solids.topBelow(x, z, y0 - 0.2, i);
      if (ground === null || y0 - ground > 5) continue;
      shadedBox(pole, [x - 0.025, ground, z - 0.025], [x + 0.025, y0, z + 0.025], {
        skipBottom: true,
        skipTop: true,
        base: 0.7,
      });
      ctx.blob(x, ground, z, 0.18, 0.3);
    }
  pole.tint = [1, 1, 1];
}

function well(ctx: DetailCtx, b: MapBrush): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const g = ctx.get(b.material);
  const outer = roundLoop(x0, z0, x1, z1, 12);
  const rim = Math.min(0.24, (x1 - x0) * 0.14);
  const inner = roundLoop(x0 + rim, z0 + rim, x1 - rim, z1 - rim, 12);
  prism(g, outer, y0, y1, { skipTop: true, skipBottom: true, base: 0.66, band: 0.5 });
  const n = outer.length;
  const depth = 0.12;
  const dark = ctx.get(DARK_MATERIAL);
  for (let k = 0; k < n; k++) {
    const a = outer[k]!,
      c = outer[(k + 1) % n]!,
      ia = inner[k]!,
      ic = inner[(k + 1) % n]!;
    // Flat rim, then the inside of the shaft down to the water.
    g.polygon([
      [a[0], y1, a[1]],
      [c[0], y1, c[1]],
      [ic[0], y1, ic[1]],
      [ia[0], y1, ia[1]],
    ]);
    g.polygon(
      [
        [ia[0], y1, ia[1]],
        [ic[0], y1, ic[1]],
        [ic[0], y1 - depth, ic[1]],
        [ia[0], y1 - depth, ia[1]],
      ],
      [0.8, 0.8, 0.4, 0.4],
    );
  }
  dark.polygon(inner.map((p) => [p[0], y1 - depth, p[1]] as V3));
}

function plainBox(ctx: DetailCtx, b: MapBrush, i: number): void {
  const g = ctx.get(b.material);
  g.tint = tinted(jitter(i, 0.04));
  shadedBox(g, b.min, b.max, { base: 0.7, band: 0.9 });
  g.tint = [1, 1, 1];
}

// ---------- street, yard and interior furniture ----------

/** One vertical side of a box: the plane `at` along the `thin` axis, facing `dir`, spanning l0..l1. */
interface Face {
  thin: 0 | 2;
  at: number;
  dir: 1 | -1;
  l0: number;
  l1: number;
}

function sideFaces(b: MapBrush): Face[] {
  return [
    { thin: 0, at: b.min[0], dir: -1, l0: b.min[2], l1: b.max[2] },
    { thin: 0, at: b.max[0], dir: 1, l0: b.min[2], l1: b.max[2] },
    { thin: 2, at: b.min[2], dir: -1, l0: b.min[0], l1: b.max[0] },
    { thin: 2, at: b.max[2], dir: 1, l0: b.min[0], l1: b.max[0] },
  ];
}

/** The faces along the box's longer horizontal side (all four when it is nearly square). */
function longFaces(b: MapBrush): Face[] {
  const w = b.max[0] - b.min[0],
    d = b.max[2] - b.min[2];
  return sideFaces(b).filter((f) => Math.abs(w - d) < 0.3 || (f.thin === 0) === d > w);
}

/** False when the face is buried in (or flush against) another brush. */
function faceOpen(ctx: DetailCtx, b: MapBrush, i: number, f: Face): boolean {
  const p = onWall(f.thin, (f.l0 + f.l1) / 2, (b.min[1] + b.max[1]) / 2, f.at + f.dir * 0.15);
  return !ctx.solids.inside(p[0], p[1], p[2], i);
}

/** Box on a face: from `inset` behind the face plane to `proud` in front of it (negative = recessed). */
function faceBox(
  g: GeometryBuilder,
  f: Face,
  la: number,
  lb: number,
  ya: number,
  yb: number,
  inset: number,
  proud: number,
  o: PrismOpts = {},
): void {
  const t0 = f.dir > 0 ? f.at - inset : f.at - proud;
  const t1 = f.dir > 0 ? f.at + proud : f.at + inset;
  wallBox(g, f.thin, la, lb, ya, yb, t0, t1, o);
}

/** Disc on a face, from `from` to `to` along the outward normal; only the outer cap is drawn. */
function faceDisc(
  g: GeometryBuilder,
  f: Face,
  l: number,
  y: number,
  r: number,
  from: number,
  to: number,
  segments = 12,
): void {
  g.cylinder(
    onWall(f.thin, l, y, f.at + f.dir * from),
    onWall(f.thin, l, y, f.at + f.dir * to),
    r,
    r,
    segments,
    false,
    true,
  );
}

/** Faded paint colors for dumpsters (multiplied into the metal). */
const DUMPSTER_PAINT: V3[] = [
  [0.5, 0.78, 0.55],
  [0.5, 0.64, 0.9],
];

function dumpster(ctx: DetailCtx, b: MapBrush, i: number): void {
  const { placement, L, W, H } = alongLongAxis(b, false);
  ctx.place(placement, () => {
    const g = ctx.get(b.material);
    const dark = ctx.get(DARK_MATERIAL);
    const hl = L / 2,
      hw = W / 2;
    const paint = DUMPSTER_PAINT[Math.floor(hash01(i, 3) * DUMPSTER_PAINT.length)]!;
    const k = jitter(i, 0.08);
    const lid = Math.min(0.14, H * 0.12);
    const rim = H - lid - 0.08;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const x = sx * (hl - 0.2);
        dark.cylinder(
          [x, 0.08, sz * (hw - 0.14)],
          [x, 0.08, sz * (hw - 0.03)],
          0.08,
          0.08,
          8,
          false,
        );
      }
    // Tapered tub, a rim band, and a plastic lid that ends at the box's top.
    g.tint = tinted(k, paint);
    prism(g, rectLoop(-hl + 0.12, -hw + 0.05, hl - 0.12, hw - 0.05), 0.12, rim, {
      topLoop: rectLoop(-hl + 0.02, -hw + 0.02, hl - 0.02, hw - 0.02),
      skipTop: true,
      base: 0.6,
    });
    g.tint = tinted(k * 0.8, paint);
    shadedBox(g, [-hl, rim, -hw], [hl, H - lid, hw]);
    if (ctx.detail === 'full') {
      for (const sz of [-1, 1])
        for (const fx of [-0.25, 0.25])
          shadedBox(
            g,
            [fx * L - 0.03, 0.2, sz > 0 ? hw - 0.05 : -hw],
            [fx * L + 0.03, rim, sz > 0 ? hw : -hw + 0.05],
            { skipTop: true },
          );
      // Lifting pockets on both ends.
      for (const sx of [-1, 1])
        shadedBox(
          g,
          [sx > 0 ? hl - 0.07 : -hl, H * 0.45, -Math.min(0.3, hw * 0.6)],
          [sx > 0 ? hl : -hl + 0.07, H * 0.45 + 0.14, Math.min(0.3, hw * 0.6)],
        );
    }
    g.tint = [1, 1, 1];
    prism(dark, rectLoop(-hl + 0.01, -hw + 0.01, hl - 0.01, hw - 0.01), H - lid, H, {
      topLoop: rectLoop(-hl + 0.04, -hw + 0.07, hl - 0.04, hw - 0.07),
      skipBottom: true,
    });
  });
}

function planter(ctx: DetailCtx, b: MapBrush, i: number): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const h = y1 - y0;
  const g = ctx.get(b.material);
  const rim = Math.min(0.12, h * 0.15),
    green = Math.min(0.16, h * 0.2);
  g.tint = tinted(jitter(i, 0.05) * 0.92);
  shadedBox(g, [x0 + 0.04, y0, z0 + 0.04], [x1 - 0.04, y1 - green - rim, z1 - 0.04], {
    skipTop: true,
    skipBottom: true,
    base: 0.66,
    band: 0.4,
  });
  g.tint = tinted(jitter(i, 0.05));
  shadedBox(g, [x0, y1 - green - rim, z0], [x1, y1 - green, z1]);
  g.tint = [1, 1, 1];
  // Clipped greenery, flush with the top of the collision box.
  const leaf = ctx.get('canvas');
  const alongX = x1 - x0 >= z1 - z0;
  const len = alongX ? x1 - x0 : z1 - z0;
  const n = ctx.detail === 'low' ? 1 : Math.max(1, Math.round(len / 0.7));
  for (let q = 0; q < n; q++) {
    const a = (alongX ? x0 : z0) + 0.07 + ((len - 0.14) * q) / n,
      c = (alongX ? x0 : z0) + 0.07 + ((len - 0.14) * (q + 1)) / n;
    const [ax, az, bx, bz] = alongX ? [a, z0 + 0.07, c, z1 - 0.07] : [x0 + 0.07, a, x1 - 0.07, c];
    const r = hash01(i, q, 9);
    leaf.tint = [0.22 + 0.08 * r, 0.4 + 0.12 * r, 0.2];
    const cut = Math.min(0.08, (bx - ax) * 0.2, (bz - az) * 0.2);
    prism(leaf, chamferLoop(ax, az, bx, bz, [cut, cut, cut, cut]), y1 - green, y1, {
      skipBottom: true,
      base: 0.6,
    });
  }
  leaf.tint = [1, 1, 1];
}

/** A cabin: plinth, corner posts, glazing on every open face, and a roof slab. */
function booth(ctx: DetailCtx, b: MapBrush, i: number): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const h = y1 - y0;
  const g = ctx.get(b.material);
  const glass = ctx.get('storefront_glass');
  const k = jitter(i, 0.05);
  const roof = Math.min(0.18, h * 0.1),
    plinth = Math.min(0.12, h * 0.08);
  // Phone booths and bus shelters are glazed almost to the ground; the others have a window band.
  const tall = has(b, 'phone-booth', 'bus-shelter');
  g.tint = tinted(k * 0.6);
  shadedBox(g, [x0, y0, z0], [x1, y0 + plinth, z1], { skipBottom: true });
  g.tint = tinted(k);
  shadedBox(g, [x0 + 0.04, y0 + plinth, z0 + 0.04], [x1 - 0.04, y1 - roof, z1 - 0.04], {
    skipTop: true,
    skipBottom: true,
    base: 0.72,
    band: 0.6,
  });
  g.tint = tinted(k * 0.78);
  shadedBox(g, [x0 - 0.03, y1 - roof, z0 - 0.03], [x1 + 0.03, y1, z1 + 0.03]);
  const wa = y0 + (tall ? 0.3 : Math.min(1.05, h * 0.42)),
    wb = y1 - roof - (tall ? 0.12 : Math.max(0.3, h * 0.18));
  for (const f of sideFaces(b)) {
    g.tint = tinted(k * 0.7);
    for (const l of [f.l0, f.l1 - 0.09])
      faceBox(g, f, l, l + 0.09, y0 + plinth, y1 - roof, 0.04, 0, {
        skipTop: true,
        skipBottom: true,
      });
    const span = f.l1 - f.l0 - 0.32;
    if (!faceOpen(ctx, b, i, f) || span < 0.5 || wb - wa < 0.3) continue;
    glass.tint = tinted(0.82 + 0.18 * hash01(i, f.at, f.thin));
    faceBox(glass, f, f.l0 + 0.16, f.l1 - 0.16, wa, wb, 0.04, -0.015);
    if (ctx.detail !== 'full') continue;
    const n = Math.max(1, Math.round(span / (tall ? 0.9 : 1.2)));
    g.tint = tinted(k * 0.62);
    for (let q = 1; q < n; q++) {
      const l = f.l0 + 0.16 + (span * q) / n;
      faceBox(g, f, l - 0.025, l + 0.025, wa, wb, 0.04, 0, { skipTop: true, skipBottom: true });
    }
    if (!tall) faceBox(g, f, f.l0 + 0.1, f.l1 - 0.1, wa - 0.07, wa, 0.04, 0.04);
  }
  g.tint = [1, 1, 1];
  glass.tint = [1, 1, 1];
}

function acUnit(ctx: DetailCtx, b: MapBrush, i: number): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const h = y1 - y0;
  const g = ctx.get(b.material);
  const dark = ctx.get(DARK_MATERIAL);
  const k = jitter(i, 0.05);
  const feet = Math.min(0.08, h * 0.1);
  for (const x of [x0 + 0.05, x1 - 0.2])
    for (const z of [z0 + 0.05, z1 - 0.2])
      shadedBox(dark, [x, y0, z], [x + 0.15, y0 + feet, z + 0.15], {
        skipBottom: true,
        skipTop: true,
      });
  g.tint = tinted(k * 1.05);
  shadedBox(g, [x0 + 0.02, y0 + feet, z0 + 0.02], [x1 - 0.02, y1 - 0.05, z1 - 0.02], {
    skipTop: true,
    base: 0.75,
  });
  g.tint = tinted(k * 0.85);
  shadedBox(g, [x0, y1 - 0.05, z0], [x1, y1, z1]);
  // Fan grille on top, barely proud of the lid.
  const cx = (x0 + x1) / 2,
    cz = (z0 + z1) / 2;
  const r = Math.min(x1 - x0, z1 - z0) * 0.36;
  dark.cylinder([cx, y1, cz], [cx, y1 + 0.012, cz], r, r, 14, false, true);
  g.cylinder([cx, y1 + 0.012, cz], [cx, y1 + 0.018, cz], r * 0.22, r * 0.22, 8, false, true);
  if (ctx.detail === 'full')
    for (const f of longFaces(b)) {
      if (!faceOpen(ctx, b, i, f)) continue;
      const ya = y0 + feet + 0.1,
        yb = y1 - 0.15;
      if (yb - ya < 0.2) continue;
      faceBox(dark, f, f.l0 + 0.1, f.l1 - 0.1, ya, yb, 0.02, -0.012);
      g.tint = tinted(k * 0.9);
      for (let q = 0; q < 4; q++) {
        const y = ya + ((yb - ya) * (q + 0.5)) / 4;
        faceBox(g, f, f.l0 + 0.1, f.l1 - 0.1, y - 0.018, y + 0.018, 0.012, -0.002);
      }
    }
  g.tint = [1, 1, 1];
}

/** Carcass shared by lockers and appliance banks: a body 2 cm inside the box and a full-size top. */
function carcass(ctx: DetailCtx, b: MapBrush, k: number): GeometryBuilder {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const g = ctx.get(b.material);
  g.tint = tinted(k * 0.8);
  shadedBox(g, [x0 + 0.02, y0, z0 + 0.02], [x1 - 0.02, y1 - 0.04, z1 - 0.02], {
    skipTop: true,
    skipBottom: true,
    base: 0.7,
  });
  shadedBox(g, [x0, y1 - 0.04, z0], [x1, y1, z1]);
  return g;
}

function lockers(ctx: DetailCtx, b: MapBrush, i: number): void {
  const y0 = b.min[1],
    y1 = b.max[1];
  const k = jitter(i, 0.05);
  const g = carcass(ctx, b, k);
  const dark = ctx.get(DARK_MATERIAL);
  const kick = Math.min(0.1, (y1 - y0) * 0.06);
  for (const f of longFaces(b)) {
    if (!faceOpen(ctx, b, i, f)) continue;
    const len = f.l1 - f.l0;
    const n = Math.max(1, Math.round(len / 0.45));
    for (let q = 0; q < n; q++) {
      const la = f.l0 + (len * q) / n,
        lb = f.l0 + (len * (q + 1)) / n;
      g.tint = tinted(k * (0.86 + 0.2 * hash01(i, q, f.at)));
      faceBox(g, f, la + 0.015, lb - 0.015, y0 + kick, y1 - 0.07, 0.02, 0, { skipBottom: true });
      if (ctx.detail !== 'full' || y1 - y0 < 1.2) continue;
      for (const y of [y1 - 0.3, y1 - 0.37])
        faceBox(dark, f, la + 0.08, lb - 0.08, y, y + 0.03, 0, 0.006);
      const ym = (y0 + y1) / 2;
      faceBox(dark, f, lb - 0.09, lb - 0.06, ym - 0.06, ym + 0.06, 0, 0.018);
    }
  }
  g.tint = [1, 1, 1];
}

function appliance(ctx: DetailCtx, b: MapBrush, i: number): void {
  const y0 = b.min[1],
    y1 = b.max[1];
  const h = y1 - y0;
  const k = jitter(i, 0.05);
  const g = carcass(ctx, b, k);
  const dark = ctx.get(DARK_MATERIAL);
  const panel = ctx.get('plaster');
  const rows = h >= 1.7 ? 2 : 1;
  const strip = Math.min(0.16, h * 0.12);
  const ya = y0 + 0.06,
    yb = y1 - strip - 0.02;
  for (const f of longFaces(b)) {
    if (!faceOpen(ctx, b, i, f)) continue;
    const len = f.l1 - f.l0;
    const n = Math.max(1, Math.round(len / 0.8));
    for (let q = 0; q < n; q++) {
      const la = f.l0 + (len * q) / n,
        lb = f.l0 + (len * (q + 1)) / n;
      panel.tint = tinted(0.88 + 0.1 * hash01(i, q, f.at));
      faceBox(panel, f, la + 0.02, lb - 0.02, ya, yb, 0.02, 0);
      if (ctx.detail !== 'full') continue;
      const rad = Math.min((lb - la) * 0.32, ((yb - ya) / rows) * 0.36);
      g.tint = tinted(k * 0.9);
      for (let r = 0; r < rows; r++) {
        const cy = ya + ((yb - ya) * (r + 0.5)) / rows;
        faceDisc(g, f, (la + lb) / 2, cy, rad, 0, 0.03);
        faceDisc(dark, f, (la + lb) / 2, cy, rad * 0.78, 0.03, 0.036);
      }
    }
    faceBox(dark, f, f.l0 + 0.03, f.l1 - 0.03, y1 - strip, y1 - 0.05, 0.02, 0.004);
  }
  g.tint = [1, 1, 1];
  panel.tint = [1, 1, 1];
}

/**
 * Shelving or a pallet rack. The collision is a solid box, so the unit is drawn full of goods in front of
 * a dark core: nothing suggests you could see or shoot through it.
 */
function shelf(ctx: DetailCtx, b: MapBrush, i: number): void {
  const thin = thinAxis(b, 1.6);
  if (thin === -1) return plainBox(ctx, b, i);
  const long = thin === 0 ? 2 : 0;
  const l0 = b.min[long],
    l1 = b.max[long],
    t0 = b.min[thin],
    t1 = b.max[thin],
    y0 = b.min[1],
    y1 = b.max[1];
  const h = y1 - y0,
    len = l1 - l0;
  const rack = h > 3.5 || has(b, 'rack', 'pallet-rack');
  const bay = rack ? 2.7 : 0.9,
    lvl = rack ? 1.35 : 0.45,
    post = rack ? 0.1 : 0.05,
    board = rack ? 0.1 : 0.04;
  const full = ctx.detail === 'full';
  const g = ctx.get(b.material);
  const k = jitter(i, 0.05);
  const din = Math.min(rack ? 0.2 : 0.12, (t1 - t0) * 0.25);
  g.tint = tinted(k * (full ? 0.42 : 0.7));
  wallBox(g, thin, l0 + 0.01, l1 - 0.01, y0, y1 - board, t0 + din, t1 - din, {
    skipTop: true,
    skipBottom: true,
  });
  g.tint = tinted(k);
  const nb = Math.max(1, Math.round(len / bay)),
    nl = Math.max(1, Math.round(h / lvl));
  for (let q = 0; q <= nb; q++) {
    const l = clamp(l0 + (len * q) / nb, l0 + post / 2, l1 - post / 2);
    wallBox(g, thin, l - post / 2, l + post / 2, y0, y1 - board, t0, t1, {
      skipBottom: true,
      skipTop: true,
    });
  }
  for (let r = 1; r <= nl; r++) {
    const y = y0 + (h * r) / nl;
    wallBox(g, thin, l0, l1, y - board, y, t0, t1);
  }
  g.tint = [1, 1, 1];
  if (!full) return;
  const goods = ['wood_crate', rack ? 'wood_crate' : 'canvas', 'wood_crate'];
  for (const f of sideFaces(b)) {
    if (f.thin !== thin || !faceOpen(ctx, b, i, f)) continue;
    for (let q = 0; q < nb; q++)
      for (let r = 0; r < nl; r++) {
        const rnd = (s: number) => hash01(i * 7 + q, r * 3 + s, f.at);
        if (rnd(1) < 0.15) continue; // an empty slot
        const la = l0 + (len * q) / nb + post / 2 + 0.03,
          lb = l0 + (len * (q + 1)) / nb - post / 2 - 0.03;
        const ya = y0 + (h * r) / nl,
          yb = y0 + (h * (r + 1)) / nl - board - 0.04;
        if (lb - la < 0.2 || yb - ya < 0.12) continue;
        const wv = (lb - la) * (0.55 + 0.42 * rnd(2));
        const off = (lb - la - wv) * rnd(3);
        const hv = (yb - ya) * (0.5 + 0.45 * rnd(4));
        const m = ctx.get(goods[Math.floor(rnd(5) * goods.length)]!);
        m.tint = tinted(0.72 + 0.3 * rnd(6));
        faceBox(m, f, la + off, la + off + wv, ya, ya + hv, din, -0.03, { skipBottom: true });
        m.tint = [1, 1, 1];
      }
  }
}

/** Jersey-barrier units end to end; plastic (orange) ones alternate with white. */
function barrier(ctx: DetailCtx, b: MapBrush, i: number): void {
  const { placement, L, W, H } = alongLongAxis(b, false);
  ctx.place(placement, () => {
    const orange = b.material === 'barrier_orange';
    const n = Math.max(1, Math.round(L / 2));
    const u = L / n;
    const hw = W / 2;
    const top = Math.max(0.05, W * 0.2);
    const foot = H * 0.2;
    const dark = ctx.get(DARK_MATERIAL);
    for (let q = 0; q < n; q++) {
      const g = ctx.get(orange && q % 2 === 1 ? 'plaster' : b.material);
      const xa = -L / 2 + u * q + (q ? 0.012 : 0),
        xb = -L / 2 + u * (q + 1) - (q < n - 1 ? 0.012 : 0);
      g.tint = tinted(0.9 + 0.12 * hash01(i, q));
      const loop = rectLoop(xa, -hw, xb, hw);
      prism(g, loop, 0, foot, { skipBottom: true, skipTop: true, base: 0.66 });
      prism(g, loop, foot, H, {
        topLoop: rectLoop(xa + 0.02, -top, xb - 0.02, top),
        skipBottom: true,
      });
      g.tint = [1, 1, 1];
      if (ctx.detail === 'full' && H >= 0.6)
        for (const fx of [0.28, 0.72]) {
          const x = xa + (xb - xa) * fx;
          shadedBox(dark, [x - 0.1, 0, -hw - 0.006], [x + 0.1, 0.07, hw + 0.006], {
            skipBottom: true,
          });
        }
    }
  });
}

/** Site hoarding, fence or billboard: framed panels between posts, on concrete feet. */
function hoarding(ctx: DetailCtx, b: MapBrush, i: number): void {
  const thin = thinAxis(b, 0.8);
  if (thin === -1) return plainBox(ctx, b, i);
  const long = thin === 0 ? 2 : 0;
  const l0 = b.min[long],
    l1 = b.max[long],
    t0 = b.min[thin],
    t1 = b.max[thin],
    y0 = b.min[1],
    y1 = b.max[1];
  const len = l1 - l0;
  const g = ctx.get(b.material);
  const k = jitter(i, 0.04);
  const ins = Math.min(0.1, (t1 - t0) * 0.3);
  const n = Math.max(1, Math.round(len / 1.2));
  for (let q = 0; q < n; q++) {
    g.tint = tinted(k * (0.9 + 0.14 * hash01(i, q)));
    wallBox(
      g,
      thin,
      l0 + (len * q) / n,
      l0 + (len * (q + 1)) / n,
      y0 + 0.06,
      y1 - 0.06,
      t0 + ins,
      t1 - ins,
      { skipTop: true, skipBottom: true, base: 0.75, band: 0.5 },
    );
  }
  g.tint = tinted(k * 0.66);
  wallBox(g, thin, l0, l1, y1 - 0.07, y1, t0, t1);
  wallBox(g, thin, l0, l1, y0, y0 + 0.07, t0, t1, { skipBottom: true });
  for (let q = 0; q <= n; q++) {
    const l = clamp(l0 + (len * q) / n, l0 + 0.04, l1 - 0.04);
    wallBox(g, thin, l - 0.04, l + 0.04, y0 + 0.07, y1 - 0.07, t0, t1, {
      skipTop: true,
      skipBottom: true,
    });
  }
  g.tint = [1, 1, 1];
  if (ctx.detail !== 'full' || len < 1.2) return;
  const foot = ctx.get('concrete');
  foot.tint = tinted(0.8);
  for (let q = 0; q <= n; q += 2) {
    const l = clamp(l0 + (len * q) / n, l0 + 0.25, l1 - 0.25);
    wallBox(foot, thin, l - 0.25, l + 0.25, y0, y0 + 0.16, t0 - 0.03, t1 + 0.03, {
      skipBottom: true,
    });
  }
  foot.tint = [1, 1, 1];
}

/** Round things that stand on their end: a mooring bollard, a cable reel, a coil of rope. */
function spool(ctx: DetailCtx, b: MapBrush, i: number, kind: 'bollard' | 'reel' | 'coil'): void {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const cx = (x0 + x1) / 2,
    cz = (z0 + z1) / 2;
  const R = Math.min(x1 - x0, z1 - z0) / 2;
  const h = y1 - y0;
  const g = ctx.get(b.material);
  const dark = ctx.get(DARK_MATERIAL);
  const k = jitter(i, 0.06);
  const at = (y: number): V3 => [cx, y, cz];
  if (kind === 'bollard') {
    g.tint = tinted(k * 0.8);
    g.cylinder(at(y0), at(y0 + 0.06), R, R, 12, false, true);
    g.tint = tinted(k);
    g.cylinder(at(y0 + 0.06), at(y1 - h * 0.34), R * 0.55, R * 0.55, 12, false, false);
    g.cylinder(at(y1 - h * 0.34), at(y1 - h * 0.2), R * 0.55, R, 12, false, false);
    g.cylinder(at(y1 - h * 0.2), at(y1), R, R * 0.9, 12, false, true);
  } else if (kind === 'reel') {
    const fl = Math.min(0.09, h * 0.06);
    g.tint = tinted(k);
    g.cylinder(at(y0), at(y0 + fl), R, R, 16, false, true);
    g.cylinder(at(y1 - fl), at(y1), R, R, 16, true, true);
    dark.cylinder(at(y0 + fl), at(y1 - fl), R * 0.66, R * 0.66, 16, false, false);
    dark.cylinder(at(y1), at(y1 + 0.012), R * 0.16, R * 0.16, 8, false, true);
  } else {
    const tone: V3 = [1, 0.9, 0.68];
    const turns = Math.max(2, Math.round(h / 0.2));
    for (let t = 0; t < turns; t++) {
      const r = t % 2 ? R - 0.03 : R;
      g.tint = tinted(k * (t % 2 ? 0.9 : 1.04), tone);
      g.cylinder(at(y0 + (h * t) / turns), at(y0 + (h * (t + 1)) / turns), r, r, 14, false, true);
    }
    dark.cylinder(at(y1), at(y1 + 0.012), R * 0.4, R * 0.4, 12, false, true);
  }
  g.tint = [1, 1, 1];
}

/** Frame with +x along (fx, fz), origin at the box's base center; L runs along the facing. */
function facingFrame(
  b: MapBrush,
  fx: number,
  fz: number,
): { placement: Placement; L: number; W: number; H: number } {
  const w = b.max[0] - b.min[0],
    d = b.max[2] - b.min[2];
  return {
    placement: {
      pos: [(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2],
      yaw: Math.atan2(-fz, fx),
      scale: [1, 1, 1],
    },
    L: fx !== 0 ? w : d,
    W: fx !== 0 ? d : w,
    H: b.max[1] - b.min[1],
  };
}

/**
 * A forklift from one or two brushes tagged `forklift`: the tall one is the truck (counterweight, seat,
 * overhead guard, mast), a low one touching it is the pair of forks carrying a pallet.
 */
function forklift(ctx: DetailCtx, b: MapBrush, i: number): void {
  const tall = (o: MapBrush) => o.max[1] - o.min[1] > 1;
  const other = ctx.solids.boxes.find(
    (o) =>
      o !== b &&
      has(o, 'forklift') &&
      tall(o) !== tall(b) &&
      [0, 1, 2].every((a) => o.min[a]! <= b.max[a]! + 0.05 && b.min[a]! <= o.max[a]! + 0.05),
  );
  // Direction from the truck to its forks.
  let fx = b.max[0] - b.min[0] >= b.max[2] - b.min[2] ? 1 : 0,
    fz = 1 - fx;
  if (other) {
    const [body, forks] = tall(b) ? [b, other] : [other, b];
    const dx = (forks.min[0] + forks.max[0] - body.min[0] - body.max[0]) / 2,
      dz = (forks.min[2] + forks.max[2] - body.min[2] - body.max[2]) / 2;
    fx = Math.abs(dx) >= Math.abs(dz) ? (dx < 0 ? -1 : 1) : 0;
    fz = fx === 0 ? (dz < 0 ? -1 : 1) : 0;
  }
  const { placement, L, W, H } = facingFrame(b, fx, fz);
  const hl = L / 2,
    hw = W / 2;
  ctx.place(placement, () => {
    const dark = ctx.get(DARK_MATERIAL);
    const steel = ctx.get('rusted_metal');
    if (!tall(b)) {
      // Forks, lifted a hand's breadth, with a pallet whose deck is the top of the collision box.
      const zt = Math.max(0.1, Math.min(hw - 0.15, 0.45));
      steel.tint = tinted(0.6);
      for (const z of [-zt, zt]) {
        shadedBox(steel, [-hl, H - 0.19, z - 0.07], [hl - 0.05, H - 0.12, z + 0.07]);
        shadedBox(steel, [-hl, 0.05, z - 0.07], [-hl + 0.06, H - 0.19, z + 0.07], {
          skipTop: true,
        });
      }
      steel.tint = [1, 1, 1];
      const wood = ctx.get('wood');
      wood.tint = tinted(0.78);
      for (const z of [-hw + 0.1, 0, hw - 0.1])
        shadedBox(wood, [-hl + 0.08, H - 0.12, z - 0.05], [hl - 0.02, H - 0.03, z + 0.05]);
      const boards = Math.max(3, Math.round(L / 0.24));
      for (let q = 0; q < boards; q++) {
        const x = -hl + 0.14 + ((L - 0.22) * q) / (boards - 1);
        wood.tint = tinted(0.75 + 0.25 * hash01(i, q));
        shadedBox(wood, [x - 0.06, H - 0.03, -hw + 0.02], [x + 0.06, H, hw - 0.02]);
      }
      wood.tint = [1, 1, 1];
      return;
    }
    const g = ctx.get(b.material);
    const k = jitter(i, 0.05);
    const rf = Math.min(0.36, H * 0.18),
      rr = rf * 0.8;
    const deck = rf * 2 + 0.04;
    const cw = Math.min(0.4, L * 0.3);
    for (const sz of [-1, 1]) {
      dark.cylinder(
        [hl - rf - 0.14, rf, sz * (hw - 0.3)],
        [hl - rf - 0.14, rf, sz * hw],
        rf,
        rf,
        12,
        false,
      );
      dark.cylinder(
        [-hl + rr + 0.1, rr, sz * (hw - 0.26)],
        [-hl + rr + 0.1, rr, sz * (hw - 0.02)],
        rr,
        rr,
        12,
        false,
      );
    }
    // Chassis between the wheels, a deck over them, and the counterweight at the back.
    g.tint = tinted(k);
    shadedBox(g, [-hl + 0.03, 0.2, -hw + 0.32], [hl - 0.14, deck - 0.08, hw - 0.32], { base: 0.6 });
    shadedBox(g, [-hl + 0.03, deck - 0.08, -hw + 0.02], [hl - 0.14, deck, hw - 0.02]);
    g.tint = tinted(k * 0.85);
    prism(
      g,
      chamferLoop(-hl, -hw + 0.06, -hl + cw, hw - 0.06, [0.02, 0.02, 0.1, 0.1]),
      0.28,
      Math.min(H * 0.58, deck + 0.5),
      { base: 0.7 },
    );
    // Seat, steering column and wheel.
    shadedBox(dark, [-hl + cw, deck, -0.25], [-hl + cw + 0.45, deck + 0.12, 0.25], {
      skipBottom: true,
    });
    shadedBox(dark, [-hl + cw, deck + 0.12, -0.25], [-hl + cw + 0.1, deck + 0.6, 0.25]);
    dark.beam([hl - 0.42, deck, 0], [hl - 0.52, deck + 0.5, 0], 0.05);
    dark.cylinder([hl - 0.52, deck + 0.5, 0], [hl - 0.55, deck + 0.54, 0], 0.16, 0.16, 10);
    // Overhead guard: four posts and a roof at the top of the box.
    const zc = Math.min(hw - 0.12, 0.62);
    g.tint = tinted(k * 0.9);
    for (const z of [-zc, zc]) {
      g.beam([-hl + cw * 0.6, deck, z], [-hl + cw * 0.6, H - 0.05, z], 0.07);
      g.beam([hl - 0.2, deck, z], [hl - 0.36, H - 0.05, z], 0.07);
    }
    shadedBox(g, [-hl + 0.12, H - 0.06, -zc - 0.06], [hl - 0.26, H, zc + 0.06]);
    g.tint = [1, 1, 1];
    // Mast: two channels, cross members, and the fork carriage with its load backrest.
    const zm = Math.min(hw - 0.1, 0.42);
    steel.tint = tinted(0.6);
    for (const z of [-zm, zm])
      shadedBox(steel, [hl - 0.12, 0.08, z - 0.05], [hl, H, z + 0.05], { base: 0.7 });
    for (const y of [0.5, H - 0.14])
      shadedBox(steel, [hl - 0.1, y, -zm + 0.05], [hl - 0.02, y + 0.1, zm - 0.05]);
    shadedBox(steel, [hl - 0.05, 0.12, -zm - 0.12], [hl, 0.7, zm + 0.12]);
    for (const y of [0.95, 1.25])
      if (y + 0.06 < H) shadedBox(steel, [hl - 0.04, y, -zm - 0.12], [hl, y + 0.06, zm + 0.12]);
    steel.tint = [1, 1, 1];
  });
}

/** The cab of a multi-brush truck, facing (fx, fz): away from the trailer. */
function cab(ctx: DetailCtx, b: MapBrush, i: number, dir: XZ): void {
  const { placement, L, W, H } = facingFrame(b, dir[0], dir[1]);
  const hl = L / 2,
    hw = W / 2;
  ctx.place(placement, () => {
    const g = ctx.get(b.material);
    const dark = ctx.get(DARK_MATERIAL);
    const k = jitter(i, 0.06);
    const r = Math.min(0.48, H * 0.2);
    const belt = H * 0.5;
    for (const sz of [-1, 1]) {
      const x = hl - r - 0.3;
      dark.cylinder([x, r, sz * (hw - 0.25)], [x, r, sz * (hw + 0.03)], r, r, 12, false, true);
    }
    g.tint = tinted(k);
    shadedBox(g, [-hl, r * 0.75, -hw + 0.04], [hl - 0.04, belt, hw - 0.04], { base: 0.6 });
    shadedBox(g, [-hl + 0.05, belt, -hw + 0.07], [hl - 0.1, H, hw - 0.07], { skipBottom: true });
    g.tint = [1, 1, 1];
    // Bumper, grille, windscreen and side windows.
    shadedBox(dark, [hl - 0.08, r * 0.75, -hw + 0.06], [hl, r * 0.75 + 0.25, hw - 0.06]);
    shadedBox(dark, [hl - 0.05, r * 0.75 + 0.33, -hw + 0.4], [hl - 0.02, belt - 0.08, hw - 0.4]);
    shadedBox(dark, [hl - 0.105, belt + 0.14, -hw + 0.2], [hl - 0.08, H - 0.22, hw - 0.2]);
    for (const sz of [-1, 1])
      shadedBox(
        dark,
        [-hl + L * 0.3, belt + 0.14, sz > 0 ? hw - 0.075 : -hw + 0.05],
        [hl - 0.3, H - 0.22, sz > 0 ? hw - 0.05 : -hw + 0.075],
      );
  });
}

/**
 * The side of a ship: too thick to be a wall. The face toward the map gets a red boot-top, a white
 * waterline, rows of plates with slightly different tones, a rub rail and a gunwale.
 */
function hull(ctx: DetailCtx, b: MapBrush, i: number): void {
  const g = ctx.get(b.material);
  const thin: 0 | 2 = b.max[0] - b.min[0] <= b.max[2] - b.min[2] ? 0 : 2;
  const long = thin === 0 ? 2 : 0;
  const mid = (ctx.map.bounds.min[thin] + ctx.map.bounds.max[thin]) / 2;
  const dir = (b.min[thin] + b.max[thin]) / 2 < mid ? 1 : -1;
  const f: Face = {
    thin,
    at: dir > 0 ? b.max[thin] : b.min[thin],
    dir,
    l0: b.min[long],
    l1: b.max[long],
  };
  const y0 = b.min[1],
    y1 = b.max[1];
  const h = y1 - y0,
    len = f.l1 - f.l0;
  g.tint = tinted(0.68);
  shadedBox(g, b.min, b.max, { base: 0.8 });
  const boot = Math.min(1.3, h * 0.14),
    cap = Math.min(0.5, h * 0.06);
  const red = ctx.get('rusted_metal');
  red.tint = tinted(0.82, [1, 0.72, 0.64]);
  faceBox(red, f, f.l0, f.l1, y0, y0 + boot, 0.01, 0.03, { skipBottom: true, base: 0.6 });
  red.tint = [1, 1, 1];
  const white = ctx.get('plaster');
  white.tint = tinted(0.8);
  faceBox(white, f, f.l0, f.l1, y0 + boot, y0 + boot + 0.16, 0.01, 0.035);
  white.tint = [1, 1, 1];
  const ya = y0 + boot + 0.16,
    yb = y1 - cap;
  const low = ctx.detail === 'low';
  const rows = low ? 1 : Math.max(1, Math.round((yb - ya) / 2.4)),
    cols = Math.max(1, Math.round(len / (low ? 14 : 6)));
  const seam = low ? 0 : 0.05;
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++) {
      g.tint = tinted(0.86 + 0.22 * hash01(i, c, r));
      faceBox(
        g,
        f,
        f.l0 + (len * c) / cols + (c ? seam : 0),
        f.l0 + (len * (c + 1)) / cols,
        ya + ((yb - ya) * r) / rows + (r ? seam : 0),
        ya + ((yb - ya) * (r + 1)) / rows,
        0.01,
        0.03,
        { skipTop: true, skipBottom: true, base: 0.9 },
      );
    }
  g.tint = tinted(0.55);
  const rail = ya + (yb - ya) * 0.3;
  faceBox(g, f, f.l0, f.l1, rail - 0.15, rail + 0.15, 0.01, 0.07);
  g.tint = tinted(0.6);
  faceBox(g, f, f.l0, f.l1, yb, y1 + 0.012, 0.01, 0.06);
  g.tint = [1, 1, 1];
}

// ---------- passes over all brushes ----------

/** Door and window casings around every gap under a lintel in a wall. */
function openings(ctx: DetailCtx): void {
  const { solids } = ctx;
  solids.boxes.forEach((b, i) => {
    if (styleFor(b) !== 'wall') return;
    const thin = thinAxis(b, 0.7);
    if (thin === -1) return;
    const long = thin === 0 ? 2 : 0;
    const l0 = b.min[long],
      l1 = b.max[long],
      t0 = b.min[thin],
      t1 = b.max[thin];
    if (l1 - l0 > 4.2 || l1 - l0 < 0.5) return;
    const c = onWall(thin, (l0 + l1) / 2, 0, (t0 + t1) / 2);
    const bottom = solids.topBelow(c[0], c[2], b.min[1], i);
    if (bottom === null) return;
    const gap = b.min[1] - bottom;
    if (gap < 0.7 || gap > 3.6) return;
    const midY = bottom + gap / 2;
    const tc = (t0 + t1) / 2;
    // A real opening has a solid jamb on both sides.
    if (
      !solids.inside(...onWall(thin, l0 - 0.1, midY, tc)) ||
      !solids.inside(...onWall(thin, l1 + 0.1, midY, tc))
    )
      return;
    // A window sits on a sill wall; a door goes down to the floor.
    const sill = solids.boxes.find(
      (s, k) =>
        k !== i &&
        Math.abs(s.max[1] - bottom) < EPS &&
        s.max[1] - s.min[1] >= 0.5 &&
        s.max[1] - s.min[1] <= 1.6 &&
        Math.abs(s.min[thin] - t0) < 0.05 &&
        Math.abs(s.max[thin] - t1) < 0.05 &&
        s.min[long] <= (l0 + l1) / 2 &&
        s.max[long] >= (l0 + l1) / 2,
    );
    const mats = FRAME_MATERIAL[b.material] ?? DEFAULT_FRAME;
    const g = ctx.get(sill ? mats.window : mats.door);
    g.tint = tinted(0.92);
    const cw = 0.11, // casing width on the wall face
      proud = 0.035,
      reveal = 0.02; // how far the lining narrows the visual opening
    const top = b.min[1];
    wallBox(g, thin, l0 - cw, l0 + reveal, bottom, top + cw, t0 - proud, t1 + proud, {
      skipBottom: true,
    });
    wallBox(g, thin, l1 - reveal, l1 + cw, bottom, top + cw, t0 - proud, t1 + proud, {
      skipBottom: true,
    });
    wallBox(g, thin, l0 + reveal, l1 - reveal, top - reveal, top + cw, t0 - proud, t1 + proud);
    if (sill)
      wallBox(g, thin, l0 - cw, l1 + cw, bottom - 0.06, bottom + 0.02, t0 - 0.07, t1 + 0.07);
    g.tint = [1, 1, 1];
  });
}

/** Girts and X-bracing between the legs of a tower or scaffold, all above head height. */
function bracing(ctx: DetailCtx): void {
  const posts = ctx.solids.boxes.filter(
    (b) =>
      has(b, 'tower', 'scaffold') &&
      b.max[0] - b.min[0] <= 0.7 &&
      b.max[2] - b.min[2] <= 0.7 &&
      Math.abs(b.max[0] - b.min[0] - (b.max[2] - b.min[2])) < 0.05 &&
      b.max[1] - b.min[1] >= 3,
  );
  for (let p = 0; p < posts.length; p++)
    for (let q = p + 1; q < posts.length; q++) {
      const a = posts[p]!,
        b = posts[q]!;
      if (Math.abs(a.min[1] - b.min[1]) > 0.01 || Math.abs(a.max[1] - b.max[1]) > 0.01) continue;
      const ac: V3 = [(a.min[0] + a.max[0]) / 2, 0, (a.min[2] + a.max[2]) / 2];
      const bc: V3 = [(b.min[0] + b.max[0]) / 2, 0, (b.min[2] + b.max[2]) / 2];
      const dx = Math.abs(ac[0] - bc[0]),
        dz = Math.abs(ac[2] - bc[2]);
      // Only neighbours along one axis (the sides of the frame, not its diagonals).
      if (Math.min(dx, dz) > 0.05 || Math.max(dx, dz) > 10 || Math.max(dx, dz) < 1) continue;
      let lo = Math.max(a.min[1] + 2.3, a.min[1] + (a.max[1] - a.min[1]) * 0.45);
      const hi = a.max[1] - 0.2;
      // Clear of anyone standing on a deck between the two posts.
      for (const f of [0.25, 0.5, 0.75]) {
        const deck = ctx.solids.topBelow(
          ac[0] + (bc[0] - ac[0]) * f,
          ac[2] + (bc[2] - ac[2]) * f,
          hi - 0.5,
        );
        if (deck !== null) lo = Math.max(lo, deck + 2.3);
      }
      if (hi - lo < 0.6) continue;
      const g = ctx.get(a.material);
      g.tint = tinted(0.82);
      const at = (c: V3, y: number): V3 => [c[0], y, c[2]];
      g.beam(at(ac, lo), at(bc, lo), 0.09);
      g.beam(at(ac, hi), at(bc, hi), 0.09);
      if (ctx.detail === 'full') {
        g.beam(at(ac, lo), at(bc, hi), 0.06);
        g.beam(at(bc, lo), at(ac, hi), 0.06);
      }
      g.tint = [1, 1, 1];
    }
}

/**
 * Baked contact shadows: a soft dark band on every surface next to something that rises from it (walls
 * on the floor, crates against walls, parapets on a roof). Clipped to the surface, so nothing overhangs
 * a ledge.
 */
function contactShadows(ctx: DetailCtx): void {
  const g = ctx.get(AO_MATERIAL);
  const boxes = ctx.solids.boxes;
  boxes.forEach((b, i) => {
    if (has(b, 'awning')) return;
    const [x0, , z0] = b.min;
    const [x1, , z1] = b.max;
    boxes.forEach((s, k) => {
      if (k === i) return;
      const sy = s.max[1];
      // The surface must pass under or beside the object, somewhere within its height.
      if (sy < b.min[1] - EPS || sy > b.max[1] - 0.15) return;
      const rise = b.max[1] - sy;
      const w = clamp(0.22 + 0.16 * rise, 0.3, 0.9);
      const a0 = clamp(0.24 + 0.07 * rise, 0.26, 0.46);
      const cx0 = Math.max(s.min[0], x0 - w),
        cx1 = Math.min(s.max[0], x1 + w),
        cz0 = Math.max(s.min[2], z0 - w),
        cz1 = Math.min(s.max[2], z1 + w);
      if (cx1 - cx0 < 0.02 || cz1 - cz0 < 0.02) return;
      const y = sy + AO_LIFT;
      const alpha = (x: number, z: number): number => {
        const dx = Math.max(x0 - x, 0, x - x1),
          dz = Math.max(z0 - z, 0, z - z1);
        return a0 * Math.max(0, 1 - Math.hypot(dx, dz) / w);
      };
      const xs = [x0 - w, x0, x1, x1 + w],
        zs = [z0 - w, z0, z1, z1 + w];
      for (let ix = 0; ix < 3; ix++)
        for (let iz = 0; iz < 3; iz++) {
          if (ix === 1 && iz === 1) continue; // under the object itself
          const xa = Math.max(xs[ix]!, cx0),
            xb = Math.min(xs[ix + 1]!, cx1),
            za = Math.max(zs[iz]!, cz0),
            zb = Math.min(zs[iz + 1]!, cz1);
          if (xb - xa < 0.01 || zb - za < 0.01) continue;
          const pts: V3[] = [
            [xa, y, za],
            [xa, y, zb],
            [xb, y, zb],
            [xb, y, za],
          ];
          const al = pts.map((p) => alpha(p[0], p[2]));
          // Start the fan at the darkest corner so corner pieces fade diagonally.
          const start = al.indexOf(Math.max(...al));
          const rot = <T>(arr: T[]) => [...arr.slice(start), ...arr.slice(0, start)];
          g.polygon(rot(pts), undefined, rot(al));
        }
    });
  });
}

/**
 * Emits every brush. `skip` holds brushes that a prop draws instead (they still get contact shadows).
 */
export function dressBrushes(ctx: DetailCtx, skip: ReadonlySet<number>): void {
  // Vehicle brushes that touch another vehicle brush are parts of one vehicle.
  const vehicles = ctx.solids.boxes
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => styleFor(b) === 'vehicle');
  const touches = (a: MapBrush, b: MapBrush) =>
    [0, 1, 2].every((k) => a.min[k]! <= b.max[k]! + 0.05 && b.min[k]! <= a.max[k]! + 0.05);
  const parts = new Map<number, boolean>(); // brush index -> is the lowest part of its vehicle
  const cabs = new Map<number, XZ>(); // cab brush index -> direction away from the rest of the vehicle
  for (const v of vehicles) {
    const group = vehicles.filter((o) => o.i !== v.i && touches(v.b, o.b));
    if (!group.length) continue;
    if (has(v.b, 'cab')) {
      const mid = (o: MapBrush, k: 0 | 2) => (o.min[k] + o.max[k]) / 2;
      const dx = mid(v.b, 0) - group.reduce((s, o) => s + mid(o.b, 0), 0) / group.length,
        dz = mid(v.b, 2) - group.reduce((s, o) => s + mid(o.b, 2), 0) / group.length;
      cabs.set(v.i, Math.abs(dx) >= Math.abs(dz) ? [dx < 0 ? -1 : 1, 0] : [0, dz < 0 ? -1 : 1]);
    }
    // The chassis: a low part with nothing of the vehicle beneath it.
    const low = v.b.max[1] - v.b.min[1] <= 1.3;
    parts.set(v.i, low && group.every((o) => v.b.min[1] <= o.b.min[1] + 0.01));
  }
  ctx.solids.boxes.forEach((b, i) => {
    if (skip.has(i)) return;
    const part = parts.get(i);
    const cabDir = cabs.get(i);
    if (cabDir) return cab(ctx, b, i, cabDir);
    if (part !== undefined) return vehiclePart(ctx, b, i, part);
    switch (styleFor(b)) {
      case 'floor':
        return floor(ctx, b);
      case 'cliff':
        return cliff(ctx, b, i);
      case 'wall':
        return wall(ctx, b, i);
      case 'door':
        return door(ctx, b, i);
      case 'slab':
        return slab(ctx, b, i);
      case 'rock':
        return rock(ctx, b, i);
      case 'vehicle':
        return vehicle(ctx, b, i);
      case 'drums':
        return drums(ctx, b, i);
      case 'machine':
        return machine(ctx, b, i);
      case 'pipe':
        return pipe(ctx, b, i);
      case 'counter':
        return counter(ctx, b, i);
      case 'awning':
        return awning(ctx, b, i);
      case 'well':
        return well(ctx, b);
      case 'crate':
        return crate(ctx, b, i);
      case 'train':
        return vehicle(ctx, b, i);
      case 'hull':
        return hull(ctx, b, i);
      case 'forklift':
        return forklift(ctx, b, i);
      case 'dumpster':
        return dumpster(ctx, b, i);
      case 'planter':
        return planter(ctx, b, i);
      case 'booth':
        return booth(ctx, b, i);
      case 'acunit':
        return acUnit(ctx, b, i);
      case 'lockers':
        return lockers(ctx, b, i);
      case 'appliance':
        return appliance(ctx, b, i);
      case 'shelf':
        return shelf(ctx, b, i);
      case 'barrier':
        return barrier(ctx, b, i);
      case 'hoarding':
        return hoarding(ctx, b, i);
      case 'bollard':
        return spool(ctx, b, i, 'bollard');
      case 'reel':
        return spool(ctx, b, i, 'reel');
      case 'coil':
        return spool(ctx, b, i, 'coil');
      default:
        return plainBox(ctx, b, i);
    }
  });
  if (ctx.detail === 'full') openings(ctx);
  bracing(ctx);
  contactShadows(ctx);
}
