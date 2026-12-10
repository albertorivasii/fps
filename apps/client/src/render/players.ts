// Third-person players. Track N feeds interpolated snapshot data in via `PlayerAvatars.sync` and calls
// `update(dt)` each frame. Each avatar starts as a placeholder (capsule body, head sphere, colored armband,
// visor showing facing); once `loadModels` finishes it becomes the CC0 rigged soldier (track I) with
// idle/walk/run/strafe/death clips, a player-colored uniform tint and the held gun. Crouching and aiming
// are posed on top of the clips by avatarPose.ts. Super Shotgun kills (s19) fling the body back (fling.ts).
// Team Deathmatch (v14): every avatar also wears a team-coloured chest band (unlit, so it reads at a
// glance in any light), and teammates get a nameplate drawn through walls.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeSkinned, mergeStatic, paletteOf, tintedPalette } from './modelMerge';
import type { Palette } from './modelMerge';
import { BODY, HITBOX, PLAYER_COLORS, TDM } from '@game/shared';
import type { TeamId, WeaponId } from '@game/shared';
import { loadManifest, loadModel } from './assets';
import { AvatarPose } from './avatarPose';
import { buildShotgunWorldModel } from './shotgunModel';
import { buildRocketWorldModel } from './rocketModel';
import { buildFlamethrowerWorldModel } from './flamethrowerModel';
import { buildRevolverWorldModel } from './revolverModel';
import { BodyFling, FLING, FLING_LIMBS } from './fling';
import type { FlingRay } from './fling';

export interface AvatarState {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  alive: boolean;
  /** Horizontal velocity in m/s, for picking the run/strafe clip. Derived from movement when absent. */
  vx?: number;
  vz?: number;
  /** Gun shown in the avatar's hands (defaults to the AR). */
  weapon?: WeaponId;
  /** Server-assigned palette index (`LobbyPlayer.color`, v7). Falls back to the id when absent. */
  color?: number;
  /** v14 Team Deathmatch team: shows the team band. Absent in FFA. */
  team?: TeamId;
  /** v14: nameplate text (teammates in TDM), drawn over walls; null/absent = none. */
  nameplate?: string | null;
}

/** Team band (v14): height of the chest band as a fraction of the body top, and its size (m). */
export const TEAM_BAND = { atBodyFrac: 0.8, heightM: 0.12, radiusPad: 0.04 } as const;
/** Nameplate (v14): height above the feet (m, standing / crouched) and on-screen size. */
export const NAMEPLATE = { standY: 2.2, crouchY: 1.65, height: 0.032 } as const;

/** A canvas-text sprite that ignores depth (seen through walls) and keeps its screen size. */
function makeNameplate(text: string, color: string): THREE.Sprite | null {
  if (typeof document === 'undefined') return null; // Node tests
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.font = '600 34px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 6;
  g.strokeStyle = 'rgba(0, 0, 0, 0.8)';
  g.strokeText(text, 128, 34, 248);
  g.fillStyle = color;
  g.fillText(text, 128, 34, 248);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    sizeAttenuation: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(NAMEPLATE.height * 4, NAMEPLATE.height, 1);
  sprite.renderOrder = 999;
  sprite.name = 'nameplate';
  return sprite;
}

/** The loaded art the avatars share. */
export interface SoldierArt {
  scene: THREE.Object3D;
  clips: Map<string, THREE.AnimationClip>;
  guns: Map<WeaponId, THREE.Object3D>;
}

/** Clip names in the soldier model (Quaternius SWAT). It has no crouch clip; avatarPose.ts poses it. */
const CLIP = {
  idle: 'Idle_Gun',
  walk: 'Walk',
  run: 'Run',
  back: 'Run_Back',
  left: 'Run_Left',
  right: 'Run_Right',
  death: 'Death',
} as const;
type Move = Exclude<keyof typeof CLIP, 'death'>;

/** Ground speed the run clips were authored at (m/s); playback rate scales from this. */
const RUN_CLIP_SPEED = 5.5;
const WALK_CLIP_SPEED = 2.2;
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const FLAIL_Q = new THREE.Quaternion();

/** Positions jumping farther than this between frames are teleports (respawns), not movement. */
const TELEPORT_M = 4;

/** Picks the locomotion clip from velocity relative to facing (yaw 0 faces -z). */
export function pickMove(vx: number, vz: number, yaw: number): { move: Move; speed: number } {
  const speed = Math.hypot(vx, vz);
  if (speed < 0.4) return { move: 'idle', speed };
  const fwd = -Math.sin(yaw) * vx - Math.cos(yaw) * vz;
  const right = Math.cos(yaw) * vx - Math.sin(yaw) * vz;
  if (Math.abs(right) > Math.abs(fwd) * 1.2) return { move: right > 0 ? 'right' : 'left', speed };
  if (fwd < 0) return { move: 'back', speed };
  return { move: speed < 3 ? 'walk' : 'run', speed };
}

/** s19: a queued shotgun kill waits this long for the death to show; a late one still flings this soon after. */
const FLING_PENDING_SEC = 2;
const FLING_LATE_SEC = 0.3;

/** Bind-pose sphere of a skinned part, enlarged to hold every animated pose (crouch, run, death). */
export const AVATAR_SPHERE_SCALE = 1.6;

export function avatarSphere(g: THREE.BufferGeometry): THREE.Sphere {
  if (!g.boundingSphere) g.computeBoundingSphere();
  const s = g.boundingSphere!.clone();
  s.radius *= AVATAR_SPHERE_SCALE;
  return s;
}

export class Soldier {
  readonly root: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  readonly pose: AvatarPose;
  /** Holds the gun model: origin at the grip, -z along the barrel. Driven by the right hand bone. */
  readonly gunHolder = new THREE.Group();
  private gunId: WeaponId | null = null;
  private readonly materials: THREE.Material[] = [];
  /** Uniform materials to re-tint on a color change: merged (palette copy) or legacy (base color). */
  private readonly tints: { mat: THREE.MeshStandardMaterial; palette: Palette }[] = [];
  private readonly legacyTints: { mat: THREE.MeshStandardMaterial; base: THREE.Color }[] = [];
  dead = false;
  /** s19 shotgun fling: the bone of each `FLING_LIMBS` channel, and the clip pose under the flail. */
  private readonly flailBones: (THREE.Object3D | undefined)[];
  private readonly flailSaved = new Map<THREE.Object3D, THREE.Quaternion>();
  private flailApplied = false;

  constructor(
    private readonly art: SoldierArt,
    color: string,
  ) {
    this.root = SkeletonUtils.clone(art.scene);
    this.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.castShadow = true;
      o.receiveShadow = true;
      // Skinned bounds follow the bind pose, not the animation, so give skinned parts a fixed sphere big
      // enough for every clip (tested) instead of turning culling off: players behind the camera or out
      // of the sun's shadow frustum then cost no draws (D133).
      if (o instanceof THREE.SkinnedMesh) o.boundingSphere = avatarSphere(o.geometry);
      // Per-avatar uniform color so players can be told apart (doc 12).
      const mat = (o.material as THREE.MeshStandardMaterial).clone();
      const palette = paletteOf(mat);
      if (palette) this.tints.push({ mat, palette });
      else if (mat.name === 'Swat') this.legacyTints.push({ mat, base: mat.color.clone() });
      o.material = mat;
      this.materials.push(mat);
    });
    this.setColor(color);
    this.mixer = new THREE.AnimationMixer(this.root);
    for (const [name, clip] of art.clips) this.actions.set(name, this.mixer.clipAction(clip));
    const death = this.actions.get(CLIP.death);
    if (death) {
      death.setLoop(THREE.LoopOnce, 1);
      death.clampWhenFinished = true;
    }
    this.root.add(this.gunHolder);
    this.play(CLIP.idle, 0);
    // Evaluate the idle pose once so the pose layer can measure the limbs.
    this.mixer.update(0);
    this.pose = new AvatarPose(this.root);
    this.flailBones = FLING_LIMBS.map((l) => this.root.getObjectByName(l.bone));
    for (const b of this.flailBones) if (b) this.flailSaved.set(b, b.quaternion.clone());
  }

  /** Puts the flailed bones back to the clip pose (before the mixer writes the next frame). */
  private restoreFlail(): void {
    if (!this.flailApplied) return;
    for (const [b, q] of this.flailSaved) b.quaternion.copy(q);
    this.flailApplied = false;
  }

  /** Layers the fling's limb springs over the clip pose (local-axis turns per bone). */
  private applyFlail(limbs: Float32Array): void {
    for (const [b, q] of this.flailSaved) q.copy(b.quaternion);
    for (let i = 0; i < FLING_LIMBS.length; i++) {
      const b = this.flailBones[i];
      if (!b) continue;
      const axis = FLING_LIMBS[i]!.axis === 'x' ? AXIS_X : AXIS_Z;
      b.quaternion.multiply(FLAIL_Q.setFromAxisAngle(axis, limbs[i]!));
    }
    this.flailApplied = true;
  }

  /**
   * Tints the uniform. Merged model (D133): a fresh copy of the palette with the uniform's texel
   * tinted replaces this soldier's previous copy, which is disposed.
   */
  setColor(color: string): void {
    for (const t of this.tints) {
      const old = t.mat.map;
      t.mat.map = tintedPalette(t.palette, 'Swat', color, 0.45);
      if (old && old !== t.palette.map) old.dispose();
    }
    for (const t of this.legacyTints) t.mat.color.copy(t.base).lerp(new THREE.Color(color), 0.45);
  }

  private play(name: string, fade = 0.15): THREE.AnimationAction | null {
    const next = this.actions.get(name) ?? null;
    if (!next || next === this.current) return next;
    next.reset().play();
    if (this.current) next.crossFadeFrom(this.current, fade, false);
    this.current = next;
    return next;
  }

  setWeapon(id: WeaponId): void {
    if (id === this.gunId) return;
    this.gunId = id;
    this.gunHolder.clear();
    const gun = this.art.guns.get(id);
    if (gun) this.gunHolder.add(gun.clone());
  }

  /**
   * `snap` skips the crouch blend (first frame, respawn). `fling` (s19, dead only): the death clip runs
   * `FLING.clipSpeed` times faster and the limbs flail on top of it.
   */
  update(
    alive: boolean,
    vx: number,
    vz: number,
    yaw: number,
    pitch: number,
    crouching: boolean,
    dt: number,
    snap = false,
    fling: BodyFling | null = null,
  ): void {
    if (!alive) {
      const death = this.dead ? this.actions.get(CLIP.death) : this.play(CLIP.death, 0.1);
      if (death) death.timeScale = fling ? FLING.clipSpeed : 1;
      this.dead = true;
    } else {
      this.dead = false;
      const { move, speed } = pickMove(vx, vz, yaw);
      const action = this.play(CLIP[move]);
      if (action && move !== 'idle') {
        const base = move === 'walk' ? WALK_CLIP_SPEED : RUN_CLIP_SPEED;
        action.timeScale = THREE.MathUtils.clamp(speed / base, 0.6, 1.5);
      } else if (action) action.timeScale = 1;
    }
    this.pose.reset();
    this.restoreFlail();
    this.mixer.update(dt);
    if (!alive && fling) this.applyFlail(fling.limbs);
    this.gunHolder.visible = alive && this.pose.ok;
    // The death clip plays untouched; alive, crouch and aim go on top of the clip.
    if (!alive || !this.pose.ok) return;
    this.pose.apply({ crouching, pitch, weapon: this.gunId ?? 'ar' }, snap ? 0 : dt);
    // The gun rides on the right hand (world pose from the pose layer, stored relative to the soldier).
    const rootQ = this.root.getWorldQuaternion(new THREE.Quaternion());
    this.gunHolder.position.copy(this.root.worldToLocal(this.pose.gunPos.clone()));
    this.gunHolder.quaternion.copy(rootQ.invert().multiply(this.pose.gunQuat));
  }

  dispose(): void {
    this.mixer.stopAllAction();
    for (const m of this.materials) m.dispose();
    for (const t of this.tints) t.mat.map?.dispose();
  }
}

/**
 * CSS color of a palette index (`LobbyPlayer.color`, unique per player, assigned by the server). The
 * palette lives in shared config (doc 12); out-of-range values wrap.
 */
export const playerColor = (color: number): string =>
  PLAYER_COLORS[
    ((Math.trunc(color) % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length
  ]!;

class Avatar {
  readonly root = new THREE.Group();
  private soldier: Soldier | null = null;
  private last: AvatarState | null = null;
  private lastPos = new THREE.Vector3();
  private vel = new THREE.Vector2();
  private hasPos = false;
  /** False until the soldier has been posed once: the first pose snaps instead of blending in. */
  private posed = false;
  /** Palette index currently shown. */
  private color: number;
  private readonly body: THREE.Mesh;
  private readonly head: THREE.Mesh;
  private readonly band: THREE.Mesh;
  private readonly visor: THREE.Mesh;
  /** v14 team band (hidden outside TDM). */
  readonly teamBand: THREE.Mesh;
  private team: TeamId | null = null;
  private nameplate: THREE.Sprite | null = null;
  private nameplateKey = '';
  /** s19: the shotgun-kill fling in progress (or settled), until respawn. */
  fling: BodyFling | null = null;
  /** Alive flag of the last `apply` (null before the first), and seconds since the death showed. */
  alive: boolean | null = null;
  deadSec = 0;

  constructor(
    readonly id: number,
    shared: { bodyGeo: THREE.BufferGeometry; bodyMat: THREE.Material },
    color: number = id,
  ) {
    const r = BODY.capsuleRadius;
    this.body = new THREE.Mesh(shared.bodyGeo, shared.bodyMat);
    this.head = new THREE.Mesh(
      new THREE.SphereGeometry(HITBOX.stand.headRadius, 16, 12),
      new THREE.MeshStandardMaterial({ color: '#c9a98a', roughness: 0.7 }),
    );
    this.color = color;
    this.band = new THREE.Mesh(
      new THREE.CylinderGeometry(r + 0.01, r + 0.01, 0.08, 20, 1, true),
      new THREE.MeshStandardMaterial({ color: playerColor(color), roughness: 0.6 }),
    );
    this.visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.06, 0.06),
      new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.2, metalness: 0.5 }),
    );
    this.visor.position.set(0, 0.02, -HITBOX.stand.headRadius);
    this.head.add(this.visor);
    for (const m of [this.body, this.head, this.band]) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    this.teamBand = new THREE.Mesh(
      new THREE.CylinderGeometry(
        r + TEAM_BAND.radiusPad,
        r + TEAM_BAND.radiusPad,
        TEAM_BAND.heightM,
        20,
        1,
        true,
      ),
      new THREE.MeshBasicMaterial({ color: TDM.colors.red, side: THREE.DoubleSide }),
    );
    this.teamBand.name = 'teamBand';
    this.teamBand.visible = false;
    this.root.add(this.body, this.head, this.band, this.teamBand);
    this.root.name = `player:${id}`;
  }

  /** v14: team band color/visibility and the teammate nameplate. */
  private setTeam(s: AvatarState): void {
    const team = s.team ?? null;
    if (team !== this.team) {
      this.team = team;
      if (team) (this.teamBand.material as THREE.MeshBasicMaterial).color.set(TDM.colors[team]);
    }
    const hb = s.crouching ? HITBOX.crouch : HITBOX.stand;
    this.teamBand.visible = team !== null && s.alive;
    this.teamBand.position.y = hb.bodyTop * TEAM_BAND.atBodyFrac;

    const text = s.nameplate ?? null;
    const key = text && team ? `${text}|${team}` : '';
    if (key !== this.nameplateKey) {
      this.nameplateKey = key;
      this.disposeNameplate();
      if (text && team) {
        this.nameplate = makeNameplate(text, TDM.colors[team]);
        if (this.nameplate) this.root.add(this.nameplate);
      }
    }
    if (this.nameplate) {
      this.nameplate.visible = s.alive;
      this.nameplate.position.y = s.crouching ? NAMEPLATE.crouchY : NAMEPLATE.standY;
    }
  }

  private disposeNameplate(): void {
    if (!this.nameplate) return;
    this.nameplate.removeFromParent();
    this.nameplate.material.map?.dispose();
    this.nameplate.material.dispose();
    this.nameplate = null;
  }

  /** Switches from the placeholder to the soldier model. */
  useSoldier(art: SoldierArt): void {
    if (this.soldier) return;
    this.soldier = new Soldier(art, playerColor(this.color));
    for (const m of [this.body, this.head, this.band]) m.visible = false;
    this.root.add(this.soldier.root);
    if (this.last) this.apply(this.last);
  }

  /** Re-tints the armband and uniform when the server changes this player's color. */
  private setColor(color: number): void {
    if (color === this.color) return;
    this.color = color;
    (this.band.material as THREE.MeshStandardMaterial).color.set(playerColor(color));
    this.soldier?.setColor(playerColor(color));
  }

  /** s19: throws the (now dead) body back from `shooter`. Needs a soldier: the placeholder just vanishes. */
  startFling(shooter: { x: number; y: number; z: number } | null, ray: FlingRay | null): void {
    const s = this.last;
    if (!s || s.alive || !this.soldier) return;
    this.fling = new BodyFling(
      { victim: { x: s.x, y: s.y, z: s.z }, shooter, yaw: s.yaw, seed: this.id },
      ray,
    );
    this.placeFling();
  }

  private placeFling(): void {
    const f = this.fling;
    if (!f) return;
    this.root.position.set(f.pos.x, f.pos.y, f.pos.z);
    this.root.rotation.y = f.yaw;
  }

  apply(s: AvatarState): void {
    if (s.alive) {
      this.fling = null;
      this.deadSec = 0;
    } else if (this.alive) this.deadSec = 0;
    this.alive = s.alive;
    this.last = s;
    this.setColor(s.color ?? this.id);
    this.setTeam(s);
    // The soldier stays visible while dead to play its death clip; the placeholder just disappears.
    this.root.visible = s.alive || this.soldier !== null;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.y = s.yaw;
    this.placeFling();
    if (this.soldier) {
      this.soldier.setWeapon(s.weapon ?? 'ar');
      return;
    }
    const hb = s.crouching ? HITBOX.crouch : HITBOX.stand;
    // Unit-height capsule scaled to the body height below the head (caps squash a little: placeholder).
    const bodyH = hb.bodyTop;
    this.body.scale.set(1, bodyH, 1);
    this.body.position.y = bodyH / 2;
    this.band.position.y = bodyH * 0.72;
    this.head.position.y = hb.headCenterY;
    this.head.rotation.x = s.pitch;
  }

  update(dt: number): void {
    const s = this.last;
    if (!s || dt <= 0) return;
    if (!s.alive) this.deadSec += dt;
    if (this.fling) {
      this.fling.step(dt);
      this.placeFling();
    }
    // Velocity from the snapshot when given, otherwise smoothed from movement (teleports reset it).
    const p = this.root.position;
    if (s.vx !== undefined && s.vz !== undefined) {
      this.vel.set(s.vx, s.vz);
    } else if (this.hasPos && p.distanceTo(this.lastPos) < TELEPORT_M) {
      const k = 1 - Math.exp(-dt * 10);
      this.vel.x += ((p.x - this.lastPos.x) / dt - this.vel.x) * k;
      this.vel.y += ((p.z - this.lastPos.z) / dt - this.vel.y) * k;
    } else {
      this.vel.set(0, 0);
    }
    this.lastPos.copy(p);
    this.hasPos = true;
    this.soldier?.update(
      s.alive,
      this.vel.x,
      this.vel.y,
      s.yaw,
      s.pitch,
      s.crouching,
      dt,
      !this.posed,
      this.fling,
    );
    this.posed = this.soldier !== null;
  }

  dispose(): void {
    this.soldier?.dispose();
    this.disposeNameplate();
    for (const m of [this.head, this.band, this.visor, this.teamBand]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}

export class PlayerAvatars {
  readonly group = new THREE.Group();
  private readonly avatars = new Map<number, Avatar>();
  private readonly bodyGeo: THREE.BufferGeometry;
  private readonly bodyMat = new THREE.MeshStandardMaterial({ color: '#6b6f58', roughness: 0.85 });
  private art: SoldierArt | null = null;
  /** s19: map raycast for flings (null = flat ground at the death spot). */
  private ray: FlingRay | null = null;
  /** s19: shotgun kills heard before the interpolated view shows the death, by victim id. */
  private readonly pendingFlings = new Map<
    number,
    { shooter: { x: number; y: number; z: number } | null; at: number }
  >();
  private clock = 0;

  constructor() {
    // Capsule with total height 1 so apply() can scale it in y.
    const r = BODY.capsuleRadius;
    this.bodyGeo = new THREE.CapsuleGeometry(r, BODY.standHeight - 2 * r, 6, 16);
    this.bodyGeo.scale(1, 1 / BODY.standHeight, 1);
    this.group.name = 'players';
  }

  /** Shows exactly the given players (others are removed). Skip your own id when in first person. */
  sync(states: Iterable<AvatarState>): void {
    const seen = new Set<number>();
    for (const s of states) {
      seen.add(s.id);
      let a = this.avatars.get(s.id);
      if (!a) {
        a = new Avatar(s.id, { bodyGeo: this.bodyGeo, bodyMat: this.bodyMat }, s.color ?? s.id);
        if (this.art) a.useSoldier(this.art);
        this.avatars.set(s.id, a);
        this.group.add(a.root);
      }
      const died = a.alive === true && !s.alive;
      a.apply(s);
      if (died) {
        const p = this.pendingFlings.get(s.id);
        this.pendingFlings.delete(s.id);
        if (p && this.clock - p.at <= FLING_PENDING_SEC) a.startFling(p.shooter, this.ray);
      }
    }
    for (const [id, a] of this.avatars) {
      if (!seen.has(id)) {
        a.dispose();
        a.root.removeFromParent();
        this.avatars.delete(id);
      }
    }
  }

  /** Advances animation. Call once per rendered frame after `sync`. */
  update(dt: number): void {
    this.clock += dt;
    for (const a of this.avatars.values()) a.update(dt);
  }

  /** s19: the map the flings collide with (call on every map load; flings in progress stop). */
  setRay(ray: FlingRay | null): void {
    this.ray = ray;
    this.pendingFlings.clear();
    for (const a of this.avatars.values()) a.fling = null;
  }

  /**
   * s19: a shotgun kill of `victimId` by a shooter at `shooter` (null = unknown). The kill event comes
   * before the interpolated view shows the death, so the fling starts when the avatar's alive flag
   * drops; if the death already shows (event late), it starts now.
   */
  queueFling(victimId: number, shooter: { x: number; y: number; z: number } | null): void {
    const a = this.avatars.get(victimId);
    if (a && a.alive === false) {
      if (!a.fling && a.deadSec <= FLING_LATE_SEC) a.startFling(shooter, this.ray);
      return;
    }
    this.pendingFlings.set(victimId, { shooter, at: this.clock });
  }

  /** s19: the fling of a player (tests, debugging). */
  flingOf(id: number): BodyFling | null {
    return this.avatars.get(id)?.fling ?? null;
  }

  /** Switches every avatar (and later ones) to the soldier model. */
  setArt(art: SoldierArt): void {
    this.art = art;
    for (const a of this.avatars.values()) a.useSoldier(art);
  }

  /** Loads the soldier and gun models; avatars switch over when they arrive. Placeholders on failure. */
  async loadModels(renderer: THREE.WebGLRenderer): Promise<void> {
    const manifest = await loadManifest();
    const soldier = manifest?.models.soldier;
    if (!manifest || !soldier) return;
    try {
      const gltf = await loadModel(renderer, soldier.file);
      mergeSkinned(gltf.scene);
      const guns = new Map<WeaponId, THREE.Object3D>();
      await Promise.all(
        (['sniper', 'ar', 'smg', 'pistol'] as const).map(async (id) => {
          const f = manifest.models[id]?.file;
          if (!f) return;
          // A clone: the cached scene is shared with the viewmodel.
          const g = (await loadModel(renderer, f)).scene.clone();
          mergeStatic(g);
          g.traverse((o) => {
            if (o instanceof THREE.Mesh) o.castShadow = true;
          });
          guns.set(id, g);
        }),
      );
      // The Super Shotgun, Rocket Launcher, Flamethrower and Revolver have no asset; their procedural world
      // models are one mesh each.
      const shotgun = buildShotgunWorldModel();
      shotgun.castShadow = true;
      guns.set('shotgun', shotgun);
      const rocket = buildRocketWorldModel();
      rocket.castShadow = true;
      guns.set('rocket', rocket);
      const flamethrower = buildFlamethrowerWorldModel();
      flamethrower.castShadow = true;
      guns.set('flamethrower', flamethrower);
      const revolver = buildRevolverWorldModel();
      revolver.castShadow = true;
      guns.set('revolver', revolver);
      this.setArt({
        scene: gltf.scene,
        clips: new Map(gltf.animations.map((c) => [c.name, c])),
        guns,
      });
    } catch (err) {
      console.warn('soldier model failed to load; keeping placeholders', err);
    }
  }

  get count(): number {
    return this.avatars.size;
  }

  /** The avatar root for a player id (tests, debugging). */
  rootOf(id: number): THREE.Object3D | undefined {
    return this.avatars.get(id)?.root;
  }

  dispose(): void {
    this.sync([]);
    this.bodyGeo.dispose();
    this.bodyMat.dispose();
  }
}
