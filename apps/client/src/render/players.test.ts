// v7: avatars show the server-assigned palette color and re-tint when it changes.
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { PLAYER_COLORS, TDM } from '@game/shared';
import { mergeSkinned, paletteOf } from './modelMerge';
import { PlayerAvatars, Soldier, playerColor } from './players';
import { BodyFling } from './fling';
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

describe('s19 shotgun kill fling on the avatars', () => {
  const soldierArt = () => ({
    scene: soldierScene,
    clips: new Map(clips.map((c) => [c.name, c])),
    guns: new Map(),
  });
  /** Avatars with the soldier model, player 3 alive at the origin facing -z. */
  const withSoldier = (): PlayerAvatars => {
    const avatars = new PlayerAvatars();
    avatars.setArt(soldierArt());
    avatars.sync([state(3)]);
    avatars.update(1 / 60);
    return avatars;
  };
  const frames = (avatars: PlayerAvatars, s: AvatarState, n: number) => {
    for (let i = 0; i < n; i++) {
      avatars.sync([s]);
      avatars.update(1 / 60);
    }
  };
  const dead = { ...state(3), alive: false };

  it('a queued shotgun kill flings the body back from the shooter when the death shows', () => {
    const avatars = withSoldier();
    avatars.queueFling(3, { x: 0, y: 0, z: -2 });
    // Still alive in the interpolated view: nothing yet.
    frames(avatars, state(3), 3);
    expect(avatars.flingOf(3)).toBeNull();
    frames(avatars, dead, 90);
    const f = avatars.flingOf(3)!;
    expect(f).not.toBeNull();
    const root = avatars.rootOf(3)!;
    expect(root.position.z).toBeGreaterThan(2);
    expect(root.position.z).toBe(f.pos.z);
    // Respawn: the fling ends and the avatar is back on its snapshot position.
    frames(avatars, { ...state(3), x: 10 }, 1);
    expect(avatars.flingOf(3)).toBeNull();
    expect(root.position.x).toBe(10);
    expect(root.position.z).toBe(0);
    avatars.dispose();
  });

  it('other deaths (no queued shotgun kill) keep the plain death clip in place', () => {
    const avatars = withSoldier();
    frames(avatars, dead, 60);
    expect(avatars.flingOf(3)).toBeNull();
    expect(avatars.rootOf(3)!.position.z).toBe(0);
    avatars.dispose();
  });

  it('a kill event arriving just after the death shows still flings; a stale one does not', () => {
    const late = withSoldier();
    frames(late, dead, 5);
    late.queueFling(3, { x: 0, y: 0, z: -2 });
    expect(late.flingOf(3)).not.toBeNull();
    late.dispose();

    const stale = withSoldier();
    frames(stale, dead, 60);
    stale.queueFling(3, { x: 0, y: 0, z: -2 });
    expect(stale.flingOf(3)).toBeNull();
    stale.dispose();
  });

  it('the limb flail moves the bones and leaves nothing behind after respawn', () => {
    const run = (fling: boolean): Soldier => {
      const s = new Soldier(soldierArt(), '#ff0000');
      const f = fling
        ? new BodyFling(
            { victim: { x: 0, y: 0, z: 0 }, shooter: { x: 0, y: 0, z: -2 }, yaw: 0, seed: 3 },
            null,
          )
        : null;
      for (let i = 0; i < 20; i++) {
        f?.step(1 / 60);
        s.update(false, 0, 0, 0, 0, false, 1 / 60, false, f);
      }
      return s;
    };
    const arm = (s: Soldier) => s.root.getObjectByName('UpperArmL')!.quaternion.clone();
    const plain = run(false);
    const flung = run(true);
    expect(arm(flung).angleTo(arm(plain))).toBeGreaterThan(0.05);
    for (const s of [plain, flung])
      for (let i = 0; i < 60; i++) s.update(true, 0, 0, 0, 0, false, 1 / 60, i === 0);
    for (const name of ['UpperArmL', 'UpperLegR', 'Neck', 'Chest']) {
      const a = plain.root.getObjectByName(name)!.quaternion;
      const b = flung.root.getObjectByName(name)!.quaternion;
      expect(a.angleTo(b), name).toBeLessThan(1e-3);
    }
  });
});
