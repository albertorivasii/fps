// The Rocket Launcher (s13), built from Three.js primitives (no asset, no texture): an olive tube
// with a pistol grip, a front grip, a flared muzzle and a dark exhaust ring. Gun space is the same as
// the other guns: meters, muzzle toward -z, the grip at the origin. Colours are vertex colours, so the
// whole launcher is one material and one mesh (first person, remote players, drops, the map pad).
// The iron sights come from viewmodelRig.ts (`sights`), on two mounts built here.
// The tube is two pieces split at ROCKET_STOCK_Z so the aimed view can check that the part over the
// shoulder stays out of sight. No DOM and no loaders here, so the Node rig tests build the same model.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Sight line height (top of the iron sights) and where the eye sits when aimed. */
export const ROCKET_SIGHT_Y = 0.14;
export const ROCKET_EYE_Z = 0.16;
export const ROCKET_REAR_Z = -0.04;
export const ROCKET_FRONT_Z = -0.45;
/** Tops of the two sight mounts: where the rig's rear leaf and front post start. */
export const ROCKET_REAR_BASE_Y = 0.11;
export const ROCKET_FRONT_BASE_Y = 0.115;
/** Everything behind this z is the over-the-shoulder end of the tube, out of view when aimed. */
export const ROCKET_STOCK_Z = 0.09;

const TUBE_Y = 0.055;
const TUBE_R = 0.034;
const MUZZLE_Z = -0.62;
const BACK_Z = 0.3;

const OLIVE = '#4b5530';
const OLIVE_DARK = '#3a4226';
const DARK = '#151617';
const STEEL = '#5a5e66';
const WARN = '#b8922e';

interface Part {
  geo: THREE.BufferGeometry;
  color: string;
}

function place(
  geo: THREE.BufferGeometry,
  color: string,
  pos: readonly [number, number, number],
  rot: readonly [number, number, number] = [0, 0, 0],
): Part {
  geo.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(...pos),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
      new THREE.Vector3(1, 1, 1),
    ),
  );
  return { geo, color };
}
const box = (
  color: string,
  size: readonly [number, number, number],
  pos: readonly [number, number, number],
  rot?: readonly [number, number, number],
): Part => place(new THREE.BoxGeometry(...size), color, pos, rot);
/** A (possibly tapered) open-ended tube along z from z0 to z1 (r0 at z0, r1 at z1). */
const tube = (color: string, r0: number, r1: number, z0: number, z1: number, open = false): Part =>
  place(
    new THREE.CylinderGeometry(r0, r1, Math.abs(z1 - z0), 12, 1, open),
    color,
    [0, TUBE_Y, (z0 + z1) / 2],
    [-Math.PI / 2, 0, 0],
  );

function parts(): Part[] {
  return [
    tube(OLIVE, TUBE_R, TUBE_R, MUZZLE_Z + 0.06, ROCKET_STOCK_Z), // front of the tube
    tube(OLIVE, TUBE_R, TUBE_R, ROCKET_STOCK_Z, BACK_Z - 0.04), // over the shoulder
    tube(OLIVE_DARK, TUBE_R * 1.25, TUBE_R, MUZZLE_Z, MUZZLE_Z + 0.06), // flared muzzle
    tube(DARK, TUBE_R * 1.15, TUBE_R * 1.15, BACK_Z - 0.04, BACK_Z), // exhaust ring
    tube(WARN, TUBE_R * 1.03, TUBE_R * 1.03, -0.35, -0.33, true), // yellow band
    box(
      STEEL,
      [0.012, ROCKET_REAR_BASE_Y - TUBE_Y, 0.018],
      [0, (ROCKET_REAR_BASE_Y + TUBE_Y) / 2, ROCKET_REAR_Z],
    ), // rear mount
    box(
      STEEL,
      [0.01, ROCKET_FRONT_BASE_Y - TUBE_Y, 0.014],
      [0, (ROCKET_FRONT_BASE_Y + TUBE_Y) / 2, ROCKET_FRONT_Z],
    ), // front mount
    box(DARK, [0.03, 0.075, 0.036], [0, -0.012, 0.005], [-0.25, 0, 0]), // pistol grip
    box(DARK, [0.006, 0.004, 0.05], [0, 0.002, -0.035]), // trigger guard
    box(DARK, [0.026, 0.06, 0.03], [0, -0.005, -0.25]), // front grip
  ];
}

function merge(list: Part[]): THREE.BufferGeometry {
  const geos = list.map(({ geo, color }) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    const c = new THREE.Color(color);
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    return g;
  });
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

export function makeRocketMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.7,
    metalness: 0.15,
    flatShading: true,
    side: THREE.DoubleSide, // the open band and the ends of the tube are seen from inside too
  });
  m.name = 'Rocket';
  return m;
}

/** The launcher as one mesh: first person (in a group), held by remote players, a drop, the pad. */
export function buildRocketWorldModel(material: THREE.Material = makeRocketMaterial()): THREE.Mesh {
  const mesh = new THREE.Mesh(merge(parts()), material);
  mesh.name = 'rocket';
  return mesh;
}

/** The first-person model: the same mesh in a group (the viewmodel adds sights and arms to it). */
export function buildRocketModel(material: THREE.Material = makeRocketMaterial()): THREE.Group {
  const root = new THREE.Group();
  root.name = 'rocket-launcher';
  root.add(buildRocketWorldModel(material));
  return root;
}

/**
 * The rocket in flight: a short dark body with a glowing tail (no smoke trail, no texture). Points
 * along -z. One merged geometry; the glow is a separate unlit material so it reads in the dark.
 */
export function buildRocketProjectileGeometry(): {
  body: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
} {
  const body = new THREE.CylinderGeometry(0.03, 0.035, 0.26, 8, 1).rotateX(-Math.PI / 2);
  const nose = new THREE.ConeGeometry(0.03, 0.08, 8, 1)
    .rotateX(-Math.PI / 2)
    .translate(0, 0, -0.17);
  const glow = new THREE.SphereGeometry(0.06, 8, 6).scale(1, 1, 1.8).translate(0, 0, 0.17);
  const merged = mergeGeometries([body.toNonIndexed(), nose.toNonIndexed()], false)!;
  body.dispose();
  nose.dispose();
  merged.deleteAttribute('uv');
  return { body: merged, glow };
}
