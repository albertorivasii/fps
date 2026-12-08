/**
 * Map validator (doc 10). Pure and dependency-free: no Rapier, no I/O.
 *
 * It voxelizes the walkable surfaces of a map into a 2D grid of "standing nodes"
 * (a cell + a floor height where a player capsule fits), links them with the
 * movement rules from doc 07 (walk/step-up, mantle, drop, ladders), and checks
 * the rules from doc 10 against that graph.
 */
import { BODY, MANTLE, MOVEMENT } from '../config/player';
import { PICKUPS, SPECIAL_WEAPON_IDS } from '../config/weapons';
import { HEALTH_PACKS } from '../config/player';
import type { Facing, Lane, MapBrush, MapData, MapLadder, MapRamp, Vec3 } from './schema';

/**
 * Numbers the validator relies on. Movement numbers come from `config/player.ts` (doc 07);
 * the layout targets are doc 10's map rules.
 */
export const MAP_RULES = {
  playerHeight: BODY.standHeight,
  capsuleRadius: BODY.capsuleRadius,
  stepUp: MOVEMENT.stepUpHeight,
  mantleMax: MANTLE.maxHeight,
  /** Horizontal reach for a mantle or a drop between two surfaces. */
  mantleReach: 1.0,
  runSpeed: MOVEMENT.walkSpeed,
  minSpawns: 12,
  maxSpawns: 16,
  spawnSurfaceTolerance: 0.05,
  ladderTopTolerance: 0.3,
  perimeterWallHeight: 6,
  /** Surfaces at or above this height count as "platform level" in the stats. */
  platformLevel: 2.5,
  platformShareMin: 0.15,
  platformShareMax: 0.35,
  maxSpawnWalkSeconds: 12,
  cellSize: 0.25,
  /** A weapon pickup is at least this far (horizontal) from every player spawn. */
  pickupMinSpawnDistance: 8,
  /** Weapon pickup pads are at least this far (horizontal) from each other (s15: rocket vs flamethrower). */
  pickupMinApartDistance: 10,
  maxWeaponPickups: PICKUPS.maxPerMap,
  /** A health pack is at least this far (horizontal) from every player spawn. */
  healthPackMinSpawnDistance: HEALTH_PACKS.minSpawnDistanceM,
  maxHealthPacks: HEALTH_PACKS.maxPerMap,
} as const;

const LANES: readonly Lane[] = ['long', 'medium', 'short'];
const FACINGS: readonly Facing[] = ['+x', '-x', '+z', '-z'];
const EPS = 1e-4;

export interface PlatformStats {
  brush: number;
  top: number;
  area: number;
  reachable: boolean;
  ladders: number;
}

export interface MapStats {
  brushes: number;
  ramps: number;
  ladders: number;
  spawns: number;
  spawnsPerLane: Record<Lane, number>;
  weaponPickups: number;
  healthPacks: number;
  /** m² of reachable standing area (grid cells where the capsule fits). */
  walkableArea: number;
  groundArea: number;
  platformArea: number;
  /** platformArea / walkableArea. Target about 0.25. */
  platformShare: number;
  maxSpawnDistance: number;
  maxSpawnWalkSeconds: number;
  farthestSpawns: [number, number];
  platforms: PlatformStats[];
}

export interface MapValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stats: MapStats;
}

// ---------------------------------------------------------------------------
// small geometry helpers

const finite3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

const fmt = (n: number): string => String(Math.round(n * 100) / 100);
const fmtV = (v: readonly number[]): string => `[${v.map(fmt).join(', ')}]`;

export function facingVector(f: Facing): [number, number] {
  switch (f) {
    case '+x':
      return [1, 0];
    case '-x':
      return [-1, 0];
    case '+z':
      return [0, 1];
    case '-z':
      return [0, -1];
  }
}

/** Height of the ramp's walking surface at (x, z), or null if outside its footprint. */
export function rampHeightAt(r: MapRamp, x: number, z: number): number | null {
  const dx = r.to[0] - r.from[0];
  const dz = r.to[2] - r.from[2];
  const len = Math.hypot(dx, dz);
  if (len < EPS) return null;
  const ux = dx / len;
  const uz = dz / len;
  const px = x - r.from[0];
  const pz = z - r.from[2];
  const s = px * ux + pz * uz;
  const t = -px * uz + pz * ux;
  if (s < -EPS || s > len + EPS || Math.abs(t) > r.width / 2 + EPS) return null;
  return r.from[1] + ((r.to[1] - r.from[1]) * Math.min(Math.max(s, 0), len)) / len;
}

/** Distance from a vertical segment (x, y0..y1, z) to a box. */
function segmentBoxDistance(x: number, y0: number, y1: number, z: number, b: MapBrush): number {
  const dx = Math.max(b.min[0] - x, 0, x - b.max[0]);
  const dz = Math.max(b.min[2] - z, 0, z - b.max[2]);
  const dy = Math.max(b.min[1] - y1, 0, y0 - b.max[1]);
  return Math.hypot(dx, dy, dz);
}

// ---------------------------------------------------------------------------
// spatial hash over brushes (xz)

class BrushIndex {
  private readonly size = 2;
  private readonly buckets = new Map<string, number[]>();
  private readonly stamp: Uint32Array;
  private gen = 0;

  constructor(private readonly brushes: MapBrush[]) {
    this.stamp = new Uint32Array(brushes.length);
    brushes.forEach((b, i) => {
      for (let bx = Math.floor(b.min[0] / this.size); bx <= Math.floor(b.max[0] / this.size); bx++)
        for (
          let bz = Math.floor(b.min[2] / this.size);
          bz <= Math.floor(b.max[2] / this.size);
          bz++
        ) {
          const k = `${bx},${bz}`;
          let list = this.buckets.get(k);
          if (!list) this.buckets.set(k, (list = []));
          list.push(i);
        }
    });
  }

  /** Indices of brushes whose xz bucket overlaps the rectangle. */
  query(x0: number, z0: number, x1: number, z1: number): number[] {
    this.gen++;
    const out: number[] = [];
    for (let bx = Math.floor(x0 / this.size); bx <= Math.floor(x1 / this.size); bx++)
      for (let bz = Math.floor(z0 / this.size); bz <= Math.floor(z1 / this.size); bz++) {
        const list = this.buckets.get(`${bx},${bz}`);
        if (!list) continue;
        for (const i of list) {
          if (this.stamp[i] === this.gen) continue;
          this.stamp[i] = this.gen;
          out.push(i);
        }
      }
    return out;
  }

  /** True if any brush overlaps the open box (touching faces don't count). */
  boxBlocked(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    for (const i of this.query(x0, z0, x1, z1)) {
      const b = this.brushes[i]!;
      if (
        b.min[0] < x1 - EPS &&
        b.max[0] > x0 + EPS &&
        b.min[1] < y1 - EPS &&
        b.max[1] > y0 + EPS &&
        b.min[2] < z1 - EPS &&
        b.max[2] > z0 + EPS
      )
        return true;
    }
    return false;
  }

  pointBlocked(x: number, y: number, z: number): boolean {
    for (const i of this.query(x, z, x, z)) {
      const b = this.brushes[i]!;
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

  /** Highest brush top whose xz footprint contains the point. */
  columnTop(x: number, z: number): number {
    let top = -Infinity;
    for (const i of this.query(x, z, x, z)) {
      const b = this.brushes[i]!;
      if (x >= b.min[0] - EPS && x <= b.max[0] + EPS && z >= b.min[2] - EPS && z <= b.max[2] + EPS)
        top = Math.max(top, b.max[1]);
    }
    return top;
  }
}

// ---------------------------------------------------------------------------
// standing-node graph

interface Graph {
  nx: number;
  nz: number;
  cell: number;
  ox: number;
  oz: number;
  cellStart: Int32Array;
  nodeH: Float32Array;
  nodeCell: Int32Array;
  count: number;
}

function buildGraph(map: MapData, index: BrushIndex, cell: number): Graph {
  const R = MAP_RULES;
  const [ox, , oz] = map.bounds.min;
  const nx = Math.max(1, Math.round((map.bounds.max[0] - ox) / cell));
  const nz = Math.max(1, Math.round((map.bounds.max[2] - oz) / cell));
  const cellStart = new Int32Array(nx * nz + 1);
  const hs: number[] = [];
  const cellsOf: number[] = [];
  const r = R.capsuleRadius;

  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      cellStart[c] = hs.length;
      const x = ox + (i + 0.5) * cell;
      const z = oz + (j + 0.5) * cell;
      const heights: number[] = [];
      let rampTop = -Infinity;
      for (const ramp of map.ramps) {
        const h = rampHeightAt(ramp, x, z);
        if (h !== null) {
          heights.push(h);
          rampTop = Math.max(rampTop, h);
        }
      }
      for (const bi of index.query(x, z, x, z)) {
        const b = map.brushes[bi]!;
        if (x < b.min[0] - EPS || x > b.max[0] + EPS || z < b.min[2] - EPS || z > b.max[2] + EPS)
          continue;
        // a ramp wedge fills the space under its surface
        if (b.max[1] < rampTop - 0.05) continue;
        heights.push(b.max[1]);
      }
      heights.sort((a, b) => a - b);
      let last = -Infinity;
      for (const h of heights) {
        if (h - last < 0.02) continue;
        last = h;
        if (index.boxBlocked(x - r, h + R.stepUp, z - r, x + r, h + R.playerHeight, z + r))
          continue;
        if (h + R.playerHeight > map.bounds.max[1] + EPS) continue;
        hs.push(h);
        cellsOf.push(c);
      }
    }
  }
  cellStart[nx * nz] = hs.length;
  return {
    nx,
    nz,
    cell,
    ox,
    oz,
    cellStart,
    nodeH: Float32Array.from(hs),
    nodeCell: Int32Array.from(cellsOf),
    count: hs.length,
  };
}

function nodeXZ(g: Graph, n: number): [number, number] {
  const c = g.nodeCell[n]!;
  const i = c % g.nx;
  const j = (c - i) / g.nx;
  return [g.ox + (i + 0.5) * g.cell, g.oz + (j + 0.5) * g.cell];
}

/** Nodes within `radius` of (x, z) whose height is within `tol` of `h`. */
function nodesNear(
  g: Graph,
  x: number,
  z: number,
  radius: number,
  h: number,
  tol: number,
): number[] {
  const out: number[] = [];
  const i0 = Math.max(0, Math.floor((x - radius - g.ox) / g.cell));
  const i1 = Math.min(g.nx - 1, Math.floor((x + radius - g.ox) / g.cell));
  const j0 = Math.max(0, Math.floor((z - radius - g.oz) / g.cell));
  const j1 = Math.min(g.nz - 1, Math.floor((z + radius - g.oz) / g.cell));
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const cx = g.ox + (i + 0.5) * g.cell;
      const cz = g.oz + (j + 0.5) * g.cell;
      if (Math.hypot(cx - x, cz - z) > radius) continue;
      const c = j * g.nx + i;
      for (let n = g.cellStart[c]!; n < g.cellStart[c + 1]!; n++)
        if (Math.abs(g.nodeH[n]! - h) <= tol) out.push(n);
    }
  return out;
}

interface LadderLinks {
  bottom: number[];
  top: number[];
}

/**
 * Breadth-first reachability. Forward = where can a player starting at `start` go.
 * Reverse = from where can a player reach `start`.
 * Forward edges: walk (|dh| <= step), mantle up (dh <= mantleMax), drop down (any), ladders.
 */
function reach(
  g: Graph,
  index: BrushIndex,
  start: number[],
  forward: boolean,
  ladders: LadderLinks[],
  ladderAt: Map<number, number[]>,
  disabledLadder = -1,
): Uint8Array {
  const R = MAP_RULES;
  const seen = new Uint8Array(g.count);
  const queue = new Int32Array(g.count);
  let qh = 0;
  let qt = 0;
  for (const s of start)
    if (!seen[s]) {
      seen[s] = 1;
      queue[qt++] = s;
    }
  const rc = Math.ceil(R.mantleReach / g.cell);
  const offsets: [number, number, number][] = [];
  for (let dj = -rc; dj <= rc; dj++)
    for (let di = -rc; di <= rc; di++) {
      if (di === 0 && dj === 0) continue;
      const d = Math.hypot(di, dj) * g.cell;
      if (d <= R.mantleReach + EPS) offsets.push([di, dj, d]);
    }
  const lineClear = (x0: number, z0: number, x1: number, z1: number, y: number): boolean => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.1));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const x = x0 + (x1 - x0) * t;
      const z = z0 + (z1 - z0) * t;
      for (const dy of [0.1, 0.5, 0.9, 1.3, 1.7])
        if (index.pointBlocked(x, y + dy, z)) return false;
    }
    return true;
  };

  while (qh < qt) {
    const n = queue[qh++]!;
    const h = g.nodeH[n]!;
    const c = g.nodeCell[n]!;
    const i = c % g.nx;
    const j = (c - i) / g.nx;
    for (const [di, dj, d] of offsets) {
      const ii = i + di;
      const jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= g.nx || jj >= g.nz) continue;
      const c2 = jj * g.nx + ii;
      const adjacent = Math.abs(di) <= 1 && Math.abs(dj) <= 1;
      for (let m = g.cellStart[c2]!; m < g.cellStart[c2 + 1]!; m++) {
        if (seen[m]) continue;
        const dh = g.nodeH[m]! - h;
        let ok: boolean;
        if (Math.abs(dh) <= R.stepUp + EPS) ok = adjacent;
        else {
          // forward: up to mantleMax, down any. reverse: the mirror image.
          const up = forward ? dh : -dh;
          if (up > 0 && up > R.mantleMax + EPS) continue;
          if (d > R.mantleReach + EPS) continue;
          const [x0, z0] = nodeXZ(g, n);
          const [x1, z1] = nodeXZ(g, m);
          ok = lineClear(x0, z0, x1, z1, Math.max(h, g.nodeH[m]!));
        }
        if (ok) {
          seen[m] = 1;
          queue[qt++] = m;
        }
      }
    }
    const ls = ladderAt.get(n);
    if (ls)
      for (const li of ls) {
        if (li === disabledLadder) continue;
        const l = ladders[li]!;
        for (const m of [...l.bottom, ...l.top])
          if (!seen[m]) {
            seen[m] = 1;
            queue[qt++] = m;
          }
      }
  }
  return seen;
}

// ---------------------------------------------------------------------------

function emptyStats(map: MapData): MapStats {
  return {
    brushes: map.brushes?.length ?? 0,
    ramps: map.ramps?.length ?? 0,
    ladders: map.ladders?.length ?? 0,
    spawns: map.spawns?.length ?? 0,
    spawnsPerLane: { long: 0, medium: 0, short: 0 },
    weaponPickups: Array.isArray(map.weaponPickups) ? map.weaponPickups.length : 0,
    healthPacks: Array.isArray(map.healthPacks) ? map.healthPacks.length : 0,
    walkableArea: 0,
    groundArea: 0,
    platformArea: 0,
    platformShare: 0,
    maxSpawnDistance: 0,
    maxSpawnWalkSeconds: 0,
    farthestSpawns: [-1, -1],
    platforms: [],
  };
}

export function validateMap(map: MapData, opts: { cellSize?: number } = {}): MapValidation {
  const R = MAP_RULES;
  const errors: string[] = [];
  const warnings: string[] = [];
  const stats = emptyStats(map);
  const done = (): MapValidation => ({ ok: errors.length === 0, errors, warnings, stats });

  // ---- structure ---------------------------------------------------------
  if (!map.id) errors.push('map has no id');
  if (!map.name) errors.push('map has no name');
  if (!map.bounds || !finite3(map.bounds.min) || !finite3(map.bounds.max)) {
    errors.push('bounds are missing or not numeric');
    return done();
  }
  const { min: bmin, max: bmax } = map.bounds;
  for (let a = 0; a < 3; a++)
    if (!(bmin[a]! < bmax[a]!)) errors.push(`bounds: min must be < max on axis ${'xyz'[a]}`);
  for (const key of ['brushes', 'ramps', 'ladders', 'props', 'spawns'] as const)
    if (!Array.isArray(map[key])) errors.push(`${key} must be an array`);
  if (errors.length) return done();

  map.brushes.forEach((b, i) => {
    if (!finite3(b.min) || !finite3(b.max))
      return errors.push(`brush #${i}: min/max are not numeric`);
    for (let a = 0; a < 3; a++)
      if (!(b.min[a]! < b.max[a]!))
        errors.push(
          `brush #${i}: min must be < max on axis ${'xyz'[a]} (${fmtV(b.min)} → ${fmtV(b.max)})`,
        );
    if (!b.material) errors.push(`brush #${i}: missing material`);
    if (b.min.some((v, a) => v < bmin[a]! - EPS) || b.max.some((v, a) => v > bmax[a]! + EPS))
      warnings.push(`brush #${i}: extends outside the bounds`);
    return undefined;
  });
  map.ramps.forEach((r, i) => {
    if (!finite3(r.from) || !finite3(r.to) || !(r.width > 0))
      return errors.push(`ramp #${i}: bad from/to/width`);
    const run = Math.hypot(r.to[0] - r.from[0], r.to[2] - r.from[2]);
    if (run < EPS) return errors.push(`ramp #${i}: from and to have the same xz position`);
    const slope = (Math.atan2(Math.abs(r.to[1] - r.from[1]), run) * 180) / Math.PI;
    if (slope > 45) warnings.push(`ramp #${i}: slope ${fmt(slope)}° is steeper than 45°`);
    if (!r.material) errors.push(`ramp #${i}: missing material`);
    return undefined;
  });
  map.ladders.forEach((l, i) => {
    if (!finite3(l.base) || !(l.height > 0)) errors.push(`ladder #${i}: bad base/height`);
    if (!FACINGS.includes(l.facing))
      errors.push(`ladder #${i}: facing must be one of ${FACINGS.join(' ')}`);
  });

  // ---- lanes ---------------------------------------------------------------
  for (const lane of LANES)
    if (!map.lanes || typeof map.lanes[lane] !== 'string' || map.lanes[lane].trim() === '')
      errors.push(`lanes.${lane} is missing`);

  // ---- spawns (static) -----------------------------------------------------
  if (map.spawns.length < R.minSpawns)
    errors.push(`only ${map.spawns.length} spawns (need ≥ ${R.minSpawns})`);
  else if (map.spawns.length > R.maxSpawns)
    warnings.push(`${map.spawns.length} spawns (doc 10 asks for 12–16)`);
  map.spawns.forEach((s, i) => {
    if (!finite3(s.pos) || !Number.isFinite(s.yaw)) return errors.push(`spawn #${i}: bad pos/yaw`);
    if (!LANES.includes(s.lane)) errors.push(`spawn #${i}: unknown lane "${String(s.lane)}"`);
    else stats.spawnsPerLane[s.lane]++;
    return undefined;
  });
  for (const lane of LANES)
    if (stats.spawnsPerLane[lane] === 0) errors.push(`no spawn in the ${lane} lane`);

  // ---- weapon pickups (static) -----------------------------------------------
  if (map.weaponPickups !== undefined && !Array.isArray(map.weaponPickups))
    errors.push('weaponPickups must be an array');
  const pickups = Array.isArray(map.weaponPickups) ? map.weaponPickups : [];
  if (pickups.length > R.maxWeaponPickups)
    errors.push(`${pickups.length} weapon pickups (at most ${R.maxWeaponPickups})`);
  pickups.forEach((p, i) => {
    if (!p || !finite3(p.pos)) return errors.push(`weapon pickup #${i}: bad pos`);
    if (!(SPECIAL_WEAPON_IDS as readonly string[]).includes(p.weapon))
      errors.push(`weapon pickup #${i}: unknown weapon "${String(p.weapon)}"`);
    return undefined;
  });
  if (map.healthPacks !== undefined && !Array.isArray(map.healthPacks))
    errors.push('healthPacks must be an array');
  const packs = Array.isArray(map.healthPacks) ? map.healthPacks : [];
  if (packs.length > R.maxHealthPacks)
    errors.push(`${packs.length} health packs (at most ${R.maxHealthPacks})`);
  packs.forEach((p, i) => {
    if (!p || !finite3(p.pos)) errors.push(`health pack #${i}: bad pos`);
  });
  if (errors.length) return done();
  // Weapon pickups and health packs share the placement rules (only the spawn distance differs).
  const items = [
    ...pickups.map((p, i) => ({
      pos: p.pos,
      label: `weapon pickup #${i}`,
      minSpawn: R.pickupMinSpawnDistance as number,
    })),
    ...packs.map((p, i) => ({
      pos: p.pos,
      label: `health pack #${i}`,
      minSpawn: R.healthPackMinSpawnDistance as number,
    })),
  ];

  const index = new BrushIndex(map.brushes);
  const r = R.capsuleRadius;
  map.spawns.forEach((s, i) => {
    const [x, y, z] = s.pos;
    if (
      x <= bmin[0] ||
      x >= bmax[0] ||
      z <= bmin[2] ||
      z >= bmax[2] ||
      y < bmin[1] ||
      y + R.playerHeight > bmax[1]
    )
      errors.push(`spawn #${i} ${fmtV(s.pos)}: outside the bounds`);
    let onSurface = false;
    for (const b of map.brushes)
      if (
        x >= b.min[0] - EPS &&
        x <= b.max[0] + EPS &&
        z >= b.min[2] - EPS &&
        z <= b.max[2] + EPS &&
        Math.abs(b.max[1] - y) <= R.spawnSurfaceTolerance
      )
        onSurface = true;
    for (const ramp of map.ramps) {
      const h = rampHeightAt(ramp, x, z);
      if (h !== null && Math.abs(h - y) <= R.spawnSurfaceTolerance) onSurface = true;
    }
    if (!onSurface)
      errors.push(
        `spawn #${i} ${fmtV(s.pos)}: not standing on a brush top or ramp (±${R.spawnSurfaceTolerance} m)`,
      );
    map.brushes.forEach((b, bi) => {
      if (segmentBoxDistance(x, y + r, y + R.playerHeight - r, z, b) < r - 1e-3)
        errors.push(`spawn #${i} ${fmtV(s.pos)}: capsule intersects brush #${bi}`);
    });
  });

  items.forEach((p) => {
    const [x, y, z] = p.pos;
    const at = `${p.label} ${fmtV(p.pos)}`;
    if (
      x <= bmin[0] ||
      x >= bmax[0] ||
      z <= bmin[2] ||
      z >= bmax[2] ||
      y < bmin[1] ||
      y + R.playerHeight > bmax[1]
    )
      errors.push(`${at}: outside the bounds`);
    let onSurface = false;
    for (const b of map.brushes)
      if (
        x >= b.min[0] - EPS &&
        x <= b.max[0] + EPS &&
        z >= b.min[2] - EPS &&
        z <= b.max[2] + EPS &&
        Math.abs(b.max[1] - y) <= R.spawnSurfaceTolerance
      )
        onSurface = true;
    for (const ramp of map.ramps) {
      const h = rampHeightAt(ramp, x, z);
      if (h !== null && Math.abs(h - y) <= R.spawnSurfaceTolerance) onSurface = true;
    }
    if (!onSurface)
      errors.push(
        `${at}: not on a brush top or ramp (±${R.spawnSurfaceTolerance} m), so nobody can walk over it`,
      );
    // A player has to be able to stand on the spot: same capsule test as a spawn.
    map.brushes.forEach((b, bi) => {
      if (segmentBoxDistance(x, y + r, y + R.playerHeight - r, z, b) < r - 1e-3)
        errors.push(`${at}: inside or too close to brush #${bi}`);
    });
    map.spawns.forEach((s, si) => {
      const d = Math.hypot(s.pos[0] - x, s.pos[2] - z);
      if (d < p.minSpawn)
        errors.push(
          `${at}: ${fmt(d)} m from spawn #${si} (need ≥ ${p.minSpawn} m from every spawn)`,
        );
    });
  });

  pickups.forEach((a, i) => {
    for (let k = i + 1; k < pickups.length; k++) {
      const b = pickups[k]!;
      const d = Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]);
      if (d < R.pickupMinApartDistance)
        errors.push(
          `weapon pickup #${i}: ${fmt(d)} m from weapon pickup #${k} (need ≥ ${R.pickupMinApartDistance} m)`,
        );
    }
  });

  // ---- graph -----------------------------------------------------------------
  let cell = opts.cellSize ?? R.cellSize;
  while (((bmax[0] - bmin[0]) / cell) * ((bmax[2] - bmin[2]) / cell) > 4_000_000) cell *= 2;
  const g = buildGraph(map, index, cell);

  // ladders
  const ladderLinks: LadderLinks[] = [];
  const ladderAt = new Map<number, number[]>();
  map.ladders.forEach((l: MapLadder, i) => {
    const [fx, fz] = facingVector(l.facing);
    const [bx, by, bz] = l.base;
    const top = by + l.height;
    const cx = bx - fx * 0.4;
    const cz = bz - fz * 0.4;
    if (index.boxBlocked(cx - 0.25, by + R.stepUp, cz - 0.25, cx + 0.25, top + 1.0, cz + 0.25))
      errors.push(`ladder #${i} at ${fmtV(l.base)}: the climbing column is blocked by a brush`);
    if (index.columnTop(bx + fx * 0.05, bz + fz * 0.05) < top - R.ladderTopTolerance - 0.5)
      warnings.push(`ladder #${i} at ${fmtV(l.base)}: no wall behind it`);
    const bottom = nodesNear(g, cx, cz, 0.75, by, 0.3);
    const topN = nodesNear(g, bx + fx * 0.3, bz + fz * 0.3, 1.0, top, R.ladderTopTolerance);
    if (!bottom.length)
      errors.push(`ladder #${i} at ${fmtV(l.base)}: base is not on a walkable surface`);
    if (!topN.length)
      errors.push(
        `ladder #${i} at ${fmtV(l.base)}: top (${fmt(top)} m) is not within ${R.ladderTopTolerance} m of a walkable surface`,
      );
    const links = { bottom, top: topN };
    ladderLinks.push(links);
    if (bottom.length && topN.length)
      for (const n of [...bottom, ...topN]) {
        const list = ladderAt.get(n) ?? [];
        list.push(i);
        ladderAt.set(n, list);
      }
  });

  // spawn nodes
  const spawnNode = map.spawns.map((s) => {
    const near = nodesNear(g, s.pos[0], s.pos[2], cell * 1.5, s.pos[1], 0.1);
    let best = -1;
    let bestD = Infinity;
    for (const n of near) {
      const [x, z] = nodeXZ(g, n);
      const d = Math.hypot(x - s.pos[0], z - s.pos[2]);
      if (d < bestD) [best, bestD] = [n, d];
    }
    return best;
  });
  const root = spawnNode.findIndex((n) => n >= 0);
  if (root < 0) {
    errors.push('no spawn sits on a standable node');
    return done();
  }
  const fwd = reach(g, index, [spawnNode[root]!], true, ladderLinks, ladderAt);
  const rev = reach(g, index, [spawnNode[root]!], false, ladderLinks, ladderAt);
  spawnNode.forEach((n, i) => {
    if (n < 0) errors.push(`spawn #${i}: no room to stand at ${fmtV(map.spawns[i]!.pos)}`);
    else if (!fwd[n] || !rev[n])
      errors.push(`spawn #${i}: not connected to spawn #${root} by walking/mantling/ladders`);
  });

  items.forEach((p) => {
    const near = nodesNear(g, p.pos[0], p.pos[2], cell * 1.5, p.pos[1], 0.1);
    if (!near.length) errors.push(`${p.label} ${fmtV(p.pos)}: no room to stand there`);
    else if (!near.some((n) => fwd[n] && rev[n]))
      errors.push(
        `${p.label} ${fmtV(p.pos)}: not reachable from spawn #${root} by walking/mantling/ladders`,
      );
  });

  // perimeter: no reachable node at the edge of the bounds, plus tall walls along every edge
  let leaks = 0;
  for (let n = 0; n < g.count; n++) {
    if (!fwd[n]) continue;
    const [x, z] = nodeXZ(g, n);
    if (x - bmin[0] < 0.5 || bmax[0] - x < 0.5 || z - bmin[2] < 0.5 || bmax[2] - z < 0.5) {
      if (leaks++ < 3)
        errors.push(
          `perimeter leak: a player can reach ${fmtV([x, g.nodeH[n]!, z])} at the edge of the bounds`,
        );
    }
  }
  if (leaks > 3) errors.push(`perimeter leak: ${leaks - 3} more cells at the edge of the bounds`);
  const wallH = Math.min(R.perimeterWallHeight, bmax[1]);
  const gaps: string[] = [];
  const edgeCheck = (x: number, z: number, nx: number, nz: number) => {
    for (let d = 0.1; d <= 3; d += 0.25)
      if (index.columnTop(x + nx * d, z + nz * d) >= wallH - EPS) return;
    gaps.push(fmtV([x, z]));
  };
  for (let x = bmin[0] + 0.25; x < bmax[0]; x += 0.5) {
    edgeCheck(x, bmin[2], 0, 1);
    edgeCheck(x, bmax[2], 0, -1);
  }
  for (let z = bmin[2] + 0.25; z < bmax[2]; z += 0.5) {
    edgeCheck(bmin[0], z, 1, 0);
    edgeCheck(bmax[0], z, -1, 0);
  }
  if (gaps.length)
    errors.push(
      `perimeter is not closed by walls ≥ ${fmt(wallH)} m at ${gaps.length} points along the bounds (e.g. x,z ${gaps.slice(0, 3).join(' ')})`,
    );

  // platforms. Each `platform` brush must be reachable. Touching platform brushes with the
  // same top (a roof split around a hatch, a roof + catwalk) form one platform for the
  // "has a ladder" and "≥ 2 ways up" checks.
  const platformIdx = map.brushes
    .map((b, i) => ((b.tags ?? []).includes('platform') ? i : -1))
    .filter((i) => i >= 0);
  const brushNodes = new Map<number, Set<number>>();
  for (const pi of platformIdx) {
    const b = map.brushes[pi]!;
    const set = new Set<number>();
    for (let n = 0; n < g.count; n++) {
      if (Math.abs(g.nodeH[n]! - b.max[1]) > 0.05) continue;
      const [x, z] = nodeXZ(g, n);
      if (x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2]) set.add(n);
    }
    brushNodes.set(pi, set);
    if (!set.size) errors.push(`platform brush #${pi}: no room to stand on top`);
    else if (![...set].some((n) => fwd[n]))
      errors.push(
        `platform brush #${pi} (top ${fmt(b.max[1])} m): not reachable by ladder or mantle chain`,
      );
  }
  const parent = new Map<number, number>(platformIdx.map((i) => [i, i]));
  const find = (i: number): number => (parent.get(i) === i ? i : find(parent.get(i)!));
  for (const a of platformIdx)
    for (const b of platformIdx) {
      if (a >= b) continue;
      const A = map.brushes[a]!;
      const B = map.brushes[b]!;
      const touch =
        Math.abs(A.max[1] - B.max[1]) <= 0.05 &&
        A.min[0] <= B.max[0] + 0.05 &&
        B.min[0] <= A.max[0] + 0.05 &&
        A.min[2] <= B.max[2] + 0.05 &&
        B.min[2] <= A.max[2] + 0.05;
      if (touch) parent.set(find(a), find(b));
    }
  const groups = new Map<number, number[]>();
  for (const i of platformIdx) {
    const rep = find(i);
    groups.set(rep, [...(groups.get(rep) ?? []), i]);
  }
  const groupNodes = [...groups.values()].map((members) => {
    const set = new Set<number>();
    for (const m of members) for (const n of brushNodes.get(m)!) set.add(n);
    return { members, set };
  });
  const label = (members: number[]): string =>
    members.length === 1
      ? `platform brush #${members[0]}`
      : `platform (brushes #${members.join(', #')})`;
  for (const { members, set } of groupNodes) {
    const reachable = [...set].some((n) => fwd[n]);
    const ladders = ladderLinks.filter(
      (l) => l.bottom.length && l.top.some((n) => set.has(n)),
    ).length;
    stats.platforms.push({
      brush: members[0]!,
      top: map.brushes[members[0]!]!.max[1],
      area: Math.round(set.size * cell * cell),
      reachable,
      ladders,
    });
    if (reachable && !ladders)
      warnings.push(`${label(members)}: no ladder reaches it (doc 10: each platform has a ladder)`);
  }
  // ≥ 2 ways up: a platform must stay reachable when any single ladder is removed
  map.ladders.forEach((_, li) => {
    if (!ladderLinks[li]!.bottom.length || !ladderLinks[li]!.top.length) return;
    const without = reach(g, index, [spawnNode[root]!], true, ladderLinks, ladderAt, li);
    for (const { members, set } of groupNodes) {
      const nodes = [...set];
      if (nodes.some((n) => fwd[n]) && !nodes.some((n) => without[n]))
        warnings.push(`${label(members)}: only one way up (ladder #${li}); doc 10 asks for ≥ 2`);
    }
  });

  // ---- stats -------------------------------------------------------------------
  let ground = 0;
  let plat = 0;
  for (let n = 0; n < g.count; n++) {
    if (!fwd[n] || !rev[n]) continue;
    if (g.nodeH[n]! >= R.platformLevel) plat++;
    else ground++;
  }
  const a = cell * cell;
  stats.groundArea = Math.round(ground * a);
  stats.platformArea = Math.round(plat * a);
  stats.walkableArea = stats.groundArea + stats.platformArea;
  stats.platformShare = ground + plat ? Math.round((plat / (ground + plat)) * 1000) / 1000 : 0;
  if (
    platformIdx.length &&
    (stats.platformShare < R.platformShareMin || stats.platformShare > R.platformShareMax)
  )
    warnings.push(
      `platform share is ${fmt(stats.platformShare * 100)}% of walkable area (target about 25%, ${R.platformShareMin * 100}–${R.platformShareMax * 100}%)`,
    );

  for (let i = 0; i < map.spawns.length; i++)
    for (let k = i + 1; k < map.spawns.length; k++) {
      const p = map.spawns[i]!.pos;
      const q = map.spawns[k]!.pos;
      const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      if (d > stats.maxSpawnDistance) {
        stats.maxSpawnDistance = Math.round(d * 100) / 100;
        stats.farthestSpawns = [i, k];
      }
    }
  stats.maxSpawnWalkSeconds = Math.round((stats.maxSpawnDistance / R.runSpeed) * 100) / 100;
  if (stats.maxSpawnWalkSeconds > R.maxSpawnWalkSeconds)
    warnings.push(
      `farthest spawns #${stats.farthestSpawns[0]} and #${stats.farthestSpawns[1]} are ${fmt(stats.maxSpawnDistance)} m apart (${fmt(stats.maxSpawnWalkSeconds)} s at ${R.runSpeed} m/s; target ≤ ${R.maxSpawnWalkSeconds} s)`,
    );

  return done();
}
