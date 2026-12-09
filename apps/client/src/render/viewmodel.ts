// First-person viewmodel, drawn in its own pass after the world (depth cleared) so it never clips into
// walls. Each weapon starts as a box placeholder; `loadModels` swaps in the CC0 gun models from the asset
// manifest (track I: meters, muzzle toward -z, grip at the origin) and adds the iron sights and arms from
// viewmodelRig.ts. Poses are per weapon: aimed, the sight line sits on the camera axis.
// The Super Shotgun has no asset: its procedural model (shotgunModel.ts) is attached right away, and its
// barrels hinge open while it reloads. The Rocket Launcher (rocketModel.ts) and the Flamethrower
// (flamethrowerModel.ts) are procedural too, and so is the Revolver (revolverModel.ts, s17), which
// never aims (`noAds`): it always stays on its hip pose.
// s18: while the flamethrower burns, a small additive glow flickers on its nozzle, and `muzzleWorld`
// maps the nozzle to the world camera so the world-space flame stream starts where the gun is drawn.
import * as THREE from 'three';
import { WEAPON_IDS, WEAPONS } from '@game/shared';
import type { WeaponId, WeaponStats } from '@game/shared';
import { loadManifest, loadModel } from './assets';
import { mergeStatic } from './modelMerge';
import { easeAds } from './fpCamera';
import {
  WEAPON_RIGS,
  buildArms,
  buildSights,
  makeRigMaterials,
  makeViewmodelCamera,
  restPose,
} from './viewmodelRig';
import { SHOTGUN_BARRELS_NAME, SHOTGUN_OPEN_RAD, buildShotgunModel } from './shotgunModel';
import { buildRocketModel } from './rocketModel';
import { FLAMETHROWER_MUZZLE, buildFlamethrowerModel } from './flamethrowerModel';
import { buildRevolverModel } from './revolverModel';

/** Placeholder gun body size (x, y, z in meters) per weapon. */
const GUN_SIZE: Record<WeaponId, [number, number, number]> = {
  sniper: [0.05, 0.07, 0.75],
  ar: [0.05, 0.08, 0.55],
  smg: [0.05, 0.08, 0.38],
  pistol: [0.035, 0.06, 0.18],
  shotgun: [0.05, 0.06, 0.6],
  rocket: [0.07, 0.07, 0.9],
  flamethrower: [0.06, 0.06, 0.7],
  revolver: [0.03, 0.05, 0.22],
};

/** Seconds for a newly held gun to come up from below the screen. */
const RAISE_SEC = 0.3;
/** ADS progress past which a scoped weapon's viewmodel gives way to the scope overlay (track F). */
const SCOPE_OVERLAY_ADS_T = 0.85;
const TAU = Math.PI * 2;
/**
 * Share of the cosmetic muzzle rise removed when fully aimed. The camera now shows the real recoil,
 * so an aimed gun must not also tip its sights off the screen centre (was 0.7: about 0.4 degrees of
 * sight rise in a held AR burst, twice a shot's real kick).
 */
const KICK_RISE_ADS_DAMP = 0.92;

export interface ViewmodelState {
  weapon: WeaponId;
  adsT: number;
  /** Horizontal speed in m/s, for bobbing. */
  speed: number;
  grounded: boolean;
  sprinting: boolean;
  /** Seconds, for bob phase. */
  time: number;
  /** Look angles (radians). When given, the gun lags a little behind fast turns. */
  yaw?: number;
  pitch?: number;
  /** `WeaponState.shotIndex`. Each increase kicks the gun back. */
  shotIndex?: number;
  /** A reload is running (`WeaponState.reloadEndTick !== null`): the gun dips and tilts. */
  reloading?: boolean;
  /** `WeaponState.meleeReadyTick`. Each increase plays the melee bash (D147). */
  meleeReadyTick?: number;
  /** s18: our flamethrower is burning (the nozzle glows). */
  flaming?: boolean;
}

/**
 * Maps a point in viewmodel camera space (the viewmodel camera sits at the origin looking down -z)
 * to the world point that the world camera draws at the same pixel and the same view depth. The two
 * cameras have different fields of view, so a plain camera-space copy would land elsewhere on screen.
 * `worldCam.matrixWorld` must be current.
 */
export function viewmodelToWorld(
  p: THREE.Vector3,
  vmCam: THREE.PerspectiveCamera,
  worldCam: THREE.PerspectiveCamera,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const depth = Math.max(0.05, -p.z);
  const tvm = Math.tan((vmCam.getEffectiveFOV() * Math.PI) / 360);
  const tw = Math.tan((worldCam.getEffectiveFOV() * Math.PI) / 360);
  // Pixel position (NDC) of p in the viewmodel camera, then the same NDC at the same depth.
  const ndcX = p.x / (depth * tvm * vmCam.aspect);
  const ndcY = p.y / (depth * tvm);
  out.set(ndcX * depth * tw * worldCam.aspect, ndcY * depth * tw, -depth);
  return out.applyMatrix4(worldCam.matrixWorld);
}

/** Nozzle glow sprite: 32x32 soft radial dot, built once. */
function makeGlowTexture(): THREE.DataTexture {
  const n = 32;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const dx = (x + 0.5) / n - 0.5;
      const dy = (y + 0.5) / n - 0.5;
      const a = Math.max(0, 1 - Math.hypot(dx, dy) * 2);
      const i = (y * n + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * a * 255);
    }
  const tex = new THREE.DataTexture(data, n, n);
  tex.needsUpdate = true;
  return tex;
}

/** Glow size (m, gun space). */
const NOZZLE_GLOW_SIZE = 0.09;

const smoothstep = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/** Melee bash: a quick shove forward and across, then back (D147). */
const MELEE_SWING_SEC = 0.35;
const MELEE_OUT_SEC = 0.09;
/** 0..1..0 over the swing: fast out, slower return. */
export function meleeSwingCurve(t: number): number {
  if (t <= 0 || t >= MELEE_SWING_SEC) return 0;
  if (t < MELEE_OUT_SEC) return smoothstep(t / MELEE_OUT_SEC);
  return 1 - smoothstep((t - MELEE_OUT_SEC) / (MELEE_SWING_SEC - MELEE_OUT_SEC));
}

export class Viewmodel {
  readonly scene = new THREE.Scene();
  readonly camera = makeViewmodelCamera(1);
  private readonly guns = new Map<WeaponId, THREE.Group>();
  private readonly light = new THREE.DirectionalLight(0xfff4e0, 2.5);
  private readonly rigMaterials = makeRigMaterials();
  private current: WeaponId | null = null;
  private sprintBlend = 0;
  private reloadBlend = 0;
  /** 0 = just swapped to this gun (below the screen), 1 = up. */
  private raise = 1;
  /** Recoil kick, 1 per shot, decaying. */
  private kick = 0;
  private lastShotIndex: number | null = null;
  /** Highest `meleeReadyTick` seen, so a server correction can't replay a swing. */
  private lastMeleeTick: number | null = null;
  /** Seconds since the last melee started (Infinity = none running). */
  private meleeT = Infinity;
  private lastYaw: number | null = null;
  private lastPitch: number | null = null;
  /** Smoothed look speed (rad/s) the gun lags behind. */
  private swayYaw = 0;
  private swayPitch = 0;
  /** The shotgun's hinged barrels (with the support arm riding on them), for the break-open reload. */
  private breakAction: THREE.Object3D | null = null;
  /** s18: additive glow on the flamethrower nozzle while it burns. */
  private readonly nozzleGlow: THREE.Sprite;
  private readonly glowTex = makeGlowTexture();

  constructor() {
    const body = new THREE.MeshStandardMaterial({
      color: '#4a4e52',
      roughness: 0.45,
      metalness: 0.3,
    });
    const grip = new THREE.MeshStandardMaterial({ color: '#4a3b2c', roughness: 0.8 });
    const sight = new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.3, metalness: 0.8 });
    for (const id of WEAPON_IDS) {
      const [w, h, l] = GUN_SIZE[id];
      const rig = WEAPON_RIGS[id];
      const scoped = WEAPONS[id].scopeOverlay;
      const g = new THREE.Group();
      // The box's top (or the scope's axis) sits just under the sight line, like the real model's.
      const top = scoped ? rig.sightY - 0.03 : rig.sightY - 0.004;
      const main = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), body);
      main.position.set(0, top - h / 2, -l / 2);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, h * 1.4, 0.05), grip);
      handle.position.set(0, top - h * 1.4, -0.06);
      handle.rotation.x = -0.25;
      g.add(main, handle);
      if (scoped) {
        const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.26, 12), sight);
        scope.rotation.x = Math.PI / 2;
        scope.position.set(0, rig.sightY, -0.16);
        g.add(scope);
      }
      g.visible = false;
      this.guns.set(id, g);
      this.scene.add(g);
    }
    this.scene.add(
      new THREE.HemisphereLight(0xdfe8f5, 0x6b5a45, 1.2),
      this.light,
      this.light.target,
    );
    this.attachModel('shotgun', buildShotgunModel());
    this.attachModel('rocket', buildRocketModel());
    this.attachModel('flamethrower', buildFlamethrowerModel());
    this.attachModel('revolver', buildRevolverModel());
    this.nozzleGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: 0xffa040,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        toneMapped: false,
      }),
    );
    this.nozzleGlow.position.set(
      FLAMETHROWER_MUZZLE[0],
      FLAMETHROWER_MUZZLE[1],
      FLAMETHROWER_MUZZLE[2] - 0.02,
    );
    this.nozzleGlow.scale.setScalar(NOZZLE_GLOW_SIZE);
    this.nozzleGlow.visible = false;
    this.nozzleGlow.renderOrder = 1;
    this.guns.get('flamethrower')!.add(this.nozzleGlow);
  }

  /**
   * s18: the flamethrower's nozzle in world space (see `viewmodelToWorld`), or null when the held
   * gun isn't the flamethrower. Call after `update` for this frame.
   */
  muzzleWorld(worldCam: THREE.PerspectiveCamera, out = new THREE.Vector3()): THREE.Vector3 | null {
    if (this.current !== 'flamethrower') return null;
    const gun = this.guns.get('flamethrower')!;
    gun.updateMatrixWorld(true);
    const p = new THREE.Vector3(...FLAMETHROWER_MUZZLE).applyMatrix4(gun.matrixWorld);
    worldCam.updateMatrixWorld();
    return viewmodelToWorld(p, this.camera, worldCam, out);
  }

  /** Replaces the box guns with the art models (plus sights and arms) when they're available. */
  async loadModels(renderer: THREE.WebGLRenderer): Promise<void> {
    const manifest = await loadManifest();
    if (!manifest) return;
    await Promise.all(
      WEAPON_IDS.map(async (id) => {
        const art = manifest.models[id];
        if (!art || art.kind !== 'weapon') return;
        try {
          const model = (await loadModel(renderer, art.file)).scene.clone();
          mergeStatic(model); // one draw per gun (D133)
          this.attachModel(id, model);
        } catch (err) {
          console.warn(`viewmodel ${id} failed to load`, err);
        }
      }),
    );
  }

  /** Swaps a weapon's placeholder for its model (gun space: meters, muzzle -z) plus sights and arms. */
  attachModel(id: WeaponId, model: THREE.Object3D): void {
    const group = this.guns.get(id)!;
    for (const child of [...group.children]) child.visible = false;
    group.add(model);
    const sights = buildSights(id, this.rigMaterials);
    if (sights) group.add(sights);
    const arms = buildArms(id, this.rigMaterials);
    group.add(arms);
    // Break action: the support hand holds the forend, so it swings down with the barrels.
    const barrels = model.getObjectByName(SHOTGUN_BARRELS_NAME);
    const leftArm = arms.getObjectByName('arm-left');
    if (barrels && leftArm) {
      group.updateMatrixWorld(true);
      barrels.attach(leftArm);
      this.breakAction = barrels;
    }
  }

  /** The group holding a weapon's gun and arms, posed in camera space by `update`. */
  gunGroup(id: WeaponId): THREE.Group {
    return this.guns.get(id)!;
  }

  /** Share the world's image-based light so metals don't render black. */
  setEnvironment(tex: THREE.Texture | null, intensity = 0.8): void {
    this.scene.environment = tex;
    this.scene.environmentIntensity = intensity;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** `sunDirView` = direction the sun's light travels, in camera space. */
  update(s: ViewmodelState, sunDirView: THREE.Vector3, dt: number): void {
    const swapped = this.current !== s.weapon;
    if (swapped) {
      if (this.current) {
        this.guns.get(this.current)!.visible = false;
        this.raise = 0; // not on the very first gun: that one starts up
      }
      this.current = s.weapon;
      this.kick = 0;
    }
    const gun = this.guns.get(s.weapon)!;
    const rig = WEAPON_RIGS[s.weapon];
    const scoped = WEAPONS[s.weapon].scopeOverlay;
    // A scoped gun finishes coming up by the time the overlay takes over, so the scope is already
    // centered on the eye in the last frame it is drawn.
    // s17: a gun that can't aim (Revolver) stays at the hip whatever adsT says.
    const adsT = (WEAPONS[s.weapon] as WeaponStats).noAds ? 0 : s.adsT;
    const ads = easeAds(scoped ? adsT / SCOPE_OVERLAY_ADS_T : adsT);
    const hip = 1 - ads;
    // The sniper's scope overlay (track F) replaces the viewmodel once mostly aimed.
    gun.visible = !(scoped && s.adsT > SCOPE_OVERLAY_ADS_T);

    // Recoil kick: one impulse per new shot, then a quick settle.
    if (s.shotIndex !== undefined) {
      if (!swapped && this.lastShotIndex !== null && s.shotIndex > this.lastShotIndex) {
        this.kick = Math.min(this.kick + 1, 1.6);
      }
      this.lastShotIndex = s.shotIndex;
    }
    this.kick *= Math.exp(-dt * 16);

    // Melee: a new, higher meleeReadyTick means a bash just started.
    if (s.meleeReadyTick !== undefined) {
      if (this.lastMeleeTick !== null && s.meleeReadyTick > this.lastMeleeTick) this.meleeT = 0;
      this.lastMeleeTick = Math.max(this.lastMeleeTick ?? -Infinity, s.meleeReadyTick);
    }
    this.meleeT += dt;
    const bash = meleeSwingCurve(this.meleeT);

    // Sway: the gun trails the view on fast turns and catches up.
    if (s.yaw !== undefined && s.pitch !== undefined) {
      if (this.lastYaw !== null && this.lastPitch !== null && dt > 0) {
        let dYaw = (s.yaw - this.lastYaw) % TAU;
        if (dYaw > Math.PI) dYaw -= TAU;
        else if (dYaw < -Math.PI) dYaw += TAU;
        const k = 1 - Math.exp(-dt * 10);
        this.swayYaw += (dYaw / dt - this.swayYaw) * k;
        this.swayPitch += ((s.pitch - this.lastPitch) / dt - this.swayPitch) * k;
      }
      this.lastYaw = s.yaw;
      this.lastPitch = s.pitch;
    }
    const swayAmt = 1 - ads * 0.8;
    const swayX = Math.max(-1, Math.min(1, this.swayYaw / 6)) * swayAmt;
    const swayY = Math.max(-1, Math.min(1, this.swayPitch / 6)) * swayAmt;

    const blend = 1 - Math.exp(-dt * 12);
    this.sprintBlend += ((s.sprinting ? 1 : 0) - this.sprintBlend) * blend;
    this.reloadBlend += ((s.reloading ? 1 : 0) - this.reloadBlend) * (1 - Math.exp(-dt * 9));
    this.raise = Math.min(1, this.raise + dt / RAISE_SEC);
    const lowered = 1 - smoothstep(this.raise);
    const sprint = this.sprintBlend * hip;
    const reload = this.reloadBlend * hip;

    const bobAmt = s.grounded ? Math.min(s.speed / 7.5, 1) * (1 - ads * 0.9) : 0;
    const phase = s.time * (s.sprinting ? 11 : 8.5);
    const breathe = Math.sin(s.time * 1.7) * 0.0012 * (1 - ads * 0.7);

    restPose(s.weapon, ads, gun);
    const p = gun.position;
    const r = gun.rotation;
    // Turning left (yaw up) leaves the gun behind on the right; looking up leaves it low.
    p.x += Math.sin(phase) * 0.012 * bobAmt + swayX * 0.012;
    p.y +=
      -Math.abs(Math.cos(phase)) * 0.01 * bobAmt +
      breathe -
      swayY * 0.01 -
      sprint * 0.04 -
      reload * 0.07 -
      lowered * 0.3;
    p.z += this.kick * rig.kickBack * (1 - ads * 0.45);
    // Bash: shove the gun forward and in toward the centre, stock leading.
    p.x -= bash * 0.07;
    p.y += bash * 0.03;
    p.z -= bash * 0.16;
    r.x +=
      this.kick * rig.kickRise * (1 - ads * KICK_RISE_ADS_DAMP) -
      swayY * 0.03 -
      sprint * 0.22 +
      reload * 0.3 -
      lowered * 0.9;
    r.y += -swayX * 0.04 + sprint * 0.55 + reload * 0.25 - bash * 0.6;
    r.z += swayX * 0.03 + sprint * 0.2 - reload * 0.5 + bash * 0.7;
    // The double barrel breaks open for as long as it reloads (also when aimed), then snaps shut.
    if (this.breakAction)
      this.breakAction.rotation.x =
        s.weapon === 'shotgun' ? -SHOTGUN_OPEN_RAD * smoothstep(this.reloadBlend) : 0;

    const glow = s.flaming === true && s.weapon === 'flamethrower';
    this.nozzleGlow.visible = glow;
    if (glow)
      this.nozzleGlow.scale.setScalar(
        NOZZLE_GLOW_SIZE * (1 + 0.18 * Math.sin(s.time * 41) + 0.1 * Math.sin(s.time * 67)),
      );

    this.light.position.copy(sunDirView).negate();
    this.light.target.position.set(0, 0, 0);
  }

  render(renderer: THREE.WebGLRenderer): void {
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    for (const m of Object.values(this.rigMaterials)) (m as THREE.Material).dispose();
    this.nozzleGlow.material.dispose();
    this.glowTex.dispose();
  }
}
