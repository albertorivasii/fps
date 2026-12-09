// Flamethrower flames (s15, doc 08): the stream from a burning flamethrower and the small flames on a
// burning player; also (s17) the short exhaust plume of a jetpack burst. Cheap on purpose (integrated-GPU laptops): each emitter is one THREE.Points of at
// most FLAME.maxParticles additive, soft round sprites (one draw call, a tiny shader, no texture), from
// a pool reused across frames. Above the Low preset up to two small orange point lights follow the
// streams; they are always in the scene (intensity 0 when idle) so shaders never recompile.
// The particle motion (`FlameParticles`) has no Three.js in it and is unit-tested in Node.
import * as THREE from 'three';
import { FLAME } from '@game/shared';
import type { V3 } from '@game/shared';

export type FlameKind = 'stream' | 'burn' | 'jet';

/** One emitter this frame: a flamethrower's nozzle, or a burning player's body centre. */
export interface FlameEmitter {
  /** Stable per source, e.g. `stream:3`, `burn:3`. */
  key: string;
  kind: FlameKind;
  origin: V3;
  /** Unit direction of the stream or jet exhaust (burn: ignored, flames rise). */
  dir: V3;
  /** Stream: particles die after this many meters (a wall in the way). Default FLAME.rangeM. */
  maxDist?: number;
}

interface KindSpec {
  capacity: number;
  /** Seconds a particle lives. */
  life: number;
  speed: number;
  /** Random velocity spread, as a fraction of the speed (stream) or m/s (burn). */
  spread: number;
  /** Upward acceleration (hot gas rises), m/s². */
  lift: number;
  size0: number;
  size1: number;
}

export const FLAME_KINDS: Record<FlameKind, KindSpec> = {
  stream: {
    capacity: FLAME.maxParticles,
    life: FLAME.rangeM / FLAME.particleSpeedMps,
    speed: FLAME.particleSpeedMps,
    spread: Math.tan((FLAME.coneHalfAngleDeg * Math.PI) / 180) * 0.8,
    lift: 3,
    size0: 0.18,
    size1: 1.5,
  },
  burn: { capacity: 20, life: 0.45, speed: 1.6, spread: 0.5, lift: 2, size0: 0.3, size1: 0.6 },
  // Jetpack exhaust (s17): a short, tight plume down and back from the pack. 16 sprites.
  jet: { capacity: 16, life: 0.2, speed: 6, spread: 0.18, lift: 0, size0: 0.14, size1: 0.45 },
};

/**
 * Our own flame stream (s18): from the nozzle as the viewmodel draws it (`nozzle`, world space),
 * along the aim `dir`. `wallDist` = distance from the eye along `dir` to the first wall (or
 * FLAME.rangeM), so the stream ends where the server's flame does: at the wall, or rangeM from the eye.
 */
export function ownStreamEmitter(
  key: string,
  eye: V3,
  dir: V3,
  nozzle: V3,
  wallDist: number,
): FlameEmitter {
  const start =
    (nozzle.x - eye.x) * dir.x + (nozzle.y - eye.y) * dir.y + (nozzle.z - eye.z) * dir.z;
  const end = Math.min(wallDist, FLAME.rangeM);
  return { key, kind: 'stream', origin: { ...nozzle }, dir, maxDist: Math.max(0, end - start) };
}

/**
 * Fallback nozzle when there is no viewmodel pose (e.g. tests): a little right of and below the eye,
 * out in front, about where the first-person flamethrower's nozzle is drawn at the hip.
 */
export function defaultNozzle(eye: V3, yaw: number, dir: V3): V3 {
  return {
    x: eye.x + dir.x * 0.55 + Math.cos(yaw) * 0.12,
    y: eye.y + dir.y * 0.55 - 0.18,
    z: eye.z + dir.z * 0.55 - Math.sin(yaw) * 0.12,
  };
}

/** Jet exhaust ramp: blue-white core, then a short orange tail that fades fast. */
export function jetColor(t: number, out: [number, number, number] = [0, 0, 0]) {
  const fade = Math.max(0, 1 - t);
  if (t < 0.25) {
    const k = t / 0.25;
    out[0] = 0.75 + 0.25 * k;
    out[1] = 0.85 - 0.15 * k;
    out[2] = 1 - 0.6 * k;
  } else {
    const k = Math.min(1, (t - 0.25) / 0.75);
    out[0] = 1 - 0.4 * k;
    out[1] = 0.7 - 0.5 * k;
    out[2] = 0.4 - 0.35 * k;
  }
  out[0] *= fade * 0.8;
  out[1] *= fade * 0.8;
  out[2] *= fade * 0.8;
  return out;
}

/** Small seeded PRNG (mulberry32) so tests are repeatable. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Colour ramp over a particle's life t in 0..1: white-yellow core, orange body, dark red smoke. */
export function flameColor(t: number, out: [number, number, number] = [0, 0, 0]) {
  const fade = t < 0.7 ? 1 : Math.max(0, 1 - (t - 0.7) / 0.3);
  if (t < 0.15) {
    const k = t / 0.15;
    out[0] = 1;
    out[1] = 0.85 - 0.3 * k;
    out[2] = 0.45 - 0.35 * k;
  } else {
    const k = Math.min(1, (t - 0.15) / 0.6);
    out[0] = 1 - 0.55 * k;
    out[1] = 0.55 - 0.47 * k;
    out[2] = 0.1 - 0.08 * k;
  }
  out[0] *= fade;
  out[1] *= fade;
  out[2] *= fade;
  return out;
}

/** The particles of one emitter: a ring buffer of fixed capacity, no allocation per frame. */
export class FlameParticles {
  readonly spec: KindSpec;
  readonly pos: Float32Array;
  readonly vel: Float32Array;
  /** Age in seconds; >= life = dead. */
  readonly age: Float32Array;
  /** Distance travelled (stream particles die past the emitter's maxDist). */
  readonly travelled: Float32Array;
  readonly maxDist: Float32Array;
  private next = 0;
  private carry = 0;
  private readonly rand: () => number;

  constructor(
    readonly kind: FlameKind,
    seed = 1,
  ) {
    this.spec = FLAME_KINDS[kind];
    const n = this.spec.capacity;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.age = new Float32Array(n).fill(Infinity);
    this.travelled = new Float32Array(n);
    this.maxDist = new Float32Array(n).fill(Infinity);
    this.rand = rng(seed);
  }

  get alive(): number {
    let n = 0;
    for (let i = 0; i < this.age.length; i++) if (this.age[i]! < this.spec.life) n++;
    return n;
  }

  /** Advances `dt` seconds, emitting from `src` (null = not emitting: the rest burn out). */
  step(dt: number, src: FlameEmitter | null): void {
    const s = this.spec;
    for (let i = 0; i < this.age.length; i++) {
      if (!(this.age[i]! < s.life)) continue;
      this.age[i] = this.age[i]! + dt;
      const k = i * 3;
      this.vel[k + 1] = this.vel[k + 1]! + s.lift * dt;
      const dx = this.vel[k]! * dt;
      const dy = this.vel[k + 1]! * dt;
      const dz = this.vel[k + 2]! * dt;
      this.pos[k] = this.pos[k]! + dx;
      this.pos[k + 1] = this.pos[k + 1]! + dy;
      this.pos[k + 2] = this.pos[k + 2]! + dz;
      this.travelled[i] = this.travelled[i]! + Math.hypot(dx, dy, dz);
      if (this.travelled[i]! > this.maxDist[i]!) this.age[i] = Infinity;
    }
    if (!src) {
      this.carry = 0;
      return;
    }
    // Emit at the rate that keeps the whole pool in use: capacity per lifetime.
    this.carry += (dt * s.capacity) / s.life;
    while (this.carry >= 1) {
      this.carry -= 1;
      this.spawn(src, this.rand() * dt);
    }
  }

  private spawn(src: FlameEmitter, preAge: number): void {
    const s = this.spec;
    const i = this.next;
    this.next = (this.next + 1) % s.capacity;
    const r = this.rand;
    const k = i * 3;
    let vx: number;
    let vy: number;
    let vz: number;
    let ox = src.origin.x;
    let oy = src.origin.y;
    let oz = src.origin.z;
    if (src.kind === 'stream' || src.kind === 'jet') {
      const sp = s.speed * (0.85 + 0.3 * r());
      vx = (src.dir.x + (r() * 2 - 1) * s.spread) * sp;
      vy = (src.dir.y + (r() * 2 - 1) * s.spread) * sp;
      vz = (src.dir.z + (r() * 2 - 1) * s.spread) * sp;
    } else {
      // Anywhere on the body: a short column around the centre.
      ox += (r() * 2 - 1) * 0.25;
      oy += (r() * 2 - 1) * 0.6;
      oz += (r() * 2 - 1) * 0.25;
      vx = (r() * 2 - 1) * s.spread;
      vy = s.speed * (0.6 + 0.6 * r());
      vz = (r() * 2 - 1) * s.spread;
    }
    this.pos[k] = ox + vx * preAge;
    this.pos[k + 1] = oy + vy * preAge;
    this.pos[k + 2] = oz + vz * preAge;
    this.vel[k] = vx;
    this.vel[k + 1] = vy;
    this.vel[k + 2] = vz;
    this.age[i] = preAge;
    this.travelled[i] = 0;
    this.maxDist[i] = src.kind === 'stream' ? (src.maxDist ?? FLAME.rangeM) : Infinity;
  }
}

const VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
uniform float uScale;
varying vec3 vColor;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(0.05, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
varying vec3 vColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = dot(c, c) * 4.0;
  if (d > 1.0) discard;
  float a = 1.0 - d;
  gl_FragColor = vec4(vColor, a * a);
}`;

interface Slot {
  particles: FlameParticles;
  points: THREE.Points;
  geo: THREE.BufferGeometry;
  key: string | null;
  /** Emitting this frame (stream lights follow these). */
  src: FlameEmitter | null;
}

/**
 * Most emitters drawn at once (6 players: 6 streams + 6 burning bodies + 6 jet plumes, plus slack).
 * Slots are created on demand, so a match without flamethrowers or jets never builds them.
 */
const MAX_EMITTERS = 20;
const MAX_LIGHTS = 2;

export class FlameEffects {
  readonly group = new THREE.Group();
  private readonly material: THREE.ShaderMaterial;
  private readonly slots: Slot[] = [];
  private readonly lights: THREE.PointLight[] = [];
  private seed = 1;
  private time = 0;
  private readonly color: [number, number, number] = [0, 0, 0];
  private readonly tmp = new THREE.Vector2();

  constructor(opts: { lights: boolean }) {
    this.group.name = 'flames';
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uScale: { value: 400 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    if (opts.lights)
      for (let i = 0; i < MAX_LIGHTS; i++) {
        const l = new THREE.PointLight(0xff7a2a, 0, 7, 2);
        this.lights.push(l);
        this.group.add(l);
      }
  }

  /** Emitters currently holding a pool slot (live particles or emitting). */
  get active(): number {
    return this.slots.filter((s) => s.key !== null).length;
  }

  private slotFor(e: FlameEmitter): Slot | null {
    const free = this.slots.find((s) => s.key === null && s.particles.kind === e.kind);
    if (free) {
      free.key = e.key;
      return free;
    }
    if (this.slots.length >= MAX_EMITTERS) return null;
    const particles = new FlameParticles(e.kind, this.seed++);
    const n = particles.spec.capacity;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(n), 1));
    const points = new THREE.Points(geo, this.material);
    points.frustumCulled = false; // particles move every frame; the bounds would always be stale
    points.onBeforeRender = (renderer, _scene, camera) => {
      const rt = renderer.getRenderTarget();
      const h = rt ? rt.height : renderer.getDrawingBufferSize(this.tmp).y;
      const fov = camera instanceof THREE.PerspectiveCamera ? camera.getEffectiveFOV() : 70;
      this.material.uniforms.uScale!.value = h / (2 * Math.tan((fov * Math.PI) / 360));
    };
    this.group.add(points);
    const slot: Slot = { particles, points, geo, key: e.key, src: null };
    this.slots.push(slot);
    return slot;
  }

  /** One frame: every source that is emitting now. Sources not listed burn out and free their slot. */
  update(dt: number, emitters: readonly FlameEmitter[]): void {
    this.time += dt;
    const byKey = new Map(emitters.map((e) => [e.key, e]));
    for (const s of this.slots) {
      if (s.key === null) continue;
      s.src = byKey.get(s.key) ?? null;
      byKey.delete(s.key);
    }
    for (const e of byKey.values()) {
      const s = this.slotFor(e);
      if (s) s.src = e;
    }
    let light = 0;
    for (const s of this.slots) {
      if (s.key === null) continue;
      s.particles.step(dt, s.src);
      this.fill(s);
      if (!s.src && s.particles.alive === 0) {
        s.key = null;
        s.points.visible = false;
        continue;
      }
      s.points.visible = true;
      const l = this.lights[light];
      if (l && s.src && s.src.kind === 'stream') {
        light++;
        const d = Math.min(2.5, s.src.maxDist ?? FLAME.rangeM);
        l.position.set(
          s.src.origin.x + s.src.dir.x * d,
          s.src.origin.y + s.src.dir.y * d,
          s.src.origin.z + s.src.dir.z * d,
        );
        l.intensity = 6 + 2.5 * Math.sin(this.time * 37) + 1.5 * Math.sin(this.time * 61);
      }
    }
    for (; light < this.lights.length; light++) this.lights[light]!.intensity = 0;
  }

  private fill(s: Slot): void {
    const p = s.particles;
    const spec = p.spec;
    const pos = s.geo.getAttribute('position') as THREE.BufferAttribute;
    const col = s.geo.getAttribute('aColor') as THREE.BufferAttribute;
    const size = s.geo.getAttribute('aSize') as THREE.BufferAttribute;
    const P = pos.array as Float32Array;
    const C = col.array as Float32Array;
    const S = size.array as Float32Array;
    for (let i = 0; i < spec.capacity; i++) {
      const k = i * 3;
      const a = p.age[i]!;
      if (!(a < spec.life)) {
        S[i] = 0;
        C[k] = C[k + 1] = C[k + 2] = 0;
        continue;
      }
      const t = a / spec.life;
      P[k] = p.pos[k]!;
      P[k + 1] = p.pos[k + 1]!;
      P[k + 2] = p.pos[k + 2]!;
      if (p.kind === 'jet') jetColor(t, this.color);
      else flameColor(t, this.color);
      C[k] = this.color[0];
      C[k + 1] = this.color[1];
      C[k + 2] = this.color[2];
      S[i] = spec.size0 + (spec.size1 - spec.size0) * Math.sqrt(t);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    size.needsUpdate = true;
  }

  clear(): void {
    for (const s of this.slots) {
      s.key = null;
      s.src = null;
      s.points.visible = false;
      s.particles.age.fill(Infinity);
    }
    for (const l of this.lights) l.intensity = 0;
  }

  dispose(): void {
    for (const s of this.slots) s.geo.dispose();
    this.material.dispose();
    this.group.clear();
    this.slots.length = 0;
  }
}
