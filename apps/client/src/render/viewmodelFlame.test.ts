// s18: the wielder's own flame. The stream starts at the first-person nozzle (mapped from the
// viewmodel camera to the world camera) and the nozzle glows while the flamethrower burns.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BODY, FLAME, viewDir } from '@game/shared';
import { Viewmodel, viewmodelToWorld } from './viewmodel';
import { FLAMETHROWER_MUZZLE } from './flamethrowerModel';
import { FlameParticles, defaultNozzle, ownStreamEmitter } from './flames';

const ndc = (p: THREE.Vector3, cam: THREE.PerspectiveCamera) => p.clone().project(cam);

function worldCam(yaw: number, pitch: number, eye: THREE.Vector3): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(80, 16 / 9, 0.05, 1000);
  cam.position.copy(eye);
  cam.rotation.set(pitch, yaw, 0);
  cam.updateMatrixWorld();
  return cam;
}

const SUN = new THREE.Vector3(0, -1, 0);
const pose = (flaming: boolean, time = 1) => ({
  weapon: 'flamethrower' as const,
  adsT: 0,
  speed: 0,
  grounded: true,
  sprinting: false,
  time,
  flaming,
});

describe('own flamethrower stream (s18)', () => {
  it('viewmodelToWorld keeps the pixel and the view depth', () => {
    const vm = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 10);
    vm.updateMatrixWorld();
    const cam = worldCam(0.7, -0.2, new THREE.Vector3(3, 1.6, -2));
    const p = new THREE.Vector3(0.13, -0.12, -0.85);
    const w = viewmodelToWorld(p, vm, cam);
    const a = ndc(p, vm);
    const b = ndc(w, cam);
    expect(b.x).toBeCloseTo(a.x, 5);
    expect(b.y).toBeCloseTo(a.y, 5);
    expect(cam.worldToLocal(w.clone()).z).toBeCloseTo(-0.85, 5);
  });

  it('starts at the first-person nozzle: in front of the eye, right of and below the crosshair', () => {
    const v = new Viewmodel();
    v.setAspect(16 / 9);
    v.update(pose(true), SUN, 1);
    const cam = worldCam(0, 0, new THREE.Vector3(0, BODY.standEyeHeight, 0));
    const nozzle = v.muzzleWorld(cam);
    expect(nozzle).not.toBeNull();
    const local = cam.worldToLocal(nozzle!.clone());
    expect(-local.z).toBeGreaterThan(0.5);
    expect(-local.z).toBeLessThan(1.2);
    expect(local.x).toBeGreaterThan(0);
    expect(local.y).toBeLessThan(0);
    // On the same pixel as the drawn nozzle.
    const g = v.gunGroup('flamethrower');
    g.updateMatrixWorld(true);
    const vmNozzle = new THREE.Vector3(...FLAMETHROWER_MUZZLE).applyMatrix4(g.matrixWorld);
    const a = ndc(vmNozzle, v.camera);
    const b = ndc(nozzle!, cam);
    expect(b.x).toBeCloseTo(a.x, 4);
    expect(b.y).toBeCloseTo(a.y, 4);
    // Eye height, not the feet (the old bug started the stream at the feet: under the floor).
    expect(nozzle!.y).toBeGreaterThan(1.2);
  });

  it('no nozzle for other guns; the glow shows only while flaming', () => {
    const v = new Viewmodel();
    const cam = worldCam(0, 0, new THREE.Vector3(0, 1.6, 0));
    v.update({ ...pose(false), weapon: 'ar' }, SUN, 1 / 60);
    expect(v.muzzleWorld(cam)).toBeNull();
    const glow = () => {
      let on = false;
      v.gunGroup('flamethrower').traverse((o) => {
        if (o instanceof THREE.Sprite && o.visible) on = true;
      });
      return on;
    };
    v.update(pose(false), SUN, 1 / 60);
    expect(glow()).toBe(false);
    v.update(pose(true), SUN, 1 / 60);
    expect(glow()).toBe(true);
    v.update(pose(false), SUN, 1 / 60);
    expect(glow()).toBe(false);
  });

  it('reaches FLAME.rangeM from the eye, or stops at a wall', () => {
    const eye = { x: 0, y: 1.6, z: 0 };
    const dir = viewDir(0, 0);
    const nozzle = defaultNozzle(eye, 0, dir);
    expect(ownStreamEmitter('s', eye, dir, nozzle, FLAME.rangeM).maxDist).toBeCloseTo(
      FLAME.rangeM - 0.55,
      5,
    );
    const wall = ownStreamEmitter('s', eye, dir, nozzle, 3);
    expect(wall.maxDist).toBeCloseTo(3 - 0.55, 5);
    expect(ownStreamEmitter('s', eye, dir, nozzle, 0.3).maxDist).toBe(0);
    const p = new FlameParticles('stream');
    let far = 0;
    for (let i = 0; i < 300; i++) {
      p.step(1 / 60, wall);
      for (let k = 0; k < FLAME.maxParticles; k++)
        if (p.age[k]! < p.spec.life) far = Math.max(far, -p.pos[k * 3 + 2]!);
    }
    expect(far).toBeGreaterThan(2.5);
    expect(far).toBeLessThan(3.35); // one frame of travel past the wall at most
  });
});
