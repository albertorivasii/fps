// The Flamethrower (s15), built from Three.js primitives (no asset, no texture): a red fuel tank
// slung under a steel wand, a pistol grip, a front grip, a flared nozzle with a dark tip and a small
// pilot light. Gun space is the same as the other guns: meters, muzzle toward -z, the grip at the
// origin. Colours are vertex colours, so the whole gun is one material and one mesh (first person,
// remote players, drops, the map pad). No DOM and no loaders here, so Node tests can build it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Where the flame leaves the nozzle, in gun space. */
export const FLAMETHROWER_MUZZLE: readonly [number, number, number] = [0, 0.05, -0.6];
/** Sight line height and eye position when aimed (it has no sights: aiming barely zooms). */
export const FLAMETHROWER_SIGHT_Y = 0.1;
export const FLAMETHROWER_EYE_Z = 0.2;
/** The sight blade on the nozzle, and where the gun counts as "stock" (the tank back cap). */
export const FLAMETHROWER_FRONT_Z = -0.56;
export const FLAMETHROWER_STOCK_Z = 0.13;

const WAND_Y = 0.05;
const WAND_R = 0.018;

const RED = '#8e2a1e';
const RED_DARK = '#6a1f17';
const STEEL = '#6b6f76';
const DARK = '#17181a';
const BRASS = '#a0802f';
const PILOT = '#5aa8ff';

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
/** A tapered tube along z from z0 (r0) to z1 (r1), centred at height y. */
const tubeZ = (
  color: string,
  r0: number,
  r1: number,
  z0: number,
  z1: number,
  y: number,
  segs = 10,
): Part =>
  place(
    new THREE.CylinderGeometry(r0, r1, Math.abs(z1 - z0), segs, 1),
    color,
    [0, y, (z0 + z1) / 2],
    [-Math.PI / 2, 0, 0],
  );

function parts(): Part[] {
  return [
    tubeZ(STEEL, WAND_R, WAND_R, -0.5, 0.02, WAND_Y), // the wand
    tubeZ(STEEL, WAND_R * 2.1, WAND_R * 1.2, -0.6, -0.5, WAND_Y), // flared nozzle
    tubeZ(DARK, WAND_R * 1.7, WAND_R * 2.1, -0.615, -0.6, WAND_Y), // sooty tip
    tubeZ(RED, 0.062, 0.062, -0.3, 0.12, -0.06, 12), // fuel tank under the wand
    tubeZ(RED_DARK, 0.05, 0.062, -0.34, -0.3, -0.06, 12), // tank front cap
    tubeZ(RED_DARK, 0.062, 0.05, 0.12, 0.16, -0.06, 12), // tank back cap
    box(BRASS, [0.02, 0.05, 0.02], [0, 0.005, -0.14]), // valve between tank and wand
    box(BRASS, [0.04, 0.012, 0.012], [0, 0.03, -0.14]), // valve knob
    box(DARK, [0.03, 0.075, 0.036], [0, -0.012, 0.005], [-0.25, 0, 0]), // pistol grip
    box(DARK, [0.006, 0.004, 0.05], [0, 0.002, -0.035]), // trigger guard
    box(DARK, [0.026, 0.06, 0.03], [0, 0.005, -0.28]), // front grip
    box(STEEL, [0.005, 0.03, 0.006], [0, FLAMETHROWER_SIGHT_Y - 0.015, FLAMETHROWER_FRONT_Z]), // sight blade on the nozzle
    box(PILOT, [0.008, 0.008, 0.012], [0, WAND_Y - 0.028, -0.59]), // pilot light under the nozzle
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

export function makeFlamethrowerMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.3,
    flatShading: true,
  });
  m.name = 'Flamethrower';
  return m;
}

/** The flamethrower as one mesh: held by remote players, a drop, the map pad. */
export function buildFlamethrowerWorldModel(
  material: THREE.Material = makeFlamethrowerMaterial(),
): THREE.Mesh {
  const mesh = new THREE.Mesh(merge(parts()), material);
  mesh.name = 'flamethrower';
  return mesh;
}

/** The first-person model: the same mesh in a group (the viewmodel adds arms to it). */
export function buildFlamethrowerModel(
  material: THREE.Material = makeFlamethrowerMaterial(),
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'flamethrower';
  root.add(buildFlamethrowerWorldModel(material));
  return root;
}
