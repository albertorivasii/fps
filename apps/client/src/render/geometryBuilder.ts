// Accumulates flat-shaded quads/triangles into one BufferGeometry, with world-space planar UVs
// (1 UV unit = 1 m, projected along the face's dominant normal axis, i.e. box mapping).
import * as THREE from 'three';

type P = readonly [number, number, number];

export class GeometryBuilder {
  private pos: number[] = [];
  private nrm: number[] = [];
  private uv: number[] = [];
  private idx: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  /** Counter-clockwise when seen from the front. Degenerate faces are skipped. */
  polygon(points: readonly P[]): void {
    if (points.length < 3) return;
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
    const ax = Math.abs(nx),
      ay = Math.abs(ny),
      az = Math.abs(nz);
    const base = this.vertexCount;
    for (const p of points) {
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(nx, ny, nz);
      if (ay >= ax && ay >= az) this.uv.push(p[0], ny > 0 ? -p[2] : p[2]);
      else if (ax >= az) this.uv.push(nx > 0 ? -p[2] : p[2], p[1]);
      else this.uv.push(nz > 0 ? p[0] : -p[0], p[1]);
    }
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

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.vertexCount > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : this.idx);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}
