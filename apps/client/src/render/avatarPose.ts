// Procedural pose layer for the third-person soldier (Quaternius SWAT rig), applied every frame on top of
// whatever clip the mixer just played:
//   - crouch: hips down and back, torso leaned forward, legs re-solved so the feet stay where the clip
//     put them (the model has no crouch clip, and its feet are separate bones made for leg IK);
//   - aim: spine and head follow the view pitch, both arms reach for the gun, and the gun rides on the
//     right hand bone, pointing along the view direction.
// Pure three.js math with no DOM, so Node tests can pose the real GLB (avatarPose.test.ts).
//
// Rig facts this relies on (measured from the GLB): the avatar faces -z; limb bones run along their local
// +y; `UpperLeg*` hang off `Body` while `Foot*` hang off the root, so moving `Body` leaves the feet put.
import * as THREE from 'three';
import { HITBOX } from '@game/shared';
import type { WeaponId } from '@game/shared';

/** The head hitbox center sits this far above the `Head` bone (which is at the base of the skull). */
export const HEAD_CENTER_ABOVE_BONE_M = 0.12;

/**
 * Crouch tuning. The drop is what the hitboxes ask for (head center 1.62 m -> 0.97 m), less what the
 * forward lean already takes off; the hips shift back so the leaning head stays over the feet.
 */
const CROUCH_LEAN_RAD = 0.42;
const CROUCH_HIP_DROP_M = HITBOX.stand.headCenterY - HITBOX.crouch.headCenterY - 0.06;
const CROUCH_HIP_BACK_M = 0.24;
/** Seconds for most of a stance change (matches the first-person eye smoothing closely enough). */
const CROUCH_BLEND_RATE = 14;

/** Shooting stance: the torso turns this far to the right of the view (left shoulder forward). */
const STANCE_BLADE_RAD = 0.4;

/** Share of the view pitch taken by each spine bone; they sum to 1 at the head. */
const PITCH_SHARE = { Abdomen: 0.2, Torso: 0.2, Chest: 0.2, Neck: 0.2, Head: 0.2 } as const;

/** Palm center in the wrist bone's frame, in meters: along the hand (+y) and toward the palm (-z). */
const PALM_IN_WRIST = new THREE.Vector3(0, 0.075, -0.028);

type V3 = readonly [number, number, number];

export interface HoldSpec {
  /** Gun origin (its grip) relative to the neck, in the aim frame: +x right, +y up, -z along the view. */
  grip: V3;
  /** Where the left palm goes, in gun space (muzzle toward -z); null = one-handed, the left arm hangs. */
  support: V3 | null;
}

/** How each gun is held. Arms on this rig reach about 0.4 m, so the guns sit close to the chest. */
export const HOLDS: Record<WeaponId, HoldSpec> = {
  sniper: { grip: [0.09, -0.15, -0.17], support: [-0.01, -0.01, -0.22] },
  ar: { grip: [0.09, -0.18, -0.17], support: [-0.01, 0.05, -0.23] },
  smg: { grip: [0.08, -0.17, -0.18], support: [-0.01, -0.02, -0.228] },
  pistol: { grip: [0.02, -0.1, -0.34], support: [-0.03, -0.03, 0.0] },
  shotgun: { grip: [0.09, -0.15, -0.17], support: [-0.01, 0.02, -0.22] },
  // Shoulder-fired: the tube rides higher, the left hand on the front grip.
  rocket: { grip: [0.09, -0.12, -0.17], support: [0, -0.005, -0.25] },
  // Held at the hip line, the left hand on the front grip under the wand.
  flamethrower: { grip: [0.09, -0.15, -0.17], support: [0, 0.005, -0.28] },
  // One-handed (s23; was two-handed like the pistol): the left arm hangs at the side.
  revolver: { grip: [0.02, -0.1, -0.34], support: null },
};

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);

/**
 * Hand orientation relative to the gun (wrist bone axes in gun space; +y runs along the hand toward the
 * fingers, -z is the palm normal). Right: around the grip, palm facing left, knuckles forward and down.
 * Left: under the handguard, palm up, fingers across to the right.
 */
const basisQuat = (x: V3, y: V3, z: V3): THREE.Quaternion =>
  new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(
      new THREE.Vector3(...x).normalize(),
      new THREE.Vector3(...y).normalize(),
      new THREE.Vector3(...z).normalize(),
    ),
  );
const S = Math.SQRT1_2;
const RIGHT_HAND_IN_GUN = basisQuat([0, -0.8, 0.6], [0, -0.6, -0.8], [1, 0, 0]);
const LEFT_HAND_IN_GUN = basisQuat([-S, 0, -S], [S, 0, -S], [0, -1, 0]);

const BONES = [
  'Body',
  'Abdomen',
  'Torso',
  'Chest',
  'Neck',
  'Head',
  'UpperArmL',
  'LowerArmL',
  'WristL',
  'UpperArmR',
  'LowerArmR',
  'WristR',
  'UpperLegL',
  'LowerLegL',
  'FootL',
  'UpperLegR',
  'LowerLegR',
  'FootR',
] as const;
type BoneName = (typeof BONES)[number];

const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpV = new THREE.Vector3();

const worldPos = (o: THREE.Object3D, out = new THREE.Vector3()): THREE.Vector3 =>
  out.setFromMatrixPosition(o.matrixWorld);
const worldQuat = (o: THREE.Object3D, out = new THREE.Quaternion()): THREE.Quaternion => {
  o.matrixWorld.decompose(tmpV, out, new THREE.Vector3());
  return out;
};

/** Sets a bone's rotation from a world-space quaternion and refreshes its subtree. */
function setWorldQuat(bone: THREE.Object3D, q: THREE.Quaternion): void {
  const parentQ = worldQuat(bone.parent!, tmpQ2).invert();
  bone.quaternion.copy(parentQ.multiply(q));
  bone.updateWorldMatrix(false, true);
}

/** Turns a bone by a world-space rotation (applied on top of its current pose). */
function rotateWorld(bone: THREE.Object3D, r: THREE.Quaternion): void {
  setWorldQuat(bone, new THREE.Quaternion().copy(r).multiply(worldQuat(bone, tmpQ)));
}

/** Moves a bone to a world-space position and refreshes its subtree. */
function setWorldPos(bone: THREE.Object3D, p: THREE.Vector3): void {
  bone.position.copy(bone.parent!.worldToLocal(tmpV.copy(p)));
  bone.updateWorldMatrix(false, true);
}

/** World direction a limb bone runs in (its local +y). */
const along = (bone: THREE.Object3D): THREE.Vector3 =>
  new THREE.Vector3(0, 1, 0).applyQuaternion(worldQuat(bone, tmpQ)).normalize();

/**
 * Two-bone IK: turns `upper` and `lower` (lengths `l1`, `l2`) so the end of `lower` lands on `target`,
 * or as near as the limb reaches, with the middle joint bent toward `pole` (a world direction).
 */
function solveLimb(
  upper: THREE.Object3D,
  lower: THREE.Object3D,
  l1: number,
  l2: number,
  target: THREE.Vector3,
  pole: THREE.Vector3,
): void {
  const root = worldPos(upper);
  const toTarget = new THREE.Vector3().subVectors(target, root);
  const dist = THREE.MathUtils.clamp(toTarget.length(), Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
  const dir = toTarget.normalize();
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const bend = new THREE.Vector3().copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (bend.lengthSq() < 1e-8) bend.set(dir.y, dir.z, dir.x).addScaledVector(dir, -bend.dot(dir));
  bend.normalize();
  const joint = new THREE.Vector3().copy(root).addScaledVector(dir, a).addScaledVector(bend, h);
  const end = new THREE.Vector3().copy(root).addScaledVector(dir, dist);
  rotateWorld(
    upper,
    new THREE.Quaternion().setFromUnitVectors(along(upper), joint.clone().sub(root).normalize()),
  );
  rotateWorld(
    lower,
    new THREE.Quaternion().setFromUnitVectors(along(lower), end.sub(worldPos(lower)).normalize()),
  );
}

export interface PoseInput {
  crouching: boolean;
  /** View pitch in radians, positive looking up. */
  pitch: number;
  weapon: WeaponId;
}

export class AvatarPose {
  private readonly bones = new Map<BoneName, THREE.Object3D>();
  /** Each bone's clip pose, saved before this layer moves it and put back before the next mixer update. */
  private readonly saved = new Map<BoneName, { p: THREE.Vector3; q: THREE.Quaternion }>();
  private dirty = false;
  /** Limb segment lengths in meters, measured from the rig. */
  private readonly len = { upperArm: 0.18, lowerArm: 0.23, upperLeg: 0.42, lowerLeg: 0.5 };
  private crouch = 0;
  readonly ok: boolean;
  /** World pose of the held gun after `apply` (origin at the grip, -z along the barrel). */
  readonly gunPos = new THREE.Vector3();
  readonly gunQuat = new THREE.Quaternion();

  /**
   * `root` is the soldier scene (a clone). Call once the idle clip has been evaluated, so limb lengths
   * can be measured from a real pose.
   */
  constructor(private readonly root: THREE.Object3D) {
    for (const name of BONES) {
      const b = root.getObjectByName(name);
      if (!b) continue;
      this.bones.set(name, b);
      this.saved.set(name, { p: b.position.clone(), q: b.quaternion.clone() });
    }
    this.ok = this.bones.size === BONES.length;
    if (!this.ok) return;
    root.updateWorldMatrix(true, true);
    const d = (a: BoneName, b: BoneName): number =>
      worldPos(this.bone(a)).distanceTo(worldPos(this.bone(b)));
    this.len.upperArm = d('UpperArmR', 'LowerArmR');
    this.len.lowerArm = d('LowerArmR', 'WristR');
    this.len.upperLeg = d('UpperLegR', 'LowerLegR');
    this.len.lowerLeg = (d('LowerLegR', 'FootR') + d('LowerLegL', 'FootL')) / 2;
  }

  bone(name: BoneName): THREE.Object3D {
    return this.bones.get(name)!;
  }

  /** Current crouch blend, 0 standing to 1 crouched. */
  get crouchAmount(): number {
    return this.crouch;
  }

  /**
   * Puts the bones this layer moved back to the clip pose they had. Call before the mixer update: the
   * mixer only writes a bone when its track value changes, so without this the procedural offsets would
   * pile up on bones the clip holds still.
   */
  reset(): void {
    if (!this.ok || !this.dirty) return;
    for (const [name, r] of this.saved) {
      const b = this.bone(name);
      b.position.copy(r.p);
      b.quaternion.copy(r.q);
    }
    this.dirty = false;
  }

  /** World position of the center of the head (compare with the head hitbox). */
  headCenter(out = new THREE.Vector3()): THREE.Vector3 {
    const head = this.bone('Head');
    return worldPos(head, out).addScaledVector(along(head), HEAD_CENTER_ABOVE_BONE_M);
  }

  /** World position of the right palm: where the gun's grip is held. */
  rightPalm(out = new THREE.Vector3()): THREE.Vector3 {
    const wrist = this.bone('WristR');
    return out.copy(PALM_IN_WRIST).applyQuaternion(worldQuat(wrist, tmpQ)).add(worldPos(wrist));
  }

  /** Applies crouch and aim on top of the current clip pose. `dt` 0 snaps the crouch blend. */
  apply(input: PoseInput, dt: number): void {
    if (!this.ok) return;
    const target = input.crouching ? 1 : 0;
    this.crouch =
      dt <= 0
        ? target
        : this.crouch + (target - this.crouch) * (1 - Math.exp(-dt * CROUCH_BLEND_RATE));
    const c = this.crouch;
    const pitch = THREE.MathUtils.clamp(input.pitch, -1.4, 1.4);

    this.reset();
    for (const [name, r] of this.saved) {
      const b = this.bone(name);
      r.p.copy(b.position);
      r.q.copy(b.quaternion);
    }
    this.dirty = true;

    this.root.updateWorldMatrix(true, true);
    const rootQ = worldQuat(this.root);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rootQ);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(rootQ);
    const about = (angle: number): THREE.Quaternion =>
      new THREE.Quaternion().setFromAxisAngle(right, angle);

    // Hips: down and back. The feet are not under `Body`, so they stay planted where the clip put them.
    const body = this.bone('Body');
    if (c > 0) {
      setWorldPos(
        body,
        worldPos(body)
          .addScaledVector(Y, -CROUCH_HIP_DROP_M * c)
          .addScaledVector(forward, -CROUCH_HIP_BACK_M * c),
      );
    }

    // Spine: lean into the crouch at the waist, then spread the view pitch up the back. The neck and
    // head take the lean back out, so the head ends up looking exactly along the view.
    const lean = CROUCH_LEAN_RAD * c;
    rotateWorld(this.bone('Abdomen'), about(-lean + pitch * PITCH_SHARE.Abdomen));
    // The chest is also bladed (left shoulder forward) so the short support arm reaches the gun; the
    // neck turns the head back to the front.
    const blade = new THREE.Quaternion().setFromAxisAngle(Y, -STANCE_BLADE_RAD);
    rotateWorld(this.bone('Torso'), about(pitch * PITCH_SHARE.Torso).multiply(blade));
    rotateWorld(this.bone('Chest'), about(pitch * PITCH_SHARE.Chest));
    rotateWorld(
      this.bone('Neck'),
      about(lean / 2 + pitch * PITCH_SHARE.Neck).multiply(blade.invert()),
    );
    rotateWorld(this.bone('Head'), about(lean / 2 + pitch * PITCH_SHARE.Head));

    // Legs: from the moved hips to the clip's feet, knees kept on the side the clip bent them and
    // pushed forward as the crouch deepens.
    for (const side of ['L', 'R'] as const) {
      const upper = this.bone(`UpperLeg${side}`);
      const lower = this.bone(`LowerLeg${side}`);
      const pole = worldPos(lower)
        .sub(worldPos(upper))
        .normalize()
        .addScaledVector(forward, 0.6 + c)
        .addScaledVector(right, (side === 'R' ? 0.25 : -0.25) * c);
      solveLimb(
        upper,
        lower,
        this.len.upperLeg,
        this.len.lowerLeg,
        worldPos(this.bone(`Foot${side}`)),
        pole,
      );
    }

    // Gun: where the view says it should be, off the neck so it follows the bent spine.
    const hold = HOLDS[input.weapon];
    const aimQ = new THREE.Quaternion().copy(rootQ).multiply(tmpQ.setFromAxisAngle(X, pitch));
    const wantGun = new THREE.Vector3(...hold.grip)
      .applyQuaternion(aimQ)
      .add(worldPos(this.bone('Neck')));

    // Right arm: wrist placed so the palm is on the grip, hand turned to hold it.
    const wristR = this.bone('WristR');
    const wristRQ = new THREE.Quaternion().copy(aimQ).multiply(RIGHT_HAND_IN_GUN);
    solveLimb(
      this.bone('UpperArmR'),
      this.bone('LowerArmR'),
      this.len.upperArm,
      this.len.lowerArm,
      wantGun.clone().sub(new THREE.Vector3().copy(PALM_IN_WRIST).applyQuaternion(wristRQ)),
      new THREE.Vector3(0.7, -0.7, 0.3).applyQuaternion(rootQ),
    );
    setWorldQuat(wristR, wristRQ);

    // The gun rides on the hand: its grip is the palm, whether or not the arm reached the ideal spot.
    this.rightPalm(this.gunPos);
    this.gunQuat.copy(wristRQ).multiply(tmpQ.copy(RIGHT_HAND_IN_GUN).invert());

    // One-handed gun: the left arm hangs relaxed at the side, the elbow a little bent and back.
    if (!hold.support) {
      const reach = this.len.upperArm + this.len.lowerArm;
      const hang = worldPos(this.bone('UpperArmL'))
        .addScaledVector(Y, -reach * 0.93)
        .addScaledVector(right, -0.06)
        .addScaledVector(forward, 0.04);
      solveLimb(
        this.bone('UpperArmL'),
        this.bone('LowerArmL'),
        this.len.upperArm,
        this.len.lowerArm,
        hang,
        new THREE.Vector3().copy(forward).negate().addScaledVector(right, -0.3),
      );
      return;
    }

    // Left arm: palm to the support point on the gun (as far as the arm reaches).
    const wristLQ = new THREE.Quaternion().copy(this.gunQuat).multiply(LEFT_HAND_IN_GUN);
    const support = new THREE.Vector3(...hold.support)
      .applyQuaternion(this.gunQuat)
      .add(this.gunPos);
    solveLimb(
      this.bone('UpperArmL'),
      this.bone('LowerArmL'),
      this.len.upperArm,
      this.len.lowerArm,
      support.sub(new THREE.Vector3().copy(PALM_IN_WRIST).applyQuaternion(wristLQ)),
      new THREE.Vector3(-0.7, -0.7, 0.3).applyQuaternion(rootQ),
    );
    setWorldQuat(this.bone('WristL'), wristLQ);
  }
}
