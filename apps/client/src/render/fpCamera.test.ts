import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BODY, MANTLE, viewDir } from '@game/shared';
import {
  FirstPersonCamera,
  SLIDE_FOV_KICK_DEG,
  SLIDE_ROLL_DEG,
  hfovToVfov,
  verticalFov,
  zoomLookScale,
} from './fpCamera';

const pose = { x: 1, y: 2, z: 3, yaw: 0, pitch: 0, crouching: false, adsT: 0, zoom: 1 };

describe('FOV helpers', () => {
  it('converts horizontal FOV at 16:9', () => {
    // 90 deg horizontal at 16:9 is about 58.7 deg vertical.
    expect(verticalFov(90)).toBeCloseTo(58.72, 1);
    expect(hfovToVfov(90, 1)).toBeCloseTo(90);
  });

  it('divides the FOV angle by the zoom', () => {
    expect(verticalFov(90, 4)).toBeCloseTo(hfovToVfov(22.5, 16 / 9));
  });

  it('scales look speed with zoom', () => {
    expect(zoomLookScale(90, 1)).toBe(1);
    const s = zoomLookScale(90, 4);
    expect(s).toBeGreaterThan(0.1);
    expect(s).toBeLessThan(0.3);
  });
});

describe('FirstPersonCamera', () => {
  it('looks along the shared viewDir convention', () => {
    const fp = new FirstPersonCamera();
    for (const [yaw, pitch] of [
      [0, 0],
      [1.2, 0.3],
      [-2.5, -0.8],
    ] as const) {
      fp.update({ ...pose, yaw, pitch }, 0);
      fp.camera.updateMatrixWorld();
      const d = fp.camera.getWorldDirection(new THREE.Vector3());
      const e = viewDir(yaw, pitch);
      expect(d.x).toBeCloseTo(e.x);
      expect(d.y).toBeCloseTo(e.y);
      expect(d.z).toBeCloseTo(e.z);
    }
  });

  it('sits at eye height and smooths crouching', () => {
    const fp = new FirstPersonCamera();
    fp.update(pose, 0);
    expect(fp.camera.position.y).toBeCloseTo(2 + BODY.standEyeHeight);
    fp.update({ ...pose, crouching: true }, 1 / 60);
    const mid = fp.camera.position.y - 2;
    expect(mid).toBeLessThan(BODY.standEyeHeight);
    expect(mid).toBeGreaterThan(BODY.crouchEyeHeight);
    for (let i = 0; i < 60; i++) fp.update({ ...pose, crouching: true }, 1 / 60);
    expect(fp.camera.position.y - 2).toBeCloseTo(BODY.crouchEyeHeight, 2);
  });

  it('ducks the eye into the gap while vaulting through a window', () => {
    const fp = new FirstPersonCamera();
    fp.update(pose, 0);
    for (let i = 0; i < 9; i++) fp.update({ ...pose, crouching: true, vaulting: true }, 1 / 60);
    expect(fp.camera.position.y - 2).toBeLessThan(MANTLE.vaultEyeHeight + 0.15);
    fp.update({ ...pose, crouching: true, vaulting: true }, 0);
    expect(fp.camera.position.y - 2).toBeCloseTo(MANTLE.vaultEyeHeight);
  });

  it('zooms while aiming', () => {
    const fp = new FirstPersonCamera();
    fp.update(pose, 0);
    const hip = fp.camera.fov;
    fp.update({ ...pose, adsT: 1, zoom: 4 }, 0);
    expect(fp.camera.fov).toBeCloseTo(verticalFov(90, 4));
    expect(fp.camera.fov).toBeLessThan(hip);
    fp.update({ ...pose, adsT: 0.5, zoom: 4 }, 0);
    expect(fp.camera.fov).toBeGreaterThan(verticalFov(90, 4));
    expect(fp.camera.fov).toBeLessThan(hip);
  });

  it('clamps the FOV setting to 70..110', () => {
    const fp = new FirstPersonCamera();
    fp.setFov(200);
    expect(fp.fovSetting).toBe(110);
    fp.setFov(10);
    expect(fp.fovSetting).toBe(70);
  });

  it('kicks the FOV and rolls the view a little while sliding, then settles back', () => {
    const fp = new FirstPersonCamera();
    fp.update(pose, 0);
    const base = fp.camera.fov;
    fp.update({ ...pose, crouching: true, sliding: true }, 0);
    expect(fp.camera.fov).toBeCloseTo(verticalFov(90 + SLIDE_FOV_KICK_DEG), 5);
    expect(fp.camera.rotation.z).toBeCloseTo((SLIDE_ROLL_DEG * Math.PI) / 180, 5);
    for (let i = 0; i < 60; i++) fp.update({ ...pose, crouching: true }, 1 / 60);
    expect(fp.camera.fov).toBeCloseTo(base, 3);
    expect(Math.abs(fp.camera.rotation.z)).toBeLessThan(1e-3);
  });
});
