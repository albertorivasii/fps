// Draw-call reduction for the character and gun models (D133). Every material in those GLBs is a flat
// colour (no textures), so a model's parts can share one material: each part's colour, roughness and
// metalness go into a few texels of a palette texture, its vertices get a UV pointing at its texel, and
// the parts merge into one mesh. The soldier goes from 9 draws to 1 and a gun from 3-5 to 1 (doubled by
// the shadow pass), with the same look.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** One palette per merged model: texel i is part material i. */
export interface Palette {
  /** Material names in texel order. */
  names: string[];
  /** Colours in texel order (linear), before any tint. */
  colors: THREE.Color[];
  map: THREE.DataTexture;
  orm: THREE.DataTexture;
}

function texture(data: Uint8Array, width: number, srgb: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

function writeColor(data: Uint8Array, i: number, c: THREE.Color): void {
  const s = c.clone().convertLinearToSRGB();
  data[i * 4] = Math.round(THREE.MathUtils.clamp(s.r, 0, 1) * 255);
  data[i * 4 + 1] = Math.round(THREE.MathUtils.clamp(s.g, 0, 1) * 255);
  data[i * 4 + 2] = Math.round(THREE.MathUtils.clamp(s.b, 0, 1) * 255);
  data[i * 4 + 3] = 255;
}

function makePalette(mats: THREE.MeshStandardMaterial[]): Palette {
  const n = mats.length;
  const col = new Uint8Array(n * 4);
  const orm = new Uint8Array(n * 4);
  mats.forEach((m, i) => {
    writeColor(col, i, m.color);
    orm[i * 4] = 255; // AO
    orm[i * 4 + 1] = Math.round(THREE.MathUtils.clamp(m.roughness, 0, 1) * 255);
    orm[i * 4 + 2] = Math.round(THREE.MathUtils.clamp(m.metalness, 0, 1) * 255);
    orm[i * 4 + 3] = 255;
  });
  return {
    names: mats.map((m) => m.name),
    colors: mats.map((m) => m.color.clone()),
    map: texture(col, n, true),
    orm: texture(orm, n, false),
  };
}

/** A copy of the palette's colour texture with the named entry blended toward `color` by `t`. */
export function tintedPalette(
  p: Palette,
  name: string,
  color: THREE.ColorRepresentation,
  t: number,
) {
  const data = new Uint8Array(p.map.image.data as Uint8Array);
  p.names.forEach((n, i) => {
    if (n === name) writeColor(data, i, p.colors[i]!.clone().lerp(new THREE.Color(color), t));
  });
  return texture(data, p.names.length, true);
}

/** The shared material for a merged model. */
function paletteMaterial(p: Palette, skinned: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    name: 'palette',
    map: p.map,
    roughnessMap: p.orm,
    metalnessMap: p.orm,
    roughness: 1,
    metalness: 1,
  });
  palettes.set(p.map, p);
  m.userData.skinned = skinned;
  return m;
}

// Keyed by the colour texture, which material clones share (`Material.clone` deep-copies userData
// through JSON, which would turn a palette into plain objects).
const palettes = new WeakMap<THREE.Texture, Palette>();

/** The palette behind a merged model's material (or a clone of it), if it has one. */
export function paletteOf(m: THREE.Material): Palette | undefined {
  const map = (m as THREE.MeshStandardMaterial).map;
  return map ? palettes.get(map) : undefined;
}

/** Float copy of any (possibly quantized, normalized or interleaved) attribute. */
function floatAttr(
  a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): THREE.BufferAttribute {
  const s = a.itemSize;
  const out = new Float32Array(a.count * s);
  for (let i = 0; i < a.count; i++)
    for (let k = 0; k < s; k++) out[i * s + k] = a.getComponent(i, k);
  return new THREE.BufferAttribute(out, s);
}

/** Geometry of one part with float attributes, palette UVs, and (optionally) a transform baked in. */
function partGeometry(
  mesh: THREE.Mesh,
  texel: number,
  texels: number,
  transform: THREE.Matrix4 | null,
): THREE.BufferGeometry {
  const src = mesh.geometry;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', floatAttr(src.getAttribute('position')));
  if (src.getAttribute('normal')) g.setAttribute('normal', floatAttr(src.getAttribute('normal')));
  else g.computeVertexNormals();
  const skin = src.getAttribute('skinIndex');
  if (skin) {
    const idx = new Uint16Array(skin.count * 4);
    for (let i = 0; i < skin.count; i++)
      for (let k = 0; k < 4; k++) idx[i * 4 + k] = skin.getComponent(i, k);
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', floatAttr(src.getAttribute('skinWeight')));
  }
  const count = g.getAttribute('position').count;
  const uv = new Float32Array(count * 2);
  const u = (texel + 0.5) / texels;
  for (let i = 0; i < count; i++) {
    uv[i * 2] = u;
    uv[i * 2 + 1] = 0.5;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (src.index) g.setIndex(Array.from(src.index.array));
  if (transform) g.applyMatrix4(transform);
  return g;
}

function standardParts(root: THREE.Object3D): THREE.Mesh[] {
  const parts: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) parts.push(o);
  });
  return parts;
}

function uniqueMaterials(parts: THREE.Mesh[]): THREE.MeshStandardMaterial[] {
  return [...new Set(parts.map((p) => p.material as THREE.MeshStandardMaterial))];
}

/**
 * Merges a static model (a gun) into one mesh under `root`, in place. Every part must use a texture-free
 * standard material; otherwise the model is left as it is. Returns the number of parts merged.
 */
export function mergeStatic(root: THREE.Object3D): number {
  const parts = standardParts(root);
  if (parts.length < 2 || parts.some((p) => p instanceof THREE.SkinnedMesh)) return 0;
  const mats = uniqueMaterials(parts);
  if (mats.some((m) => m.map || m.normalMap || m.roughnessMap || m.transparent)) return 0;
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const geoms = parts.map((p) =>
    partGeometry(
      p,
      mats.indexOf(p.material as THREE.MeshStandardMaterial),
      mats.length,
      toRoot.clone().multiply(p.matrixWorld),
    ),
  );
  const merged = mergeGeometries(geoms, false);
  if (!merged) return 0;
  const mesh = new THREE.Mesh(merged, paletteMaterial(makePalette(mats), false));
  mesh.name = `${root.name || 'model'}:merged`;
  mesh.castShadow = parts.some((p) => p.castShadow);
  mesh.receiveShadow = parts.some((p) => p.receiveShadow);
  // The parts' geometry and materials may be shared with clones of the same cached model elsewhere
  // (loadModel caches), so they are only detached here, not disposed.
  for (const p of parts) p.removeFromParent();
  root.add(mesh);
  return parts.length;
}

/**
 * Merges a skinned model's parts into one SkinnedMesh, in place, when they share one skeleton (same bones,
 * same inverse bind matrices) and one bind transform. Otherwise leaves it alone. Returns parts merged.
 */
export function mergeSkinned(root: THREE.Object3D): number {
  const parts = standardParts(root);
  if (parts.length < 2 || !parts.every((p) => p instanceof THREE.SkinnedMesh)) return 0;
  const skinned = parts as THREE.SkinnedMesh[];
  const mats = uniqueMaterials(parts);
  if (mats.some((m) => m.map || m.normalMap || m.roughnessMap || m.transparent)) return 0;
  root.updateMatrixWorld(true);
  const first = skinned[0]!;
  const same = (a: THREE.Matrix4, b: THREE.Matrix4) =>
    a.elements.every((v, i) => Math.abs(v - b.elements[i]!) < 1e-5);
  const compatible = skinned.every(
    (p) =>
      p.skeleton.bones.length === first.skeleton.bones.length &&
      p.skeleton.bones.every((b, i) => b === first.skeleton.bones[i]) &&
      same(p.bindMatrix, first.bindMatrix) &&
      same(p.matrixWorld, first.matrixWorld),
  );
  if (!compatible) return 0;
  const geoms = skinned.map((p) => {
    const g = partGeometry(
      p,
      mats.indexOf(p.material as THREE.MeshStandardMaterial),
      mats.length,
      null,
    );
    // Exported skins can carry slightly different inverse bind matrices for the same bones. Re-express
    // each vertex in the first skin's bind space through its dominant joint, so it lands where it did.
    if (p !== first) rebind(g, p.skeleton.boneInverses, first.skeleton.boneInverses);
    return g;
  });
  const merged = mergeGeometries(geoms, false);
  if (!merged) return 0;
  const mesh = new THREE.SkinnedMesh(merged, paletteMaterial(makePalette(mats), true));
  mesh.name = `${root.name || 'model'}:merged`;
  mesh.castShadow = parts.some((p) => p.castShadow);
  mesh.receiveShadow = parts.some((p) => p.receiveShadow);
  const parent = first.parent!;
  // Same place in the hierarchy and the same transform as the parts it replaces.
  mesh.matrix.copy(parent.matrixWorld.clone().invert().multiply(first.matrixWorld));
  mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
  parent.add(mesh);
  mesh.bind(first.skeleton, first.bindMatrix);
  for (const p of skinned) p.removeFromParent(); // not disposed: see mergeStatic
  return parts.length;
}

/** Moves vertices from one set of inverse bind matrices to another, per dominant joint. */
function rebind(g: THREE.BufferGeometry, from: THREE.Matrix4[], to: THREE.Matrix4[]): void {
  const fix = from.map((m, j) => to[j]!.clone().invert().multiply(m));
  const normalFix = fix.map((m) => new THREE.Matrix3().getNormalMatrix(m));
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const idx = g.getAttribute('skinIndex');
  const wt = g.getAttribute('skinWeight');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    let k = 0;
    for (let c = 1; c < 4; c++) if (wt.getComponent(i, c) > wt.getComponent(i, k)) k = c;
    const j = idx.getComponent(i, k);
    v.fromBufferAttribute(pos, i).applyMatrix4(fix[j]!);
    pos.setXYZ(i, v.x, v.y, v.z);
    if (nrm) {
      v.fromBufferAttribute(nrm, i).applyMatrix3(normalFix[j]!).normalize();
      nrm.setXYZ(i, v.x, v.y, v.z);
    }
  }
}
