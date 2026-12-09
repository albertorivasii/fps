// The Revolver (s17), built from Three.js primitives (no asset, no texture): a blued steel frame, a
// six-shot cylinder, a long barrel with a top rib and a front blade, a hammer, a trigger guard and a
// wooden grip. Gun space is the same as the other guns: meters, muzzle toward -z, the grip at the
// origin. Colours are vertex colours, so the whole gun is one material and one mesh (first person and
// held by remote players; it is never dropped). About 300 triangles: cheap on integrated GPUs.
// The Revolver can't aim down sights (`noAds`), so it has no iron-sight rig; the blade is cosmetic.
// No DOM and no loaders here, so the Node rig tests build the same model.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Top of the front blade (the rig's nominal sight line) and the muzzle. */
export const REVOLVER_SIGHT_Y = 0.072;
export const REVOLVER_FRONT_Z = -0.2;
export const REVOLVER_REAR_Z = 0.005;

const BORE_Y = 0.048;
const MUZZLE_Z = -0.215;
const CYL_Y = 0.04;
const CYL_R = 0.021;
const CYL_Z0 = -0.068;
const CYL_Z1 = -0.022;

const BLUED = '#2a2d33';
const STEEL = '#4a4e57';
const DARK = '#141516';
const WOOD = '#6b4426';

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
/** A cylinder along z from z0 to z1 at height y. */
const rod = (color: string, r: number, y: number, z0: number, z1: number, seg = 10): Part =>
  place(
    new THREE.CylinderGeometry(r, r, Math.abs(z1 - z0), seg, 1),
    color,
    [0, y, (z0 + z1) / 2],
    [-Math.PI / 2, 0, 0],
  );

function parts(): Part[] {
  return [
    box(WOOD, [0.03, 0.085, 0.034], [0, -0.022, 0.016], [-0.32, 0, 0]), // grip
    box(BLUED, [0.026, 0.012, 0.04], [0, 0.022, 0.004]), // grip frame top / back strap
    box(BLUED, [0.026, 0.034, 0.03], [0, 0.03, -0.012]), // frame behind the cylinder
    box(BLUED, [0.024, 0.01, CYL_Z1 - CYL_Z0 + 0.012], [0, 0.066, (CYL_Z0 + CYL_Z1) / 2]), // top strap
    box(BLUED, [0.024, 0.014, 0.016], [0, 0.012, CYL_Z0 - 0.002]), // frame under the barrel
    rod(STEEL, CYL_R, CYL_Y, CYL_Z0, CYL_Z1, 12), // cylinder
    rod(DARK, CYL_R * 0.55, CYL_Y, CYL_Z0 - 0.002, CYL_Z0 + 0.001, 6), // cylinder face (dark ring)
    rod(BLUED, 0.0085, BORE_Y, MUZZLE_Z, CYL_Z0), // barrel
    box(BLUED, [0.01, 0.008, CYL_Z0 - MUZZLE_Z], [0, BORE_Y + 0.009, (MUZZLE_Z + CYL_Z0) / 2]), // rib
    rod(STEEL, 0.004, BORE_Y - 0.014, MUZZLE_Z + 0.04, CYL_Z0, 6), // ejector rod
    rod(DARK, 0.0045, BORE_Y, MUZZLE_Z - 0.001, MUZZLE_Z + 0.004, 8), // muzzle (dark bore)
    box(
      DARK,
      [0.004, REVOLVER_SIGHT_Y - BORE_Y - 0.012, 0.012],
      [0, (REVOLVER_SIGHT_Y + BORE_Y + 0.012) / 2, REVOLVER_FRONT_Z],
    ), // front blade
    box(DARK, [0.008, 0.02, 0.012], [0, 0.068, 0.016], [0.5, 0, 0]), // hammer
    box(DARK, [0.005, 0.004, 0.04], [0, -0.008, -0.022]), // trigger guard bottom
    box(DARK, [0.005, 0.022, 0.004], [0, 0.002, -0.042]), // trigger guard front
    box(STEEL, [0.004, 0.016, 0.005], [0, 0.004, -0.024], [0.3, 0, 0]), // trigger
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

export function makeRevolverMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.45,
    metalness: 0.35,
    flatShading: true,
  });
  m.name = 'Revolver';
  return m;
}

/** The revolver as one mesh: first person (in a group) and held by remote players. */
export function buildRevolverWorldModel(
  material: THREE.Material = makeRevolverMaterial(),
): THREE.Mesh {
  const mesh = new THREE.Mesh(merge(parts()), material);
  mesh.name = 'revolver';
  return mesh;
}

/** The first-person model: the same mesh in a group (the viewmodel adds the arms to it). */
export function buildRevolverModel(material: THREE.Material = makeRevolverMaterial()): THREE.Group {
  const root = new THREE.Group();
  root.name = 'revolver';
  root.add(buildRevolverWorldModel(material));
  return root;
}
