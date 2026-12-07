// Projectiles from the snapshots (v11, doc 08): sticky grenades, throwing knives and (v12) rockets,
// the explosion flash (grenades and rockets share it), and the camera shake it causes.
//
// Cheap on purpose (integrated GPUs): two shared low-poly geometries (a 80-triangle sphere for the
// grenade, a 24-triangle merged blade + handle for the knife, a 40-triangle rocket with a glowing
// tail), shared materials, no textures, no shadows, no smoke trail. An explosion is one additive sphere from a pool of 4 plus, above the Low preset, one
// point light that is always in the scene at intensity 0 (adding a light later would recompile
// every material).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GRENADE } from '@game/shared';
import type { InterpProjectile } from '../net/snapshotBuffer';
import { buildRocketProjectileGeometry } from './rocketModel';

/** Pooled explosions drawn at once; a fifth reuses the oldest. */
export const MAX_EXPLOSIONS = 4;
/** Flash sphere radius at the start and end of its life (m). */
const FLASH_START_R = 0.4;
const FLASH_END_R = 2.6;
const LIGHT_INTENSITY = 60;
const LIGHT_RANGE_M = 12;
/** Armed grenades blink this often (Hz). */
const BLINK_HZ = 4;
/** Knives tumble end over end in flight (rad/s). */
const KNIFE_SPIN = 22;

function knifeGeometry(): THREE.BufferGeometry {
  const paint = (g: THREE.BufferGeometry, hex: number) => {
    const c = new THREE.Color(hex);
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  };
  // Point first along -z (the travel direction), handle behind.
  const blade = paint(new THREE.BoxGeometry(0.03, 0.006, 0.17).translate(0, 0, -0.085), 0xc9d0d6);
  const handle = paint(new THREE.BoxGeometry(0.028, 0.022, 0.1).translate(0, 0, 0.05), 0x2a2420);
  const merged = mergeGeometries([blade.toNonIndexed(), handle.toNonIndexed()], false)!;
  blade.dispose();
  handle.dispose();
  return merged;
}

/** Local camera shake from an explosion `dist` m away: 0 past GRENADE.shakeRangeM, 1 on top of it. */
export function shakeStrength(dist: number): number {
  return Math.max(0, 1 - dist / GRENADE.shakeRangeM);
}

/**
 * Decaying camera shake. `add` an impulse (0..1); `sample` returns the offset to add to the camera
 * this frame. Smooth sines, not noise, so it reads as a jolt rather than jitter.
 */
export class CameraShake {
  private amp = 0;
  private t = 0;
  /** Position amplitude (m) and angle amplitude (rad) at strength 1. */
  static readonly POS_M = 0.06;
  static readonly ANGLE_RAD = 0.025;
  /** Decay time constant (s). */
  static readonly TAU = GRENADE.flashSec / 2;

  add(strength: number): void {
    this.amp = Math.min(1, Math.max(this.amp, strength));
  }

  get active(): boolean {
    return this.amp > 0.01;
  }

  sample(dt: number): { x: number; y: number; z: number; yaw: number; pitch: number } {
    this.t += dt;
    this.amp *= Math.exp(-dt / CameraShake.TAU);
    if (this.amp <= 0.01) {
      this.amp = 0;
      return { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
    }
    const a = this.amp;
    const t = this.t;
    return {
      x: Math.sin(t * 71) * a * CameraShake.POS_M,
      y: Math.sin(t * 89 + 1) * a * CameraShake.POS_M,
      z: Math.sin(t * 53 + 2) * a * CameraShake.POS_M,
      yaw: Math.sin(t * 47 + 3) * a * CameraShake.ANGLE_RAD,
      pitch: Math.sin(t * 61 + 4) * a * CameraShake.ANGLE_RAD,
    };
  }

  reset(): void {
    this.amp = 0;
  }
}

/** Radius and opacity of an explosion flash `age` seconds old (null once it's over). */
export function flashAt(age: number): { r: number; opacity: number } | null {
  const k = age / GRENADE.flashSec;
  if (k < 0 || k >= 1) return null;
  const ease = 1 - (1 - k) * (1 - k);
  return { r: FLASH_START_R + (FLASH_END_R - FLASH_START_R) * ease, opacity: (1 - k) * (1 - k) };
}

interface Flash {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  start: number;
}

export class ProjectilesView {
  readonly group = new THREE.Group();
  private readonly grenadeGeo = new THREE.IcosahedronGeometry(0.06, 1);
  private readonly knifeGeo = knifeGeometry();
  private readonly grenadeMat = new THREE.MeshStandardMaterial({
    color: 0x3d4a2c,
    roughness: 0.6,
    metalness: 0.2,
  });
  /** The blink: same grenade, lit red. */
  private readonly armedMat = new THREE.MeshStandardMaterial({
    color: 0x3d4a2c,
    emissive: 0xff2a1a,
    emissiveIntensity: 2.5,
    roughness: 0.6,
  });
  private readonly knifeMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.35,
    metalness: 0.7,
  });
  private readonly rocketGeo = buildRocketProjectileGeometry();
  private readonly rocketMat = new THREE.MeshStandardMaterial({
    color: 0x3a3f33,
    roughness: 0.5,
    metalness: 0.4,
  });
  /** The rocket motor: unlit and additive, so it glows without a light. */
  private readonly rocketGlowMat = new THREE.MeshBasicMaterial({
    color: 0xffb04a,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly meshes = new Map<number, THREE.Mesh>();
  private readonly flashGeo = new THREE.SphereGeometry(1, 12, 8);
  private readonly flashes: Flash[] = [];
  private nextFlash = 0;
  private readonly light: THREE.PointLight | null;

  constructor(opts: { light: boolean }) {
    this.group.name = 'projectiles';
    for (let i = 0; i < MAX_EXPLOSIONS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffb35c,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.flashGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.flashes.push({ mesh, mat, start: -Infinity });
    }
    this.light = opts.light ? new THREE.PointLight(0xffa050, 0, LIGHT_RANGE_M, 2) : null;
    if (this.light) this.group.add(this.light);
  }

  /** Draws the projectiles of one interpolated frame. `timeSec` drives blinking and spin. */
  sync(list: readonly InterpProjectile[], timeSec: number): void {
    const seen = new Set<number>();
    const blinkOn = Math.floor(timeSec * BLINK_HZ * 2) % 2 === 0;
    for (const p of list) {
      if (p.ended) continue;
      seen.add(p.id);
      let m = this.meshes.get(p.id);
      if (!m) {
        if (p.kind === 'rocket') {
          m = new THREE.Mesh(this.rocketGeo.body, this.rocketMat);
          m.add(new THREE.Mesh(this.rocketGeo.glow, this.rocketGlowMat));
        } else
          m = new THREE.Mesh(p.kind === 'knife' ? this.knifeGeo : this.grenadeGeo, this.grenadeMat);
        m.rotation.order = 'YXZ';
        this.meshes.set(p.id, m);
        this.group.add(m);
      }
      m.position.set(p.pos.x, p.pos.y, p.pos.z);
      if (p.kind === 'rocket') {
        m.rotation.y = p.yaw;
        m.rotation.x = p.pitch;
      } else if (p.kind === 'knife') {
        m.material = this.knifeMat;
        m.rotation.y = p.yaw;
        m.rotation.x = p.stuck ? p.pitch : p.pitch - timeSec * KNIFE_SPIN;
      } else {
        m.material = p.stuck && blinkOn ? this.armedMat : this.grenadeMat;
      }
    }
    for (const [id, m] of this.meshes) {
      if (seen.has(id)) continue;
      this.group.remove(m);
      this.meshes.delete(id);
    }
  }

  /** Starts an explosion flash (and light pulse) at `pos`. `nowSec` is the same clock as update. */
  explode(pos: { x: number; y: number; z: number }, nowSec: number): void {
    const f = this.flashes[this.nextFlash]!;
    this.nextFlash = (this.nextFlash + 1) % MAX_EXPLOSIONS;
    f.start = nowSec;
    f.mesh.position.set(pos.x, pos.y, pos.z);
    f.mesh.visible = true;
    if (this.light) this.light.position.set(pos.x, pos.y + 0.3, pos.z);
  }

  /** Animates the flashes and the light. */
  update(nowSec: number): void {
    let light = 0;
    for (const f of this.flashes) {
      if (!f.mesh.visible) continue;
      const s = flashAt(nowSec - f.start);
      if (!s) {
        f.mesh.visible = false;
        continue;
      }
      f.mesh.scale.setScalar(s.r);
      f.mat.opacity = s.opacity;
      light = Math.max(light, s.opacity);
    }
    if (this.light) this.light.intensity = light * LIGHT_INTENSITY;
  }

  /** Map change / leave: nothing in the air, no flash. */
  clear(): void {
    this.sync([], 0);
    for (const f of this.flashes) f.mesh.visible = false;
    if (this.light) this.light.intensity = 0;
  }

  dispose(): void {
    this.clear();
    this.grenadeGeo.dispose();
    this.knifeGeo.dispose();
    this.flashGeo.dispose();
    this.grenadeMat.dispose();
    this.armedMat.dispose();
    this.knifeMat.dispose();
    this.rocketGeo.body.dispose();
    this.rocketGeo.glow.dispose();
    this.rocketMat.dispose();
    this.rocketGlowMat.dispose();
    for (const f of this.flashes) f.mat.dispose();
    this.light?.dispose();
  }
}
