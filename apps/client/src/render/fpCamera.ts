// First-person camera. The FOV setting (70-110, default 90, doc 11) is HORIZONTAL degrees, measured at
// 16:9, which keeps the view the same on any aspect ratio ("Hor+"). Three.js wants vertical FOV.
// ADS divides the FOV angle by the weapon's `adsZoom` (config/weapons.ts), lerped by ADS progress.
import * as THREE from 'three';
import { BODY, MANTLE } from '@game/shared';

export const DEFAULT_FOV = 90;
export const MIN_FOV = 70;
export const MAX_FOV = 110;
const REF_ASPECT = 16 / 9;
/** While sliding: the FOV setting widens by this much (horizontal degrees) and the view rolls left. */
export const SLIDE_FOV_KICK_DEG = 5;
export const SLIDE_ROLL_DEG = 3;
/** Slide kick blend rate (1/s): in and out in about 0.15 s. */
const SLIDE_BLEND_RATE = 20;
const D2R = Math.PI / 180;

/** Horizontal FOV (deg, at `aspect`) -> vertical FOV (deg). */
export function hfovToVfov(hfovDeg: number, aspect: number): number {
  return (2 * Math.atan(Math.tan((hfovDeg * D2R) / 2) / aspect)) / D2R;
}

/** Vertical FOV for a horizontal-at-16:9 FOV setting, divided by `zoom`. */
export function verticalFov(settingDeg: number, zoom = 1): number {
  return hfovToVfov(settingDeg / zoom, REF_ASPECT);
}

/**
 * How much to scale mouse look so aiming feels the same zoomed in as out (matches screen-space speed
 * at the center). 1 at hipfire.
 */
export function zoomLookScale(settingDeg: number, zoom: number): number {
  if (zoom <= 1) return 1;
  const v0 = verticalFov(settingDeg) * D2R;
  const v1 = verticalFov(settingDeg, zoom) * D2R;
  return Math.tan(v1 / 2) / Math.tan(v0 / 2);
}

/** Smoothstep easing for ADS transitions. */
export const easeAds = (t: number): number => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};

export interface CameraPose {
  /** Feet position. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  /** ADS progress 0..1 (from WeaponState.adsT). */
  adsT: number;
  /** adsZoom of the held weapon. */
  zoom: number;
  /** Sliding (PlayerState.slideTicks > 0): small FOV kick and camera roll. */
  sliding?: boolean;
  /** Vaulting through a window (shared `isVaulting`): the eye ducks to `MANTLE.vaultEyeHeight`. */
  vaulting?: boolean;
}

export class FirstPersonCamera {
  readonly camera: THREE.PerspectiveCamera;
  fovSetting = DEFAULT_FOV;
  /** Eye height is smoothed so crouching doesn't snap. */
  private eye: number = BODY.standEyeHeight;
  /** Slide kick blend, 0..1. */
  private slide = 0;

  constructor(aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(verticalFov(DEFAULT_FOV), aspect, 0.05, 1000);
    this.camera.rotation.order = 'YXZ';
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  setFov(deg: number): void {
    this.fovSetting = Math.max(MIN_FOV, Math.min(MAX_FOV, deg));
  }

  /** Current zoom factor after easing. */
  effectiveZoom(adsT: number, zoom: number): number {
    return 1 + (zoom - 1) * easeAds(adsT);
  }

  /** Applies a pose. `dt` (seconds) drives eye-height smoothing; pass 0 to snap. */
  update(pose: CameraPose, dt: number): void {
    const targetEye = pose.vaulting
      ? MANTLE.vaultEyeHeight
      : pose.crouching
        ? BODY.crouchEyeHeight
        : BODY.standEyeHeight;
    // Crouch transition takes about 0.1 s; the duck into a window vault is quicker.
    const rate = pose.vaulting ? 40 : 25;
    this.eye = dt <= 0 ? targetEye : this.eye + (targetEye - this.eye) * (1 - Math.exp(-dt * rate));
    this.camera.position.set(pose.x, pose.y + this.eye, pose.z);
    const slideTarget = pose.sliding ? 1 : 0;
    this.slide =
      dt <= 0
        ? slideTarget
        : this.slide + (slideTarget - this.slide) * (1 - Math.exp(-dt * SLIDE_BLEND_RATE));
    if (slideTarget === 0 && this.slide < 1e-3) this.slide = 0;
    this.camera.rotation.set(pose.pitch, pose.yaw, this.slide * SLIDE_ROLL_DEG * D2R);
    const fov = verticalFov(
      this.fovSetting + this.slide * SLIDE_FOV_KICK_DEG,
      this.effectiveZoom(pose.adsT, pose.zoom),
    );
    if (Math.abs(fov - this.camera.fov) > 1e-4) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
