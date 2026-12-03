// First-person viewmodel, drawn in its own pass after the world (depth cleared) so it never clips into
// walls. Each weapon starts as a box placeholder; `loadModels` swaps in the CC0 gun models from the asset
// manifest (track I: meters, muzzle toward -z, grip at the origin). No arms yet.
import * as THREE from 'three';
import { WEAPONS } from '@game/shared';
import type { WeaponId } from '@game/shared';
import { loadManifest, loadModel } from './assets';
import { easeAds } from './fpCamera';

/** Gun body size (x, y, z in meters) per weapon. */
const GUN_SIZE: Record<WeaponId, [number, number, number]> = {
  sniper: [0.05, 0.07, 0.75],
  ar: [0.05, 0.08, 0.55],
  smg: [0.05, 0.08, 0.38],
  pistol: [0.035, 0.06, 0.18],
};

const HIP = new THREE.Vector3(0.13, -0.14, -0.46);
const ADS = new THREE.Vector3(0, -0.07, -0.36);
const VIEWMODEL_VFOV = 55;
const MODEL_FORWARD_M = -0.12;

export interface ViewmodelState {
  weapon: WeaponId;
  adsT: number;
  /** Horizontal speed in m/s, for bobbing. */
  speed: number;
  grounded: boolean;
  sprinting: boolean;
  /** Seconds, for bob phase. */
  time: number;
}

export class Viewmodel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(VIEWMODEL_VFOV, 1, 0.01, 10);
  private readonly guns = new Map<WeaponId, THREE.Group>();
  private readonly light = new THREE.DirectionalLight(0xfff4e0, 2.5);
  private current: WeaponId | null = null;
  private sprintBlend = 0;

  constructor() {
    const body = new THREE.MeshStandardMaterial({
      color: '#4a4e52',
      roughness: 0.45,
      metalness: 0.3,
    });
    const grip = new THREE.MeshStandardMaterial({ color: '#4a3b2c', roughness: 0.8 });
    const sight = new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.3, metalness: 0.8 });
    for (const id of Object.keys(GUN_SIZE) as WeaponId[]) {
      const [w, h, l] = GUN_SIZE[id];
      const g = new THREE.Group();
      const main = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), body);
      main.position.z = -l / 2;
      const handle = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, h * 1.4, 0.05), grip);
      handle.position.set(0, -h * 0.9, -0.06);
      handle.rotation.x = -0.25;
      g.add(main, handle);
      if (WEAPONS[id].scopeOverlay) {
        const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.26, 12), sight);
        scope.rotation.x = Math.PI / 2;
        scope.position.set(0, h / 2 + 0.03, -0.22);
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
  }

  /** Replaces the box guns with the art models when they're available. Safe to call once. */
  async loadModels(renderer: THREE.WebGLRenderer): Promise<void> {
    const manifest = await loadManifest();
    if (!manifest) return;
    await Promise.all(
      [...this.guns].map(async ([id, group]) => {
        const art = manifest.models[id];
        if (!art || art.kind !== 'weapon') return;
        try {
          const model = (await loadModel(renderer, art.file)).scene.clone();
          // Models put the grip at the origin; push them forward so the stock stays mostly off-screen.
          model.position.z = MODEL_FORWARD_M;
          for (const child of [...group.children]) child.visible = false;
          group.add(model);
        } catch (err) {
          console.warn(`viewmodel ${id} failed to load`, err);
        }
      }),
    );
  }

  /** Share the world's image-based light so metals don't render black. */
  setEnvironment(tex: THREE.Texture | null): void {
    this.scene.environment = tex;
    this.scene.environmentIntensity = 0.8;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** `sunDirView` = direction the sun's light travels, in camera space. */
  update(s: ViewmodelState, sunDirView: THREE.Vector3, dt: number): void {
    if (this.current !== s.weapon) {
      if (this.current) this.guns.get(this.current)!.visible = false;
      this.current = s.weapon;
    }
    const gun = this.guns.get(s.weapon)!;
    const ads = easeAds(s.adsT);
    // The sniper's scope overlay (track F) replaces the viewmodel once mostly aimed.
    gun.visible = !(WEAPONS[s.weapon].scopeOverlay && s.adsT > 0.85);

    this.sprintBlend += ((s.sprinting ? 1 : 0) - this.sprintBlend) * (1 - Math.exp(-dt * 12));
    const bobAmt = s.grounded ? Math.min(s.speed / 7.5, 1) * (1 - ads * 0.85) : 0;
    const phase = s.time * (s.sprinting ? 11 : 8.5);
    gun.position.lerpVectors(HIP, ADS, ads);
    gun.position.x += Math.sin(phase) * 0.012 * bobAmt;
    gun.position.y += -Math.abs(Math.cos(phase)) * 0.01 * bobAmt - this.sprintBlend * 0.05;
    gun.rotation.set(-this.sprintBlend * 0.25, this.sprintBlend * 0.6, this.sprintBlend * 0.2);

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
  }
}
