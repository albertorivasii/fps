// Local-only shot effects (doc 03): the local player's muzzle flash and tracers appear the moment
// the shot is predicted. They're cosmetic; hits and damage come only from the server (hitConfirm).
// A pellet blast (Super Shotgun) draws one bright streak per pellet along its own ray, a spark puff
// where each pellet hits a wall (render/pelletBlast.ts) and a bigger flash; other players' blasts get
// a flash of their own, so they read from across the map.
import * as THREE from 'three';
import { raycastWorld } from '@game/shared';
import type { PhysicsWorld, PlayerId, ShotFired, V3 } from '@game/shared';
import { PelletBlasts } from '../render/pelletBlast';
import type { PelletEnd } from '../render/pelletBlast';

const TRACER_MS = 90;
const FLASH_MS = 45;
/** Single-ray tracers (pellet blasts have their own pool). */
const MAX_TRACERS = 32;
/** Sprite size of a normal muzzle flash and of a pellet blast (meters). */
const FLASH_SIZE = 0.25;
const BLAST_FLASH_SIZE = 0.75;
const BLAST_FLASH_MS = 80;
/** Tracer length when nothing is hit (beyond any map). */
const TRACER_RANGE_M = 300;
/** Tracers start a little in front of and below the eye, roughly at the viewmodel's muzzle. */
const MUZZLE_FORWARD = 0.7;
const MUZZLE_RIGHT = 0.12;
const MUZZLE_DOWN = 0.12;
/** Fully aimed, the gun is centred under the sight line, so the muzzle is just below the eye. */
const MUZZLE_DOWN_ADS = 0.045;

/**
 * Distance along a ray to the first player it would hit (other than `ignore`), or null. Lets pellet
 * streaks stop on a body instead of running through it to the wall behind.
 */
export type PlayerRayTest = (
  origin: V3,
  dir: V3,
  maxDist: number,
  ignore: PlayerId | null,
) => number | null;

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
  private flashMs = FLASH_MS;
  private flashPower = 4;
  /** Another player's shotgun blast (no light: it would cost a light per remote shooter). */
  private readonly remoteFlash: THREE.Sprite;
  private remoteFlashAt = -Infinity;
  private readonly blasts: PelletBlasts;

  constructor(
    private readonly world: PhysicsWorld,
    private readonly hitPlayer: PlayerRayTest | null = null,
  ) {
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
    this.flash.scale.setScalar(FLASH_SIZE);
    this.flash.visible = false;
    this.remoteFlash = new THREE.Sprite(this.flash.material.clone());
    this.remoteFlash.scale.setScalar(BLAST_FLASH_SIZE);
    this.remoteFlash.visible = false;
    this.blasts = new PelletBlasts(this.flash.material.map);
    this.group.add(this.flash, this.flashLight, this.remoteFlash, this.blasts.group);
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
   *
   * A shot with `pellets` (Super Shotgun) draws one streak per pellet along its ray from one muzzle
   * point, each ending on the first player (not `shooterId`) or wall it reaches, with a puff on the
   * walls, and a bigger and longer flash; `flash: false` then means "someone else's blast" and uses
   * the second, light-less flash sprite instead of none.
   */
  shot(
    shot: Pick<ShotFired, 'origin' | 'dir' | 'pellets'>,
    now: number,
    opts: {
      playerHitDist?: number | null;
      flash?: boolean;
      adsT?: number;
      shooterId?: PlayerId | null;
      /** False: flash only, no tracer (a rocket launch). Default true. */
      tracer?: boolean;
    } = {},
  ): void {
    const from = this.muzzle(shot, opts.adsT);
    if (shot.pellets && shot.pellets.length > 0) {
      this.blasts.spawn(
        from,
        shot.pellets.map((dir) => this.pelletEnd(shot.origin, dir, opts.shooterId ?? null)),
        now,
      );
      if (opts.flash === false) {
        this.remoteFlash.position.copy(from);
        this.remoteFlash.material.rotation = Math.random() * Math.PI;
        this.remoteFlashAt = now;
      } else this.fireFlash(from, now, BLAST_FLASH_SIZE, BLAST_FLASH_MS, 9);
      return;
    }
    if (opts.tracer !== false)
      this.tracer(from, shot.origin, shot.dir, opts.playerHitDist ?? null, now);
    if (opts.flash === false) return;
    this.fireFlash(from, now, FLASH_SIZE, FLASH_MS, 4);
  }

  private fireFlash(from: THREE.Vector3, now: number, size: number, ms: number, power: number) {
    this.flash.position.copy(from);
    this.flash.scale.setScalar(size);
    this.flash.material.rotation = Math.random() * Math.PI;
    this.flashLight.position.copy(from);
    this.flashAt = now;
    this.flashMs = ms;
    this.flashPower = power;
  }

  /** Where one pellet's ray from `origin` stops: the first player or wall, else far away. */
  private pelletEnd(origin: V3, dir: V3, shooterId: PlayerId | null): PelletEnd {
    const hit = raycastWorld(this.world, origin, dir, TRACER_RANGE_M);
    let dist = hit ? hit.dist : TRACER_RANGE_M;
    const body = this.hitPlayer?.(origin, dir, dist, shooterId) ?? null;
    const wall = hit !== null && (body === null || body >= dist);
    if (body !== null) dist = Math.min(dist, body);
    return {
      x: origin.x + dir.x * dist,
      y: origin.y + dir.y * dist,
      z: origin.z + dir.z * dist,
      wall,
    };
  }

  /** One tracer from the muzzle to where the ray from `origin` along `dir` ends. */
  private tracer(
    from: THREE.Vector3,
    origin: ShotFired['origin'],
    dir: ShotFired['dir'],
    playerHitDist: number | null,
    now: number,
  ): void {
    const range = TRACER_RANGE_M;
    const hit = raycastWorld(this.world, origin, dir, range);
    const dist = Math.min(hit ? hit.dist : range, playerHitDist ?? Infinity);
    const to = new THREE.Vector3(origin.x, origin.y, origin.z).addScaledVector(
      new THREE.Vector3(dir.x, dir.y, dir.z),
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
  }

  update(now: number): void {
    for (const t of this.tracers) t.line.visible = now - t.bornAt < TRACER_MS;
    this.tracerMat.opacity = 0.9;
    const f = now - this.flashAt;
    this.flash.visible = f < this.flashMs;
    this.flashLight.intensity = f < this.flashMs ? this.flashPower * (1 - f / this.flashMs) : 0;
    this.remoteFlash.visible = now - this.remoteFlashAt < BLAST_FLASH_MS;
    this.blasts.update(now);
  }

  dispose(): void {
    for (const t of this.tracers) t.line.geometry.dispose();
    this.tracerMat.dispose();
    this.flash.material.map?.dispose();
    this.flash.material.dispose();
    this.remoteFlash.material.dispose();
    this.blasts.dispose();
  }
}
