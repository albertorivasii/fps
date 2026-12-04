// Local-only shot effects (doc 03): the local player's muzzle flash and tracers appear the moment
// the shot is predicted. They're cosmetic; hits and damage come only from the server (hitConfirm).
import * as THREE from 'three';
import { raycastWorld } from '@game/shared';
import type { PhysicsWorld, ShotFired } from '@game/shared';

const TRACER_MS = 90;
const FLASH_MS = 45;
const MAX_TRACERS = 24;
/** Tracer length when nothing is hit (beyond any map). */
const TRACER_RANGE_M = 300;
/** Tracers start a little in front of and below the eye, roughly at the viewmodel's muzzle. */
const MUZZLE_FORWARD = 0.7;
const MUZZLE_RIGHT = 0.12;
const MUZZLE_DOWN = 0.12;
/** Fully aimed, the gun is centred under the sight line, so the muzzle is just below the eye. */
const MUZZLE_DOWN_ADS = 0.045;

interface Tracer {
  line: THREE.Line;
  bornAt: number;
}

export class ShotEffects {
  readonly group = new THREE.Group();
  private readonly tracers: Tracer[] = [];
  private readonly tracerMat = new THREE.LineBasicMaterial({
    color: '#ffe7a8',
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly flash: THREE.Sprite;
  private readonly flashLight = new THREE.PointLight('#ffc070', 0, 6, 2);
  private flashAt = -Infinity;

  constructor(private readonly world: PhysicsWorld) {
    this.group.name = 'shot-effects';
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,250,220,1)');
      grad.addColorStop(0.35, 'rgba(255,190,90,0.8)');
      grad.addColorStop(1, 'rgba(255,120,40,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
    }
    this.flash = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(c),
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
      }),
    );
    this.flash.scale.setScalar(0.25);
    this.flash.visible = false;
    this.group.add(this.flash, this.flashLight);
  }

  /** Muzzle point for a shot from `origin` looking along `dir` (world space). */
  private muzzle(shot: Pick<ShotFired, 'origin' | 'dir'>, adsT = 0): THREE.Vector3 {
    const ads = Math.min(Math.max(adsT, 0), 1);
    const d = new THREE.Vector3(shot.dir.x, shot.dir.y, shot.dir.z);
    const right = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 1, 0)).normalize();
    return new THREE.Vector3(shot.origin.x, shot.origin.y, shot.origin.z)
      .addScaledVector(d, MUZZLE_FORWARD)
      .addScaledVector(right, MUZZLE_RIGHT * (1 - ads))
      .addScaledVector(
        new THREE.Vector3(0, 1, 0),
        -(MUZZLE_DOWN + (MUZZLE_DOWN_ADS - MUZZLE_DOWN) * ads),
      );
  }

  /**
   * A local shot predicted for the first time (never for replays), or a remote player's shot from
   * a snapshot (v5). `playerHitDist` = where the server says it hit a player; otherwise the tracer
   * runs to the first wall. Remote shots skip the flash (one shared flash is for our own gun).
   */
  shot(
    shot: Pick<ShotFired, 'origin' | 'dir'>,
    now: number,
    opts: { playerHitDist?: number | null; flash?: boolean; adsT?: number } = {},
  ): void {
    const from = this.muzzle(shot, opts.adsT);
    const range = TRACER_RANGE_M;
    const hit = raycastWorld(this.world, shot.origin, shot.dir, range);
    const dist = Math.min(hit ? hit.dist : range, opts.playerHitDist ?? Infinity);
    const to = new THREE.Vector3(shot.origin.x, shot.origin.y, shot.origin.z).addScaledVector(
      new THREE.Vector3(shot.dir.x, shot.dir.y, shot.dir.z),
      dist,
    );
    let t = this.tracers.length >= MAX_TRACERS ? this.tracers.shift() : undefined;
    if (t) t.line.geometry.setFromPoints([from, to]);
    else {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([from, to]),
        this.tracerMat,
      );
      line.frustumCulled = false;
      this.group.add(line);
      t = { line, bornAt: now };
    }
    t.bornAt = now;
    t.line.visible = true;
    this.tracers.push(t);

    if (opts.flash === false) return;
    this.flash.position.copy(from);
    this.flash.material.rotation = Math.random() * Math.PI;
    this.flashLight.position.copy(from);
    this.flashAt = now;
  }

  update(now: number): void {
    for (const t of this.tracers) t.line.visible = now - t.bornAt < TRACER_MS;
    this.tracerMat.opacity = 0.9;
    const f = now - this.flashAt;
    this.flash.visible = f < FLASH_MS;
    this.flashLight.intensity = f < FLASH_MS ? 4 * (1 - f / FLASH_MS) : 0;
  }

  dispose(): void {
    for (const t of this.tracers) t.line.geometry.dispose();
    this.tracerMat.dispose();
    this.flash.material.map?.dispose();
    this.flash.material.dispose();
  }
}
