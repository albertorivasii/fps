// The sky must sit still: it turns with the camera's look, but never shifts when the camera (or anything
// else) moves. These tests step frames in the order three's WebGLRenderer does and evaluate the sky's
// vertex transform with the uniforms the renderer would upload.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FirstPersonCamera } from './fpCamera';
import { SKY_VERT, createSkyDome, skyClipPosition } from './environment';

/**
 * One frame for `sky`, as `WebGLRenderer.render` does it (three r187, WebGLRenderer.js): world matrices
 * first, then `onBeforeRender`, then the model-view matrix from the (already computed) world matrix.
 * Returns the clip position of the dome vertex `vertex`.
 */
function drawSky(
  scene: THREE.Scene,
  camera: THREE.Camera,
  sky: THREE.Mesh,
  vertex: THREE.Vector3,
): THREE.Vector4 {
  scene.updateMatrixWorld();
  if (camera.parent === null) camera.updateMatrixWorld();
  sky.onBeforeRender(
    null as unknown as THREE.WebGLRenderer,
    scene,
    camera,
    sky.geometry,
    sky.material as THREE.Material,
    null as unknown as THREE.Group,
  );
  sky.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, sky.matrixWorld);
  return skyClipPosition(
    vertex,
    camera.projectionMatrix,
    camera.matrixWorldInverse,
    new THREE.Vector4(),
  );
}

const ndc = (c: THREE.Vector4): [number, number] => [c.x / c.w, c.y / c.w];

function setup() {
  const scene = new THREE.Scene();
  const sky = createSkyDome(new THREE.MeshBasicMaterial());
  scene.add(sky);
  const fp = new FirstPersonCamera(16 / 9);
  const pose = { x: 0, y: 0, z: 0, yaw: 0.3, pitch: 0.1, crouching: false, adsT: 0, zoom: 1 };
  return { scene, sky, fp, pose };
}

/** Where a world direction (a point infinitely far away) lands on screen. */
function ndcOfDirection(camera: THREE.PerspectiveCamera, dir: THREE.Vector3): [number, number] {
  const v = dir.clone().transformDirection(camera.matrixWorldInverse);
  const c = new THREE.Vector4(v.x, v.y, v.z, 0).applyMatrix4(camera.projectionMatrix);
  return [c.x / c.w, c.y / c.w];
}

// Directions in front of the test camera (yaw 0.3 looks roughly along -Z).
const DIRS = [
  new THREE.Vector3(-0.3, 0.1, -1).normalize(),
  new THREE.Vector3(0.2, 0.5, -1).normalize(),
  new THREE.Vector3(-0.6, -0.2, -1).normalize(),
];

describe('sky dome', () => {
  it('does not take the mesh transform or the view translation in its vertex shader', () => {
    expect(SKY_VERT).not.toMatch(/modelViewMatrix|modelMatrix/);
    expect(SKY_VERT).toMatch(/mat3\(\s*viewMatrix\s*\)/);
    expect(SKY_VERT).toMatch(/\.xyww/); // drawn at the far plane, behind everything
  });

  it('shows no parallax while the camera moves, frame after frame', () => {
    const { scene, sky, fp, pose } = setup();
    for (const dir of DIRS) {
      fp.update({ ...pose, x: 0, y: 0, z: 0 }, 0);
      const first = ndc(drawSky(scene, fp.camera, sky, dir));
      // A sprint, a jump, and a respawn across the map: a different position every frame.
      const path = [
        [0.12, 0, -0.05],
        [0.24, 0.3, -0.1],
        [0.36, 0.5, -0.15],
        [41, 3.2, -57],
        [41.1, 3.2, -57.1],
        [-300, -40, 800],
      ] as const;
      for (const [x, y, z] of path) {
        fp.update({ ...pose, x, y, z }, 0);
        const now = ndc(drawSky(scene, fp.camera, sky, dir));
        expect(now[0]).toBeCloseTo(first[0], 9);
        expect(now[1]).toBeCloseTo(first[1], 9);
      }
    }
  });

  it('draws each sky direction exactly where a point infinitely far away would be', () => {
    const { scene, sky, fp, pose } = setup();
    let i = 0;
    for (const dir of DIRS) {
      i++;
      fp.update({ ...pose, x: 7 * i, y: 1.5 * i, z: -11 * i, yaw: 0.3 - 0.1 * i }, 0);
      const c = drawSky(scene, fp.camera, sky, dir);
      const want = ndcOfDirection(fp.camera, dir);
      expect(ndc(c)[0]).toBeCloseTo(want[0], 9);
      expect(ndc(c)[1]).toBeCloseTo(want[1], 9);
      expect(c.z).toBe(c.w); // far plane
      expect(c.w).toBeGreaterThan(0);
    }
  });

  it('still turns with the camera look, and ADS is a pure zoom about the screen centre', () => {
    const { scene, sky, fp, pose } = setup();
    const dir = DIRS[0]!;
    fp.update({ ...pose, x: 5, z: 5 }, 0);
    const a = ndc(drawSky(scene, fp.camera, sky, dir));
    fp.update({ ...pose, x: 5, z: 5, yaw: pose.yaw + 0.2 }, 0);
    const turned = ndc(drawSky(scene, fp.camera, sky, dir));
    expect(Math.abs(turned[0] - a[0])).toBeGreaterThan(0.05);

    fp.update({ ...pose, x: 9, z: -3, adsT: 1, zoom: 2 }, 0);
    const zoomed = ndc(drawSky(scene, fp.camera, sky, dir));
    expect(zoomed[0] / a[0]).toBeCloseTo(zoomed[1] / a[1], 9);
    expect(zoomed[0] / a[0]).toBeGreaterThan(1);
  });

  it('holds still for a camera parented to a moving rig', () => {
    const { scene, sky } = setup();
    const rig = new THREE.Group();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 1000);
    rig.add(camera);
    scene.add(rig);
    camera.position.set(0, 1.6, 0);
    const dir = DIRS[1]!;
    const first = ndc(drawSky(scene, camera, sky, dir));
    rig.position.set(30, 2, -12);
    const moved = ndc(drawSky(scene, camera, sky, dir));
    expect(moved[0]).toBeCloseTo(first[0], 9);
    expect(moved[1]).toBeCloseTo(first[1], 9);
  });

  it('is set up to draw first, unculled, and is never repositioned', () => {
    const { scene, sky, fp, pose } = setup();
    expect(sky.name).toBe('sky');
    expect(sky.frustumCulled).toBe(false);
    expect(sky.renderOrder).toBeLessThan(0);
    fp.update({ ...pose, x: 12, y: 3, z: -8 }, 0);
    drawSky(scene, fp.camera, sky, DIRS[0]!);
    drawSky(scene, fp.camera, sky, DIRS[0]!);
    expect(sky.position.toArray()).toEqual([0, 0, 0]);
  });
});
