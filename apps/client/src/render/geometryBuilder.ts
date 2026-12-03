// Accumulates flat-shaded quads/triangles into one BufferGeometry, with world-space planar UVs
// (1 UV unit = 1 m, projected along the face's dominant normal axis, i.e. box mapping).
// Every vertex also carries a color (white unless `tint` or per-vertex shades say otherwise): the map
// builder uses it for baked grime/occlusion and per-object tint variation at no draw-call cost.
import * as THREE from 'three';

type P = readonly [number, number, number];

/** Local -> world placement for props: scale, then yaw about +y, then translate. */
export interface Placement {
  pos: P;
  /** Radians about +y (same convention as `orientedBox`). */
  yaw: number;
  scale: P;
}

function cross(a: P, b: P): P {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Unit axis `d` from a to b plus two unit perpendiculars, with (u, v, d) right-handed. Null if a = b. */
function frame(a: P, b: P): { d: P; u: P; v: P } | null {
  const ax = b[0] - a[0],
    ay = b[1] - a[1],
    az = b[2] - a[2];
  const len = Math.hypot(ax, ay, az);
  if (len < 1e-9) return null;
  const d: P = [ax / len, ay / len, az / len];
  const h: P = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const c = cross(h, d);
  const cl = Math.hypot(c[0], c[1], c[2]);
  const u: P = [c[0] / cl, c[1] / cl, c[2] / cl];
  return { d, u, v: cross(d, u) };
}

export class GeometryBuilder {
  private pos: number[] = [];
  private nrm: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];

  /** Multiplies every vertex color emitted from now on. */
  tint: readonly [number, number, number] = [1, 1, 1];
  /** Vertex alpha emitted from now on (only kept by `build({ alpha: true })`). */
  alpha = 1;
  /** Subtracted from positions before UV projection, so a texture can start at an object's corner. */
  uvOrigin: P = [0, 0, 0];
  /** When set, points passed in are local to this placement. */
  placement: Placement | null = null;

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  get triangleCount(): number {
    return this.idx.length / 3;
  }

  private place(p: P): P {
    const t = this.placement;
    if (!t) return p;
    const c = Math.cos(t.yaw),
      s = Math.sin(t.yaw);
    const x = p[0] * t.scale[0],
      z = p[2] * t.scale[2];
    return [t.pos[0] + x * c + z * s, t.pos[1] + p[1] * t.scale[1], t.pos[2] - x * s + z * c];
  }

  /** `p` is already in world space. */
  private pushVertex(p: P, nx: number, ny: number, nz: number, shade: number, alpha: number): void {
    const ax = Math.abs(nx),
      ay = Math.abs(ny),
      az = Math.abs(nz);
    const x = p[0] - this.uvOrigin[0],
      y = p[1] - this.uvOrigin[1],
      z = p[2] - this.uvOrigin[2];
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(nx, ny, nz);
    if (ay >= ax && ay >= az) this.uv.push(x, ny > 0 ? -z : z);
    else if (ax >= az) this.uv.push(nx > 0 ? -z : z, y);
    else this.uv.push(nz > 0 ? x : -x, y);
    this.col.push(this.tint[0] * shade, this.tint[1] * shade, this.tint[2] * shade, alpha);
  }

  /**
   * Counter-clockwise when seen from the front. Degenerate faces are skipped. `shades` multiplies the
   * tint per vertex (1 = unchanged); `alphas` overrides the builder alpha per vertex.
   */
  polygon(input: readonly P[], shades?: readonly number[], alphas?: readonly number[]): void {
    if (input.length < 3) return;
    const points = this.placement ? input.map((p) => this.place(p)) : input;
    // Newell normal handles quads that are slightly non-planar.
    let nx = 0,
      ny = 0,
      nz = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!;
      const q = points[(i + 1) % points.length]!;
      nx += (p[1] - q[1]) * (p[2] + q[2]);
      ny += (p[2] - q[2]) * (p[0] + q[0]);
      nz += (p[0] - q[0]) * (p[1] + q[1]);
    }
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    nx /= len;
    ny /= len;
    nz /= len;
    const base = this.vertexCount;
    for (let i = 0; i < points.length; i++)
      this.pushVertex(points[i]!, nx, ny, nz, shades?.[i] ?? 1, alphas?.[i] ?? this.alpha);
    for (let i = 1; i < points.length - 1; i++) this.idx.push(base, base + i, base + i + 1);
  }

  /** Axis-aligned box. `skipBottom` drops the underside (never visible on floors). */
  box(min: P, max: P, skipBottom = false): void {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    if (x1 - x0 <= 0 || y1 - y0 <= 0 || z1 - z0 <= 0) return;
    this.hexahedron(
      [
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y0, z1],
        [x0, y0, z1],
        [x0, y1, z0],
        [x1, y1, z0],
        [x1, y1, z1],
        [x0, y1, z1],
      ],
      skipBottom,
    );
  }

  /**
   * Any 6-sided solid given as a deformed box. Corner order: bottom 000, 100, 101, 001, then top
   * 010, 110, 111, 011 (as xyz bits of a right-handed local frame). Collapsed faces are skipped.
   */
  hexahedron(c: readonly P[], skipBottom = false): void {
    const [b0, b1, b2, b3, t0, t1, t2, t3] = c as [P, P, P, P, P, P, P, P];
    this.polygon([t0, t3, t2, t1]); // top
    if (!skipBottom) this.polygon([b0, b1, b2, b3]); // bottom
    this.polygon([b1, t1, t2, b2]); // +x
    this.polygon([b0, b3, t3, t0]); // -x
    this.polygon([b3, b2, t2, t3]); // +z
    this.polygon([b0, t0, t1, b1]); // -z
  }

  /** Box of size `size` centered on `center` in XZ (bottom at center.y), rotated by `yaw` radians about +y. */
  orientedBox(center: P, size: P, yaw: number): void {
    const [cx, cy, cz] = center;
    const [hx, sy, hz] = [size[0] / 2, size[1], size[2] / 2];
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const at = (lx: number, y: number, lz: number): P => [
      cx + lx * c + lz * s,
      cy + y,
      cz - lx * s + lz * c,
    ];
    const b = [at(-hx, 0, -hz), at(hx, 0, -hz), at(hx, 0, hz), at(-hx, 0, hz)];
    const t = [at(-hx, sy, -hz), at(hx, sy, -hz), at(hx, sy, hz), at(-hx, sy, hz)];
    this.polygon([t[0]!, t[3]!, t[2]!, t[1]!]);
    this.polygon([b[0]!, b[1]!, b[2]!, b[3]!]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.polygon([b[i]!, t[i]!, t[j]!, b[j]!]);
    }
  }

  /**
   * Round bar or cone frustum from `a` to `b` with smooth side normals. `ra`/`rb` are the radii at each
   * end (0 collapses that end to a point); caps are flat. Used for barrels, pipes, wheels and tanks.
   */
  cylinder(a: P, b: P, ra: number, rb: number, segments = 10, capA = true, capB = true): void {
    const f = frame(a, b);
    if (!f || (ra <= 0 && rb <= 0)) return;
    const { u, v } = f;
    const radial = (i: number): P => {
      const t = (i / segments) * Math.PI * 2;
      const cs = Math.cos(t),
        sn = Math.sin(t);
      return [u[0] * cs + v[0] * sn, u[1] * cs + v[1] * sn, u[2] * cs + v[2] * sn];
    };
    const ring = (c: P, r: number): P[] =>
      Array.from({ length: segments }, (_, i) => {
        const n = radial(i);
        return [c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r] as P;
      });
    const A = ring(a, ra),
      B = ring(b, rb);
    // Normals turn with the placement's yaw (scale is ignored: close enough for mild stretches).
    const yaw = this.placement?.yaw ?? 0;
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      const base = this.vertexCount;
      // Seen from outside this winds counter-clockwise, because (u, v, d) is right-handed.
      const quad: [P, number][] = [
        [A[i]!, i],
        [A[j]!, j],
        [B[j]!, j],
        [B[i]!, i],
      ];
      for (const [p, k] of quad) {
        const n = radial(k);
        this.pushVertex(
          this.place(p),
          n[0] * c + n[2] * s,
          n[1],
          -n[0] * s + n[2] * c,
          1,
          this.alpha,
        );
      }
      if (ra > 0) this.idx.push(base, base + 1, base + 2);
      if (rb > 0) this.idx.push(base, base + 2, base + 3);
    }
    if (capA && ra > 0) this.polygon([...A].reverse());
    if (capB && rb > 0) this.polygon(B);
  }

  /** Straight bar with a square `thickness` x `thickness` section from `a` to `b` (flat-shaded, capped). */
  beam(a: P, b: P, thickness: number): void {
    const f = frame(a, b);
    if (!f) return;
    const h = thickness / 2;
    const { u, v } = f;
    const at = (c: P, sx: number, sz: number): P => [
      c[0] + (v[0] * sx + u[0] * sz) * h,
      c[1] + (v[1] * sx + u[1] * sz) * h,
      c[2] + (v[2] * sx + u[2] * sz) * h,
    ];
    // (v, d, u) is right-handed with the bar's axis as "up", matching hexahedron's corner order.
    this.hexahedron([
      at(a, -1, -1),
      at(a, 1, -1),
      at(a, 1, 1),
      at(a, -1, 1),
      at(b, -1, -1),
      at(b, 1, -1),
      at(b, 1, 1),
      at(b, -1, 1),
    ]);
  }

  /** `alpha` keeps the vertex alpha (RGBA colors) for blended decal meshes; otherwise colors are RGB. */
  build(opts: { alpha?: boolean } = {}): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    const rgb = opts.alpha ? this.col : this.col.filter((_, i) => i % 4 !== 3);
    g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, opts.alpha ? 4 : 3));
    g.setIndex(this.vertexCount > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : this.idx);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}
