// The Super Shotgun, built from Three.js primitives (no asset): a side-by-side double barrel with a
// wooden stock and forend. Gun space is the same as the GLB guns (track I): meters, muzzle toward -z,
// the grip at the origin. Colours are baked into vertex colours, so the whole gun is one material:
// the first-person model is two meshes (body + the barrels, which hinge open for the reload) and the
// world model (remote players, drops, the map pickup) is a single mesh.
// No DOM and no loaders here, so the Node rig tests build the same model the game draws.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Top of the front bead: the sight line (viewmodelRig.ts `sightY`). */
export const SHOTGUN_SIGHT_Y = 0.078;
/** Gun-space z of the bead and of the muzzle. */
export const SHOTGUN_BEAD_Z = -0.59;
export const SHOTGUN_MUZZLE_Z = -0.6;
/** Everything behind this z is grip and stock. */
export const SHOTGUN_STOCK_Z = 0.018;
/** The barrels turn about this gun-space point (an x axis through it) when the action breaks open. */
export const SHOTGUN_HINGE: readonly [number, number, number] = [0, 0.032, -0.09];
/** How far the barrels drop when fully open, radians. */
export const SHOTGUN_OPEN_RAD = 0.62;
/** Name of the hinged barrel group inside `buildShotgunModel()`. */
export const SHOTGUN_BARRELS_NAME = 'shotgun-barrels';

const STEEL = '#3b3e44';
const BARREL = '#26282c';
const WOOD = '#6b4423';
const WOOD_DARK = '#553519';
const DARK = '#141416';
const BRASS = '#c9a34a';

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
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
    new THREE.Vector3(1, 1, 1),
  );
  geo.applyMatrix4(m);
  return { geo, color };
}
const box = (
  color: string,
  size: readonly [number, number, number],
  pos: readonly [number, number, number],
  rot?: readonly [number, number, number],
): Part => place(new THREE.BoxGeometry(...size), color, pos, rot);
/** A cylinder along z from z0 to z1. */
const tube = (color: string, r: number, x: number, y: number, z0: number, z1: number): Part =>
  place(
    new THREE.CylinderGeometry(r, r, Math.abs(z1 - z0), 10, 1),
    color,
    [x, y, (z0 + z1) / 2],
    [Math.PI / 2, 0, 0],
  );
/** A disc at z, facing -z (`front`) or +z. */
const disc = (color: string, r: number, x: number, y: number, z: number, front: boolean): Part =>
  place(new THREE.CircleGeometry(r, 10), color, [x, y, z], [0, front ? Math.PI : 0, 0]);

/** Receiver, grip, stock and trigger group: the half that stays put. */
function bodyParts(): Part[] {
  const stockTilt = 0.09;
  return [
    box(STEEL, [0.044, 0.044, 0.105], [0, 0.05, -0.0375]), // receiver: y 0.028..0.072, z -0.09..0.015
    box(DARK, [0.008, 0.003, 0.03], [0, 0.0705, 0.0]), // top lever
    place(new THREE.CylinderGeometry(0.006, 0.006, 0.048, 8, 1), DARK, SHOTGUN_HINGE, [
      0,
      0,
      Math.PI / 2,
    ]), // hinge pin
    box(WOOD, [0.034, 0.07, 0.04], [0, -0.02, 0.005], [-0.3, 0, 0]), // pistol grip
    box(WOOD, [0.036, 0.07, 0.28], [0, -0.012, 0.16], [stockTilt, 0, 0]), // stock
    box(DARK, [0.038, 0.074, 0.012], [0, -0.0246, 0.3034], [stockTilt, 0, 0]), // butt plate
    box(DARK, [0.006, 0.004, 0.052], [0, 0.004, -0.046]), // trigger guard, bottom
    box(DARK, [0.006, 0.026, 0.004], [0, 0.016, -0.072]), // trigger guard, front
    box(DARK, [0.004, 0.014, 0.004], [0, 0.02, -0.035], [0.25, 0, 0]), // trigger
  ];
}

/** Barrels, rib, bead and forend: the half that hinges down. */
function barrelParts(): Part[] {
  const x = 0.0135;
  const y = 0.058;
  const z0 = SHOTGUN_HINGE[2];
  return [
    tube(BARREL, 0.0125, -x, y, z0, SHOTGUN_MUZZLE_Z),
    tube(BARREL, 0.0125, x, y, z0, SHOTGUN_MUZZLE_Z),
    box(BARREL, [0.007, 0.004, 0.5], [0, 0.07, -0.34]), // rib, top at 0.072
    box(BRASS, [0.004, 0.006, 0.004], [0, SHOTGUN_SIGHT_Y - 0.003, SHOTGUN_BEAD_Z]), // bead
    box(WOOD_DARK, [0.042, 0.026, 0.22], [0, 0.037, -0.23]), // forend
    disc(DARK, 0.0095, -x, y, SHOTGUN_MUZZLE_Z - 0.0005, true), // bores
    disc(DARK, 0.0095, x, y, SHOTGUN_MUZZLE_Z - 0.0005, true),
    disc(BRASS, 0.011, -x, y, z0 + 0.0005, false), // shell bases, seen when the action is open
    disc(BRASS, 0.011, x, y, z0 + 0.0005, false),
  ];
}

/** Merges parts into one geometry with a per-vertex colour; `offset` moves it first. */
function merge(
  parts: Part[],
  offset: readonly [number, number, number] = [0, 0, 0],
): THREE.BufferGeometry {
  const geos = parts.map(({ geo, color }) => {
    const c = new THREE.Color(color);
    const n = geo.getAttribute('position').count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.translate(offset[0], offset[1], offset[2]);
    return geo;
  });
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

export function makeShotgunMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.3,
    flatShading: true,
  });
  m.name = 'Shotgun';
  return m;
}

/**
 * The first-person model: a body mesh plus the barrel group (named SHOTGUN_BARRELS_NAME), whose origin
 * is the hinge. Set the group's `rotation.x` to `-SHOTGUN_OPEN_RAD * open` to break the action open.
 */
export function buildShotgunModel(material: THREE.Material = makeShotgunMaterial()): THREE.Group {
  const root = new THREE.Group();
  root.name = 'shotgun';
  const body = new THREE.Mesh(merge(bodyParts()), material);
  body.name = 'shotgun-body';
  const barrels = new THREE.Group();
  barrels.name = SHOTGUN_BARRELS_NAME;
  barrels.position.set(...SHOTGUN_HINGE);
  const h = SHOTGUN_HINGE;
  const tubes = new THREE.Mesh(merge(barrelParts(), [-h[0], -h[1], -h[2]]), material);
  tubes.name = 'shotgun-tubes';
  barrels.add(tubes);
  root.add(body, barrels);
  return root;
}

/** The closed gun as a single mesh (one draw): held by remote players, lying as a drop, on the pad. */
export function buildShotgunWorldModel(
  material: THREE.Material = makeShotgunMaterial(),
): THREE.Mesh {
  const mesh = new THREE.Mesh(merge([...bodyParts(), ...barrelParts()]), material);
  mesh.name = 'shotgun';
  return mesh;
}
