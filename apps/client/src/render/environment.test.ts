import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { fitSunShadow } from './environment';

describe('fitSunShadow', () => {
  const box = new THREE.Box3(new THREE.Vector3(-28, -1.5, -35), new THREE.Vector3(28, 12, 35));

  for (const dir of [
    [-0.4, -1, -0.3],
    [0, -1, 0],
    [0.7, -0.3, 0.1],
  ] as const) {
    it(`contains every AABB corner for sun dir ${dir.join(',')}`, () => {
      const d = new THREE.Vector3(...dir);
      const fit = fitSunShadow(box, d, 0);
      const cam = new THREE.OrthographicCamera(
        fit.left,
        fit.right,
        fit.top,
        fit.bottom,
        fit.near,
        fit.far,
      );
      cam.position.copy(fit.position);
      if (Math.abs(d.clone().normalize().y) > 0.99) cam.up.set(0, 0, 1); // same up as fitSunShadow
      cam.lookAt(fit.target);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      // Light shines along `dir`.
      const look = cam.getWorldDirection(new THREE.Vector3());
      expect(look.dot(d.clone().normalize())).toBeCloseTo(1);
      const p = new THREE.Vector3();
      for (let i = 0; i < 8; i++) {
        p.set(
          i & 1 ? box.max.x : box.min.x,
          i & 2 ? box.max.y : box.min.y,
          i & 4 ? box.max.z : box.min.z,
        );
        p.project(cam);
        for (const v of [p.x, p.y, p.z]) {
          expect(v).toBeGreaterThanOrEqual(-1 - 1e-6);
          expect(v).toBeLessThanOrEqual(1 + 1e-6);
        }
      }
    });
  }

  it('is tighter than a bounding sphere', () => {
    const fit = fitSunShadow(box, new THREE.Vector3(0, -1, 0), 0);
    const area = (fit.right - fit.left) * (fit.top - fit.bottom);
    const r = box.getSize(new THREE.Vector3()).length() / 2;
    expect(area).toBeLessThan((2 * r) ** 2 * 0.6);
    expect(area).toBeCloseTo(56 * 70, 0);
  });
});
