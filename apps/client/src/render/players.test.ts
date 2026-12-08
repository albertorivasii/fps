// v7: avatars show the server-assigned palette color and re-tint when it changes.
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { PLAYER_COLORS, TDM } from '@game/shared';
import { mergeSkinned, paletteOf } from './modelMerge';
import { PlayerAvatars, Soldier, playerColor } from './players';
import type { AvatarState } from './players';

let soldierScene: THREE.Object3D;
let clips: THREE.AnimationClip[] = [];

beforeAll(async () => {
  const fs = 'node:fs';
  const { readFileSync } = (await import(/* @vite-ignore */ fs)) as {
    readFileSync(path: URL): Uint8Array;
  };
  const buf = readFileSync(
    new URL('../../public/assets/models/characters/soldier.glb', import.meta.url),
  );
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(ab, '');
  clips = gltf.animations;
  soldierScene = gltf.scene;
  mergeSkinned(soldierScene);
});

const mesh = (root: THREE.Object3D): THREE.Mesh => {
  let m: THREE.Mesh | null = null;
  root.traverse((o) => {
    if (!m && o instanceof THREE.Mesh) m = o;
  });
  return m!;
};

/** RGB of the uniform ('Swat') texel in a soldier's palette copy. */
function uniformRgb(root: THREE.Object3D): number[] {
  const mat = mesh(root).material as THREE.MeshStandardMaterial;
  const p = paletteOf(mesh(soldierScene).material as THREE.Material)!;
  const i = p.names.indexOf('Swat');
  const data = (mat.map as THREE.DataTexture).image.data as Uint8Array;
  return [0, 1, 2].map((k) => data[i * 4 + k]!);
}

const state = (id: number, color?: number): AvatarState => ({
  id,
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  pitch: 0,
  crouching: false,
  alive: true,
  ...(color === undefined ? {} : { color }),
});

describe('player colors', () => {
  it('playerColor maps palette indexes (wrapping out-of-range ones)', () => {
    expect(playerColor(0)).toBe(PLAYER_COLORS[0]);
    expect(playerColor(7)).toBe(PLAYER_COLORS[7]);
    expect(playerColor(PLAYER_COLORS.length)).toBe(PLAYER_COLORS[0]);
    expect(playerColor(-1)).toBe(PLAYER_COLORS[PLAYER_COLORS.length - 1]);
  });

  it('Soldier.setColor swaps in a new tinted palette and disposes the old copy', () => {
    const art = {
      scene: soldierScene,
      clips: new Map(clips.map((c) => [c.name, c])),
      guns: new Map(),
    };
    const s = new Soldier(art, '#ff0000');
    const mat = mesh(s.root).material as THREE.MeshStandardMaterial;
    const first = mat.map!;
    const red = uniformRgb(s.root);
    let disposed = false;
    first.addEventListener('dispose', () => (disposed = true));
    s.setColor('#0000ff');
    expect(mat.map).not.toBe(first);
    expect(disposed).toBe(true);
    const blue = uniformRgb(s.root);
    expect(blue[2]!).toBeGreaterThan(red[2]!);
    expect(blue[0]!).toBeLessThan(red[0]!);
    // The shared palette is never disposed or changed.
    const shared = paletteOf(mesh(soldierScene).material as THREE.Material)!;
    expect(mat.map).not.toBe(shared.map);
    s.dispose();
  });

  it('placeholder avatars use the server color and follow changes', () => {
    const avatars = new PlayerAvatars();
    avatars.sync([state(3, 6)]);
    const band = () => {
      let c = '';
      avatars.group.traverse((o) => {
        if (
          o instanceof THREE.Mesh &&
          o.geometry instanceof THREE.CylinderGeometry &&
          o.name !== 'teamBand'
        )
          c = '#' + (o.material as THREE.MeshStandardMaterial).color.getHexString();
      });
      return c;
    };
    expect(band()).toBe(PLAYER_COLORS[6]);
    avatars.sync([state(3, 2)]);
    expect(band()).toBe(PLAYER_COLORS[2]);
    // No color from the server (sandbox): falls back to the id.
    avatars.sync([state(3)]);
    expect(band()).toBe(PLAYER_COLORS[3]);
    avatars.dispose();
  });

  it('v14: a team band shows the TDM team (hidden in FFA and while dead)', () => {
    const avatars = new PlayerAvatars();
    const teamBand = () => avatars.rootOf(3)!.getObjectByName('teamBand') as THREE.Mesh;
    avatars.sync([state(3, 6)]);
    expect(teamBand().visible).toBe(false);
    avatars.sync([{ ...state(3, 6), team: 'blue' }]);
    expect(teamBand().visible).toBe(true);
    expect('#' + (teamBand().material as THREE.MeshBasicMaterial).color.getHexString()).toBe(
      TDM.colors.blue,
    );
    avatars.sync([{ ...state(3, 6), team: 'red' }]);
    expect('#' + (teamBand().material as THREE.MeshBasicMaterial).color.getHexString()).toBe(
      TDM.colors.red,
    );
    avatars.sync([{ ...state(3, 6), team: 'red', alive: false }]);
    expect(teamBand().visible).toBe(false);
    // The player color (armband / uniform) is kept as chosen.
    avatars.dispose();
  });
});
