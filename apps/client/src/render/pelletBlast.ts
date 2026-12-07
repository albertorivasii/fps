// Super Shotgun blast visuals: one bright streak per pellet, flying out from the muzzle along the
// pellet's own ray, and a small spark puff where a pellet hits the world.
//
// Cheap on purpose (integrated GPUs): a small pool of blasts, each ONE merged mesh holding every
// pellet's streak (two crossed quads, so it has width from any angle; WebGL lines are always 1 px)
// and ONE Points object for its puffs. Buffers are allocated once per pool slot and rewritten in
// place, two materials per slot (so blasts fade independently), never one per pellet.
import * as THREE from 'three';
import { WEAPONS } from '@game/shared';

/** How long a blast's pellet streaks are drawn. */
export const BLAST_TRACER_MS = 110;
/** How long an impact puff lasts. */
export const PUFF_MS = 260;
/** Blasts drawn at once; the oldest is reused when a fifth one fires. */
export const MAX_BLASTS = 4;
/** Pellet capacity of one slot. */
export const MAX_BLAST_PELLETS = Math.max(24, WEAPONS.shotgun.pellets);

/** Two crossed quads per pellet, 4 vertices and 6 indices each. */
const VERTS_PER_PELLET = 8;
const INDICES_PER_PELLET = 12;
/** Half-width of a streak at the muzzle end (m). */
const NEAR_HALF_WIDTH = 0.006;
/** Half-width at the far end grows with distance so a streak stays a few pixels wide far away. */
const FAR_HALF_WIDTH_PER_M = 0.0025;
const FAR_HALF_WIDTH_MIN = 0.01;
const FAR_HALF_WIDTH_MAX = 0.05;
/** Over its life the tail slides this fraction of the way to the impact, so the pellets fly out. */
const TAIL_TRAVEL = 0.6;
/** Brightness of the tail end relative to the head (vertex colours, additive blend). */
const TAIL_BRIGHTNESS = 0.3;
/** Puff sprite size at birth and growth over its life (m, perspective-scaled). */
const PUFF_SIZE = 0.14;
const PUFF_GROWTH = 0.3;
/** Puffs sit this far in front of the wall so the sprite isn't cut by it. */
const PUFF_LIFT_M = 0.05;

export interface PelletEnd {
  x: number;
  y: number;
  z: number;
  /** The pellet stopped on world geometry (gets a puff), not on a player or in the open. */
  wall: boolean;
}

/** Far-end half-width of a streak `lengthM` long. */
export const farHalfWidth = (lengthM: number): number =>
  Math.min(FAR_HALF_WIDTH_MAX, Math.max(FAR_HALF_WIDTH_MIN, lengthM * FAR_HALF_WIDTH_PER_M));

/**
 * Writes one streak from A (tail) to B (head) as two crossed quads into `pos` starting at vertex
 * `v` (8 vertices). Half-width `nearW` at A, `farW` at B. Degenerate (A = B) writes a point.
 */
export function writeStreak(
  pos: Float32Array,
  v: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  nearW: number,
  farW: number,
): void {
  let dx = bx - ax;
  let dy = by - ay;
  let dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1;
  dx /= len;
  dy /= len;
  dz /= len;
  // p1 = d x up (horizontal), or x if the streak is vertical; p2 = d x p1.
  let p1x = -dz;
  const p1y = 0;
  let p1z = dx;
  let l1 = Math.hypot(p1x, p1z);
  if (l1 < 1e-4) {
    p1x = 1;
    p1z = 0;
    l1 = 1;
  }
  p1x /= l1;
  p1z /= l1;
  const p2x = dy * p1z - dz * p1y;
  const p2y = dz * p1x - dx * p1z;
  const p2z = dx * p1y - dy * p1x;
  let o = v * 3;
  const put = (x: number, y: number, z: number) => {
    pos[o++] = x;
    pos[o++] = y;
    pos[o++] = z;
  };
  for (const [px, py, pz] of [
    [p1x, p1y, p1z],
    [p2x, p2y, p2z],
  ] as const) {
    put(ax - px * nearW, ay - py * nearW, az - pz * nearW);
    put(ax + px * nearW, ay + py * nearW, az + pz * nearW);
    put(bx + px * farW, by + py * farW, bz + pz * farW);
    put(bx - px * farW, by - py * farW, bz - pz * farW);
  }
}

interface Slot {
  bornAt: number;
  count: number;
  /** Muzzle point and each pellet's end, xyz per pellet. */
  from: THREE.Vector3;
  ends: Float32Array;
  streaks: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  streakPos: THREE.BufferAttribute;
  puffs: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  puffPos: THREE.BufferAttribute;
}

/** The pool of live shotgun blasts. Add `group` to the scene, call `update` every frame. */
export class PelletBlasts {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private readonly index: THREE.BufferAttribute;
  private readonly colors: THREE.BufferAttribute;

  /** `puffMap`: a soft round sprite texture (the muzzle-flash one), owned by the caller. */
  constructor(private readonly puffMap: THREE.Texture | null = null) {
    this.group.name = 'pellet-blasts';
    // Shared by every slot: the quad indices and the tail-dim / head-bright vertex colours.
    const idx = new Uint16Array(MAX_BLAST_PELLETS * INDICES_PER_PELLET);
    const col = new Float32Array(MAX_BLAST_PELLETS * VERTS_PER_PELLET * 3);
    for (let i = 0; i < MAX_BLAST_PELLETS; i++) {
      for (let q = 0; q < 2; q++) {
        const b = i * VERTS_PER_PELLET + q * 4;
        idx.set([b, b + 1, b + 2, b, b + 2, b + 3], i * INDICES_PER_PELLET + q * 6);
        for (let k = 0; k < 4; k++)
          col.fill(k < 2 ? TAIL_BRIGHTNESS : 1, (b + k) * 3, (b + k) * 3 + 3);
      }
    }
    this.index = new THREE.BufferAttribute(idx, 1);
    this.colors = new THREE.BufferAttribute(col, 3);
  }

  /** Number of slots created so far (they are made on demand, at most MAX_BLASTS). */
  get slotCount(): number {
    return this.slots.length;
  }

  /** A blast from muzzle point `from`, one streak to each of `ends` (extra pellets are ignored). */
  spawn(from: THREE.Vector3, ends: readonly PelletEnd[], now: number): void {
    const s = this.takeSlot();
    s.bornAt = now;
    s.count = Math.min(ends.length, MAX_BLAST_PELLETS);
    s.from.copy(from);
    let puffs = 0;
    const pp = s.puffPos.array as Float32Array;
    for (let i = 0; i < s.count; i++) {
      const e = ends[i]!;
      s.ends[i * 3] = e.x;
      s.ends[i * 3 + 1] = e.y;
      s.ends[i * 3 + 2] = e.z;
      if (!e.wall) continue;
      // Pull the puff back toward the muzzle, off the wall surface.
      const dx = from.x - e.x;
      const dy = from.y - e.y;
      const dz = from.z - e.z;
      const k = PUFF_LIFT_M / (Math.hypot(dx, dy, dz) || 1);
      pp[puffs * 3] = e.x + dx * k;
      pp[puffs * 3 + 1] = e.y + dy * k;
      pp[puffs * 3 + 2] = e.z + dz * k;
      puffs++;
    }
    s.streaks.geometry.setDrawRange(0, s.count * INDICES_PER_PELLET);
    s.puffs.geometry.setDrawRange(0, puffs);
    s.puffPos.needsUpdate = true;
    this.layout(s, 0);
    s.streaks.visible = s.count > 0;
    s.puffs.visible = puffs > 0;
  }

  update(now: number): void {
    for (const s of this.slots) {
      const age = now - s.bornAt;
      if (age < BLAST_TRACER_MS && s.count > 0) {
        const t = Math.max(0, age) / BLAST_TRACER_MS;
        this.layout(s, t);
        s.streaks.material.opacity = 1 - t * t;
        s.streaks.visible = true;
      } else s.streaks.visible = false;
      if (age < PUFF_MS && s.puffs.geometry.drawRange.count > 0) {
        const u = Math.max(0, age) / PUFF_MS;
        s.puffs.material.size = PUFF_SIZE + PUFF_GROWTH * u;
        s.puffs.material.opacity = 0.9 * (1 - u) * (1 - u);
        s.puffs.visible = true;
      } else s.puffs.visible = false;
    }
  }

  dispose(): void {
    for (const s of this.slots) {
      s.streaks.geometry.dispose();
      s.streaks.material.dispose();
      s.puffs.geometry.dispose();
      s.puffs.material.dispose();
    }
    this.slots.length = 0;
    this.group.clear();
  }

  /** Rewrites a slot's streaks at life fraction `t` (the tail slides toward each impact). */
  private layout(s: Slot, t: number): void {
    const pos = s.streakPos.array as Float32Array;
    const slide = TAIL_TRAVEL * t;
    const f = s.from;
    for (let i = 0; i < s.count; i++) {
      const bx = s.ends[i * 3]!;
      const by = s.ends[i * 3 + 1]!;
      const bz = s.ends[i * 3 + 2]!;
      const len = Math.hypot(bx - f.x, by - f.y, bz - f.z);
      writeStreak(
        pos,
        i * VERTS_PER_PELLET,
        f.x + (bx - f.x) * slide,
        f.y + (by - f.y) * slide,
        f.z + (bz - f.z) * slide,
        bx,
        by,
        bz,
        NEAR_HALF_WIDTH,
        farHalfWidth(len),
      );
    }
    s.streakPos.needsUpdate = true;
  }

  /** A free slot (none drawing), else a new one while under MAX_BLASTS, else the oldest. */
  private takeSlot(): Slot {
    let oldest: Slot | null = null;
    for (const s of this.slots) {
      if (!s.streaks.visible && !s.puffs.visible) return s;
      if (!oldest || s.bornAt < oldest.bornAt) oldest = s;
    }
    if (this.slots.length < MAX_BLASTS || !oldest) return this.makeSlot();
    return oldest;
  }

  private makeSlot(): Slot {
    const streakPos = new THREE.BufferAttribute(
      new Float32Array(MAX_BLAST_PELLETS * VERTS_PER_PELLET * 3),
      3,
    ).setUsage(THREE.DynamicDrawUsage);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', streakPos);
    sg.setAttribute('color', this.colors);
    sg.setIndex(this.index);
    const streaks = new THREE.Mesh(
      sg,
      new THREE.MeshBasicMaterial({
        color: '#fff0c4',
        vertexColors: true,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    const puffPos = new THREE.BufferAttribute(new Float32Array(MAX_BLAST_PELLETS * 3), 3).setUsage(
      THREE.DynamicDrawUsage,
    );
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', puffPos);
    const puffs = new THREE.Points(
      pg,
      new THREE.PointsMaterial({
        color: '#ffd49a',
        map: this.puffMap,
        size: PUFF_SIZE,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    // The buffers move every blast; their bounds are never recomputed, so skip culling.
    streaks.frustumCulled = false;
    puffs.frustumCulled = false;
    streaks.visible = false;
    puffs.visible = false;
    this.group.add(streaks, puffs);
    const s: Slot = {
      bornAt: -Infinity,
      count: 0,
      from: new THREE.Vector3(),
      ends: new Float32Array(MAX_BLAST_PELLETS * 3),
      streaks,
      streakPos,
      puffs,
      puffPos,
    };
    this.slots.push(s);
    return s;
  }
}
