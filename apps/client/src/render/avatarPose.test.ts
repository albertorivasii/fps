// Poses the real soldier GLB in Node and checks that what players see matches what they can shoot: the
// head sits on the head hitbox standing and crouched, and the held gun stays in the hand and points
// along the view direction.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { HITBOX, WEAPON_IDS } from '@game/shared';
import type { WeaponId } from '@game/shared';
import { HOLDS } from './avatarPose';
import { Soldier } from './players';
import type { SoldierArt } from './players';
import { buildShotgunWorldModel } from './shotgunModel';
import { buildRocketWorldModel } from './rocketModel';
import { buildFlamethrowerWorldModel } from './flamethrowerModel';
import { buildRevolverWorldModel } from './revolverModel';

let art: SoldierArt;

beforeAll(async () => {
  // The client project has no Node types, so the fs import is typed by hand.
  const fs = 'node:fs';
  const { readFileSync } = (await import(/* @vite-ignore */ fs)) as {
    readFileSync(path: URL): Uint8Array;
  };
  const load = async (path: string) => {
    const buf = readFileSync(new URL(`../../public/assets/models/${path}`, import.meta.url));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(ab, '');
  };
  const soldier = await load('characters/soldier.glb');
  const guns = new Map<WeaponId, THREE.Object3D>();
  for (const id of WEAPON_IDS)
    guns.set(
      id,
      // The Super Shotgun, Rocket Launcher, Flamethrower and Revolver are procedural: no GLB.
      id === 'shotgun'
        ? buildShotgunWorldModel()
        : id === 'rocket'
          ? buildRocketWorldModel()
          : id === 'flamethrower'
            ? buildFlamethrowerWorldModel()
            : id === 'revolver'
              ? buildRevolverWorldModel()
              : (await load(`weapons/${id}.glb`)).scene,
    );
  art = {
    scene: soldier.scene,
    clips: new Map(soldier.animations.map((c) => [c.name, c])),
    guns,
  };
});

const FEET = new THREE.Vector3(3, 0.5, -2);

interface Opts {
  yaw?: number;
  pitch?: number;
  crouching?: boolean;
  weapon?: WeaponId;
  /** Velocity along the facing direction, m/s. */
  forward?: number;
  frames?: number;
}

/** A soldier standing at FEET, advanced `frames` frames at 60 Hz. */
function posed(o: Opts = {}): { soldier: Soldier; holder: THREE.Group } {
  const yaw = o.yaw ?? 0;
  const holder = new THREE.Group();
  holder.position.copy(FEET);
  holder.rotation.y = yaw;
  const soldier = new Soldier(art, '#e6492d');
  holder.add(soldier.root);
  soldier.setWeapon(o.weapon ?? 'ar');
  const v = o.forward ?? 0;
  const vx = -Math.sin(yaw) * v;
  const vz = -Math.cos(yaw) * v;
  for (let i = 0; i < (o.frames ?? 1); i++) {
    soldier.update(true, vx, vz, yaw, o.pitch ?? 0, o.crouching ?? false, 1 / 60, i === 0);
  }
  holder.updateMatrixWorld(true);
  return { soldier, holder };
}

/** Head center relative to the feet: height, and horizontal distance from the capsule axis. */
function head(soldier: Soldier): { y: number; off: number } {
  const p = soldier.pose.headCenter().sub(FEET);
  return { y: p.y, off: Math.hypot(p.x, p.z) };
}

const viewDir = (yaw: number, pitch: number): THREE.Vector3 =>
  new THREE.Vector3(
    -Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    -Math.cos(yaw) * Math.cos(pitch),
  );

const DEG = Math.PI / 180;

describe('avatar stance matches the hitboxes', () => {
  it('standing: the head is on the standing head hitbox', () => {
    for (const forward of [0, 2, 5.5]) {
      for (const frames of [1, 10, 25, 40]) {
        const h = head(posed({ forward, frames }).soldier);
        expect(Math.abs(h.y - HITBOX.stand.headCenterY), `v ${forward} f ${frames}`).toBeLessThan(
          0.1,
        );
        expect(h.off).toBeLessThan(HITBOX.stand.headRadius);
      }
    }
  });

  it('crouched: the head is on the crouch head hitbox, still and crouch-walking', () => {
    for (const forward of [0, 2]) {
      for (const frames of [1, 10, 25, 40]) {
        const h = head(posed({ crouching: true, forward, frames, yaw: 0.7 }).soldier);
        expect(Math.abs(h.y - HITBOX.crouch.headCenterY), `v ${forward} f ${frames}`).toBeLessThan(
          0.1,
        );
        expect(h.off).toBeLessThan(HITBOX.crouch.headRadius);
      }
    }
  });

  it('crouched: the shoulders are inside the crouch body height and the feet stay planted', () => {
    const stand = posed({}).soldier;
    const crouch = posed({ crouching: true }).soldier;
    const y = (s: Soldier, bone: 'Neck' | 'FootL' | 'FootR' | 'Body'): number =>
      s.pose.bone(bone).getWorldPosition(new THREE.Vector3()).y - FEET.y;
    expect(y(crouch, 'Neck')).toBeLessThan(HITBOX.crouch.bodyTop + 0.05);
    expect(y(crouch, 'FootL')).toBeCloseTo(y(stand, 'FootL'), 5);
    expect(y(crouch, 'FootR')).toBeCloseTo(y(stand, 'FootR'), 5);
    expect(y(crouch, 'Body')).toBeLessThan(y(stand, 'Body') - 0.4);
  });

  it('crouched: the legs still reach the feet (knees bent, not stretched or detached)', () => {
    for (const forward of [0, 2]) {
      const { soldier } = posed({ crouching: true, forward, frames: 20 });
      for (const side of ['L', 'R'] as const) {
        const hip = soldier.pose.bone(`UpperLeg${side}`).getWorldPosition(new THREE.Vector3());
        const knee = soldier.pose.bone(`LowerLeg${side}`).getWorldPosition(new THREE.Vector3());
        const foot = soldier.pose.bone(`Foot${side}`).getWorldPosition(new THREE.Vector3());
        const shinDir = new THREE.Vector3(0, 1, 0).applyQuaternion(
          soldier.pose.bone(`LowerLeg${side}`).getWorldQuaternion(new THREE.Quaternion()),
        );
        // The shin points from the knee at the foot.
        expect(shinDir.angleTo(foot.clone().sub(knee)) / DEG).toBeLessThan(3);
        // The knee is clearly bent: the hip is much nearer the foot than the leg is long.
        expect(hip.distanceTo(foot)).toBeLessThan(
          0.75 * (hip.distanceTo(knee) + knee.distanceTo(foot)),
        );
        // Knees forward of the hips, not folded backwards.
        expect(knee.clone().sub(hip).dot(viewDir(0, 0))).toBeGreaterThan(0.1);
      }
    }
  });

  it('blends into the crouch over a few frames instead of snapping', () => {
    const { soldier, holder } = posed({ frames: 5 });
    const y0 = head(soldier).y;
    soldier.update(true, 0, 0, 0, 0, true, 1 / 60);
    holder.updateMatrixWorld(true);
    const y1 = head(soldier).y;
    expect(y1).toBeLessThan(y0 - 0.02);
    expect(y1).toBeGreaterThan(HITBOX.crouch.headCenterY + 0.3);
    for (let i = 0; i < 30; i++) soldier.update(true, 0, 0, 0, 0, true, 1 / 60);
    holder.updateMatrixWorld(true);
    expect(Math.abs(head(soldier).y - HITBOX.crouch.headCenterY)).toBeLessThan(0.1);
  });

  it('does not drift: the pose layer starts from the clip every frame', () => {
    const a = head(posed({ crouching: true, pitch: 0.5, frames: 1 }).soldier);
    const { soldier, holder } = posed({ crouching: true, pitch: 0.5, frames: 1 });
    for (let i = 0; i < 200; i++) soldier.update(true, 0, 0, 0, 0.5, true, 0);
    holder.updateMatrixWorld(true);
    const b = head(soldier);
    expect(b.y).toBeCloseTo(a.y, 4);
    expect(b.off).toBeCloseTo(a.off, 4);
  });
});

describe('held gun', () => {
  const cases: Opts[] = [];
  for (const weapon of WEAPON_IDS) {
    for (const pitchDeg of [0, 45, -45]) {
      for (const crouching of [false, true]) {
        cases.push({ weapon, pitch: pitchDeg * DEG, crouching, yaw: 1.1 });
      }
    }
  }
  cases.push({ weapon: 'ar', pitch: 20 * DEG, forward: 5.5, frames: 23, yaw: -2 });
  cases.push({ weapon: 'smg', pitch: -20 * DEG, forward: 2, frames: 17, crouching: true });

  it.each(cases)('$weapon pitch $pitch crouch $crouching: in the hand, along the view', (o) => {
    const { soldier } = posed(o);
    const gunPos = soldier.gunHolder.getWorldPosition(new THREE.Vector3());
    const gunDir = new THREE.Vector3(0, 0, -1).applyQuaternion(
      soldier.gunHolder.getWorldQuaternion(new THREE.Quaternion()),
    );
    // The barrel points where the player looks.
    expect(gunDir.angleTo(viewDir(o.yaw ?? 0, o.pitch ?? 0)) / DEG).toBeLessThan(8);
    // The grip is in the right palm, a hand's length from the wrist bone.
    expect(gunPos.distanceTo(soldier.pose.rightPalm())).toBeLessThan(0.02);
    const wrist = soldier.pose.bone('WristR').getWorldPosition(new THREE.Vector3());
    expect(gunPos.distanceTo(wrist)).toBeLessThan(0.1);
    // The arm actually reached: the gun is where the hold says, relative to the neck.
    const neck = soldier.pose.bone('Neck').getWorldPosition(new THREE.Vector3());
    const aim = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(o.pitch ?? 0, o.yaw ?? 0, 0, 'YXZ'),
    );
    const want = new THREE.Vector3(...HOLDS[o.weapon!].grip).applyQuaternion(aim).add(neck);
    expect(gunPos.distanceTo(want)).toBeLessThan(0.03);
    const wristL = soldier.pose.bone('WristL');
    const palmL = new THREE.Vector3(0, 0.075, -0.028)
      .applyQuaternion(wristL.getWorldQuaternion(new THREE.Quaternion()))
      .add(wristL.getWorldPosition(new THREE.Vector3()));
    const spec = HOLDS[o.weapon!].support;
    if (!spec) {
      // One-handed (the Revolver): the left hand hangs at the side, well below and away from the gun.
      const shoulderL = soldier.pose.bone('UpperArmL').getWorldPosition(new THREE.Vector3());
      expect(shoulderL.y - palmL.y).toBeGreaterThan(0.3);
      expect(palmL.distanceTo(gunPos)).toBeGreaterThan(0.2);
      return;
    }
    // The left hand is on (or within a few cm of) its spot on the gun.
    const support = soldier.gunHolder.localToWorld(new THREE.Vector3(...spec));
    expect(palmL.distanceTo(support)).toBeLessThan(0.03);
  });

  it('shows the gun of the held weapon and hides it on death', () => {
    const { soldier } = posed({ weapon: 'sniper' });
    expect(soldier.gunHolder.visible).toBe(true);
    expect(soldier.gunHolder.children).toHaveLength(1);
    soldier.update(false, 0, 0, 0, 0, false, 1 / 60);
    expect(soldier.gunHolder.visible).toBe(false);
  });
});
