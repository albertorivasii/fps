// D133: the soldier and gun models merge into one mesh each, with the same shape and colours.
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { WEAPON_IDS } from '@game/shared';
import { mergeSkinned, mergeStatic, paletteOf, tintedPalette } from './modelMerge';
import { Soldier, avatarSphere } from './players';

let load: (path: string) => Promise<THREE.Object3D>;
let clips: THREE.AnimationClip[] = [];

beforeAll(async () => {
  const fs = 'node:fs';
  const { readFileSync } = (await import(/* @vite-ignore */ fs)) as {
    readFileSync(path: URL): Uint8Array;
  };
  load = async (path: string) => {
    const buf = readFileSync(new URL(`../../public/assets/models/${path}`, import.meta.url));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(ab, '');
    if (path.startsWith('characters')) clips = gltf.animations;
    return gltf.scene;
  };
});

function meshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) out.push(o);
  });
  return out;
}

function vertexCount(root: THREE.Object3D): number {
  return meshes(root).reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
}

function bounds(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  for (const m of meshes(root)) {
    m.geometry.computeBoundingBox();
    box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld));
  }
  return box;
}

describe('model merge', () => {
  // The Super Shotgun, Rocket Launcher, Flamethrower and Revolver have no GLB: their procedural models are
  // built as one mesh (shotgunModel.ts, rocketModel.ts, flamethrowerModel.ts, revolverModel.ts).
  const GLB_GUNS = WEAPON_IDS.filter(
    (id) => id !== 'shotgun' && id !== 'rocket' && id !== 'flamethrower' && id !== 'revolver',
  );
  it.each(GLB_GUNS)('merges the %s into one mesh with the same shape', async (id) => {
    const gun = await load(`weapons/${id}.glb`);
    const before = { verts: vertexCount(gun), box: bounds(gun), parts: meshes(gun).length };
    expect(before.parts).toBeGreaterThan(1);
    expect(mergeStatic(gun)).toBe(before.parts);
    expect(meshes(gun)).toHaveLength(1);
    expect(vertexCount(gun)).toBe(before.verts);
    const after = bounds(gun);
    expect(after.min.distanceTo(before.box.min)).toBeLessThan(1e-4);
    expect(after.max.distanceTo(before.box.max)).toBeLessThan(1e-4);
    // Merging again is a no-op.
    expect(mergeStatic(gun)).toBe(0);
  });

  it('merges the soldier into one skinned mesh on the same skeleton, colours kept', async () => {
    const soldier = await load('characters/soldier.glb');
    const parts = meshes(soldier) as THREE.SkinnedMesh[];
    const verts = vertexCount(soldier);
    const swat = parts
      .map((p) => p.material as THREE.MeshStandardMaterial)
      .find((m) => m.name === 'Swat')!.color;
    const skeleton = parts[0]!.skeleton;
    // Pose the skeleton mid-run and record where every vertex lands, part by part.
    const mixer = new THREE.AnimationMixer(soldier);
    const run = clips.find((c) => /run/i.test(c.name)) ?? clips[0]!;
    mixer.clipAction(run).play();
    mixer.update(0.37);
    soldier.updateMatrixWorld(true);
    for (const p of parts) p.skeleton.update();
    const v = new THREE.Vector3();
    const posed: THREE.Vector3[] = [];
    for (const p of parts)
      for (let i = 0; i < p.geometry.getAttribute('position').count; i++)
        posed.push(p.localToWorld(p.getVertexPosition(i, v)).clone());
    expect(mergeSkinned(soldier)).toBe(parts.length);
    const merged = meshes(soldier);
    expect(merged).toHaveLength(1);
    const mesh = merged[0] as THREE.SkinnedMesh;
    expect(mesh.isSkinnedMesh).toBe(true);
    expect(mesh.skeleton).toBe(skeleton);
    expect(vertexCount(soldier)).toBe(verts);
    expect(mesh.geometry.getAttribute('skinIndex').count).toBe(verts);
    // Same pose, same places: within 2 mm everywhere.
    soldier.updateMatrixWorld(true);
    mesh.skeleton.update();
    let worst = 0;
    for (let i = 0; i < verts; i++)
      worst = Math.max(
        worst,
        mesh.localToWorld(mesh.getVertexPosition(i, v)).distanceTo(posed[i]!),
      );
    expect(worst).toBeLessThan(0.002);
    const p = paletteOf(mesh.material as THREE.Material)!;
    expect(p.names).toContain('Swat');
    expect(p.colors[p.names.indexOf('Swat')]!.equals(swat)).toBe(true);
    // Each vertex's UV points at a texel inside the palette.
    const uv = mesh.geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i += 97) {
      expect(uv.getX(i)).toBeGreaterThan(0);
      expect(uv.getX(i)).toBeLessThan(1);
    }
  });

  it('tints only the uniform in a per-player copy of the palette', async () => {
    const soldier = await load('characters/soldier.glb');
    mergeSkinned(soldier);
    const p = paletteOf(meshes(soldier)[0]!.material as THREE.Material)!;
    const tinted = tintedPalette(p, 'Swat', '#ff0000', 0.45);
    const a = p.map.image.data as Uint8Array,
      b = tinted.image.data as Uint8Array;
    p.names.forEach((n, i) => {
      const same = [0, 1, 2].every((k) => a[i * 4 + k] === b[i * 4 + k]);
      expect(same, n).toBe(n !== 'Swat');
    });
    expect(a).not.toBe(b);
  });

  it('builds a Soldier from merged art: one mesh, its own tinted palette', async () => {
    const scene = await load('characters/soldier.glb');
    mergeSkinned(scene);
    const art = { scene, clips: new Map(clips.map((c) => [c.name, c])), guns: new Map() };
    const a = new Soldier(art, '#ff0000');
    const b = new Soldier(art, '#0000ff');
    const ma = meshes(a.root)[0]!.material as THREE.MeshStandardMaterial;
    const mb = meshes(b.root)[0]!.material as THREE.MeshStandardMaterial;
    expect(meshes(a.root)).toHaveLength(1);
    expect(ma.map).not.toBe(mb.map);
    a.dispose();
    b.dispose();
  });

  it('keeps every vertex of every animation clip inside the culling sphere', async () => {
    const scene = await load('characters/soldier.glb');
    mergeSkinned(scene);
    const art = { scene, clips: new Map(clips.map((c) => [c.name, c])), guns: new Map() };
    const soldier = new Soldier(art, '#ff0000');
    const mesh = meshes(soldier.root)[0] as THREE.SkinnedMesh;
    expect(mesh.frustumCulled).toBe(true);
    expect(mesh.boundingSphere).toEqual(avatarSphere(mesh.geometry));
    const mixer = new THREE.AnimationMixer(soldier.root);
    const v = new THREE.Vector3();
    let worst = 0;
    for (const clip of clips) {
      mixer.stopAllAction();
      mixer.clipAction(clip).play();
      for (let t = 0; t <= clip.duration; t += clip.duration / 8) {
        mixer.setTime(t);
        soldier.root.updateMatrixWorld(true);
        mesh.skeleton.update();
        const sphere = mesh.boundingSphere!.clone().applyMatrix4(mesh.matrixWorld);
        for (let i = 0; i < mesh.geometry.getAttribute('position').count; i += 3) {
          const p = mesh.localToWorld(mesh.getVertexPosition(i, v));
          worst = Math.max(worst, p.distanceTo(sphere.center) / sphere.radius);
        }
      }
    }
    // Some slack left for the procedural pose layer (aim pitch, crouch) on top of the clips.
    expect(worst).toBeLessThan(0.85);
    soldier.dispose();
  });
});
