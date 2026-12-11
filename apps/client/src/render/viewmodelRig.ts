// Per-weapon viewmodel rig: where each gun sits at the hip and when aimed, the iron sights the CC0 models
// lack, and the first-person arms. No DOM and no loaders here, so Node tests can build the same rig the
// game draws and project it through the viewmodel camera (viewmodelRig.test.ts).
//
// Gun models are in meters with the muzzle toward -z and the grip at the origin (track I). Every number
// below was measured from the GLBs in apps/client/public/assets/models/weapons.
import * as THREE from 'three';
import type { WeaponId } from '@game/shared';
import { SHOTGUN_BEAD_Z, SHOTGUN_EYE_Z, SHOTGUN_SIGHT_Y, SHOTGUN_STOCK_Z } from './shotgunModel';
import {
  ROCKET_EYE_Z,
  ROCKET_FRONT_BASE_Y,
  ROCKET_FRONT_Z,
  ROCKET_REAR_BASE_Y,
  ROCKET_REAR_Z,
  ROCKET_SIGHT_Y,
  ROCKET_STOCK_Z,
} from './rocketModel';
import {
  FLAMETHROWER_EYE_Z,
  FLAMETHROWER_FRONT_Z,
  FLAMETHROWER_SIGHT_Y,
  FLAMETHROWER_STOCK_Z,
} from './flamethrowerModel';
import { REVOLVER_FRONT_Z, REVOLVER_REAR_Z, REVOLVER_SIGHT_Y } from './revolverModel';

/** The viewmodel camera keeps this vertical FOV at all times, also while the world camera zooms for ADS. */
export const VIEWMODEL_VFOV = 55;
export const VIEWMODEL_NEAR = 0.01;
export const VIEWMODEL_FAR = 10;

type V3 = readonly [number, number, number];

export interface HandSpec {
  /** Center of the gripped part, in gun space. */
  pos: V3;
  /** Gun-space direction along the gripped part, from the little finger to the index finger. */
  up: V3;
  /** Gun-space direction from the gripped part toward the web of the hand (where the wrist is). */
  back: V3;
  /** Half width and half depth of the gripped part (across the palm, and from fingers to web). */
  halfW: number;
  halfD: number;
  /** Gun-space direction from the wrist to the elbow. */
  forearm: V3;
}

export interface WeaponRigSpec {
  /** Gun origin in camera space at the hip, and its rotation (radians, XYZ order). */
  hipPos: V3;
  hipRot: V3;
  /**
   * The sight line in gun space. Fully aimed, the eye sits at (0, sightY, eyeZ) and looks down -z, so
   * anything on that line draws at the exact screen center, where shots go.
   */
  sightY: number;
  eyeZ: number;
  /** Gun-space z of the rear and front sight (for the sniper: the two ends of the scope). */
  rearZ: number;
  frontZ: number;
  /** Everything behind this gun-space z is stock, and must be out of view when aimed. */
  stockZ: number;
  /** Iron sights added on top of the model (the models only have solid blocks, or nothing). */
  sights: {
    /** Top of the rear ears and of the front post; equals `sightY`. Each sight starts at its base y. */
    rearBaseY: number;
    frontBaseY: number;
    /** Gap between the rear ears, their width, and the front post width. */
    notchW: number;
    earW: number;
    postW: number;
  } | null;
  /** Viewmodel kick per shot: meters back along the barrel, and radians of muzzle rise. */
  kickBack: number;
  kickRise: number;
  right: HandSpec;
  left: HandSpec;
}

export const WEAPON_RIGS: Record<WeaponId, WeaponRigSpec> = {
  sniper: {
    hipPos: [0.12, -0.165, -0.3],
    hipRot: [0.02, 0.05, -0.03],
    // The scope tube's axis; the eyepiece ends at z = +0.024.
    sightY: 0.0855,
    eyeZ: 0.085,
    rearZ: 0.024,
    frontZ: -0.305,
    stockZ: 0.06,
    sights: null,
    kickBack: 0.07,
    kickRise: 0.09,
    right: {
      pos: [0, -0.014, 0.022],
      up: [0, 0.78, -0.62],
      back: [0, 0.62, 0.78],
      halfW: 0.017,
      halfD: 0.024,
      forearm: [0.3, -0.5, 0.81],
    },
    left: {
      pos: [0, 0.02, -0.36],
      up: [0.25, 0, -0.97],
      back: [-0.9, -0.42, -0.1],
      halfW: 0.019,
      halfD: 0.012,
      forearm: [-0.35, -0.75, 0.55],
    },
  },
  ar: {
    hipPos: [0.12, -0.2, -0.24],
    hipRot: [0.02, 0.05, -0.03],
    sightY: 0.16,
    eyeZ: 0.085,
    rearZ: -0.12,
    frontZ: -0.612,
    stockZ: 0.04,
    sights: { rearBaseY: 0.134, frontBaseY: 0.138, notchW: 0.009, earW: 0.006, postW: 0.005 },
    kickBack: 0.034, // s21 (was 0.022): a heavier shove
    kickRise: 0.03,
    right: {
      pos: [0, 0.004, -0.004],
      up: [0, 0.94, -0.33],
      back: [0, 0.33, 0.94],
      halfW: 0.014,
      halfD: 0.021,
      forearm: [0.3, -0.5, 0.81],
    },
    left: {
      pos: [0, 0.09, -0.35],
      up: [0.25, 0, -0.97],
      back: [-0.9, -0.42, -0.1],
      halfW: 0.02,
      halfD: 0.014,
      forearm: [-0.35, -0.75, 0.55],
    },
  },
  smg: {
    hipPos: [0.115, -0.19, -0.3],
    hipRot: [0.02, 0.05, -0.03],
    sightY: 0.136,
    eyeZ: 0.15,
    rearZ: 0.015,
    frontZ: -0.258,
    stockZ: 0.06,
    sights: { rearBaseY: 0.116, frontBaseY: 0.116, notchW: 0.012, earW: 0.007, postW: 0.004 },
    kickBack: 0.022, // s21 (was 0.016): rattlier
    kickRise: 0.02,
    right: {
      pos: [0, -0.022, 0.003],
      up: [0, 1, -0.06],
      back: [0, 0.06, 1],
      halfW: 0.019,
      halfD: 0.027,
      forearm: [0.3, -0.5, 0.81],
    },
    left: {
      pos: [0, -0.008, -0.228],
      up: [0, 1, 0],
      back: [-0.45, 0, 0.89],
      halfW: 0.02,
      halfD: 0.02,
      forearm: [-0.6, -0.55, 0.58],
    },
  },
  pistol: {
    hipPos: [0.09, -0.145, -0.4],
    hipRot: [0.02, 0.05, -0.03],
    sightY: 0.079,
    eyeZ: 0.26,
    rearZ: 0.015,
    frontZ: -0.14,
    stockZ: Infinity,
    sights: null,
    kickBack: 0.03,
    kickRise: 0.1,
    right: {
      pos: [0, -0.004, 0.006],
      up: [0, 0.96, -0.27],
      back: [0, 0.27, 0.96],
      halfW: 0.015,
      halfD: 0.024,
      forearm: [0.28, -0.42, 0.86],
    },
    left: {
      pos: [-0.004, -0.014, -0.004],
      up: [0, 0.9, -0.43],
      back: [-0.75, 0.1, 0.65],
      halfW: 0.03,
      halfD: 0.034,
      forearm: [-0.5, -0.45, 0.74],
    },
  },
  // The Super Shotgun is procedural (shotgunModel.ts), so these come from its part list, not a GLB.
  // Aimed, the eye looks along the rib at the brass bead; there is no rear sight. The eye sits well
  // behind the receiver (over the wrist of the stock): any closer and the receiver's back fills the
  // lower middle of the screen.
  shotgun: {
    hipPos: [0.12, -0.16, -0.28],
    hipRot: [0.02, 0.05, -0.03],
    sightY: SHOTGUN_SIGHT_Y,
    eyeZ: SHOTGUN_EYE_Z,
    rearZ: -0.09,
    frontZ: SHOTGUN_BEAD_Z,
    stockZ: SHOTGUN_STOCK_Z,
    sights: null,
    kickBack: 0.1,
    kickRise: 0.2,
    right: {
      pos: [0, -0.02, 0.006],
      up: [0, 0.95, -0.3],
      back: [0, 0.3, 0.95],
      halfW: 0.017,
      halfD: 0.02,
      forearm: [0.3, -0.5, 0.81],
    },
    // Under the forend, palm up; the fingertips end against the barrels.
    left: {
      pos: [0, 0.033, -0.24],
      up: [0.25, 0, -0.97],
      back: [-0.9, -0.42, -0.1],
      halfW: 0.013,
      halfD: 0.021,
      forearm: [-0.35, -0.75, 0.55],
    },
  },
  // The Rocket Launcher is procedural (rocketModel.ts). Iron sights on two mounts above the tube; the
  // tube sits low enough under the sight line that, aimed, it is a narrow wedge at the bottom.
  rocket: {
    hipPos: [0.12, -0.17, -0.28],
    hipRot: [0.02, 0.05, -0.03],
    sightY: ROCKET_SIGHT_Y,
    eyeZ: ROCKET_EYE_Z,
    rearZ: ROCKET_REAR_Z,
    frontZ: ROCKET_FRONT_Z,
    stockZ: ROCKET_STOCK_Z,
    sights: {
      rearBaseY: ROCKET_REAR_BASE_Y,
      frontBaseY: ROCKET_FRONT_BASE_Y,
      notchW: 0.01,
      earW: 0.006,
      postW: 0.005,
    },
    kickBack: 0.06,
    kickRise: 0.08,
    right: {
      pos: [0, -0.012, 0.005],
      up: [0, 0.97, -0.25],
      back: [0, 0.25, 0.97],
      halfW: 0.015,
      halfD: 0.018,
      forearm: [0.3, -0.5, 0.81],
    },
    // On the vertical front grip.
    left: {
      pos: [0, -0.005, -0.25],
      up: [0, 1, 0],
      back: [-0.45, 0, 0.89],
      halfW: 0.013,
      halfD: 0.015,
      forearm: [-0.6, -0.55, 0.58],
    },
  },
  // The Flamethrower is procedural (flamethrowerModel.ts). No sights: aiming barely zooms (x1.1), so
  // the wand just comes up toward the centre of the screen with the tank under it.
  flamethrower: {
    hipPos: [0.13, -0.18, -0.28],
    hipRot: [0.02, 0.05, -0.03],
    sightY: FLAMETHROWER_SIGHT_Y,
    eyeZ: FLAMETHROWER_EYE_Z,
    rearZ: 0,
    frontZ: FLAMETHROWER_FRONT_Z,
    stockZ: FLAMETHROWER_STOCK_Z,
    sights: null,
    kickBack: 0,
    kickRise: 0,
    right: {
      pos: [0, -0.012, 0.005],
      up: [0, 0.97, -0.25],
      back: [0, 0.25, 0.97],
      halfW: 0.015,
      halfD: 0.018,
      forearm: [0.3, -0.5, 0.81],
    },
    // On the vertical front grip under the wand.
    left: {
      pos: [0, 0.005, -0.28],
      up: [0, 1, 0],
      back: [-0.45, 0, 0.89],
      halfW: 0.013,
      halfD: 0.015,
      forearm: [-0.6, -0.55, 0.58],
    },
  },
  // The Revolver is procedural (revolverModel.ts) and can't aim (`noAds`): it only ever sits at the
  // hip, two-handed like the pistol. The sight numbers are nominal (the front blade over the bore).
  // A heavy viewmodel kick: the muzzle flips up and the gun shoves back.
  revolver: {
    hipPos: [0.09, -0.15, -0.4],
    hipRot: [0.02, 0.05, -0.03],
    sightY: REVOLVER_SIGHT_Y,
    eyeZ: 0.26,
    rearZ: REVOLVER_REAR_Z,
    frontZ: REVOLVER_FRONT_Z,
    stockZ: Infinity,
    sights: null,
    kickBack: 0.05,
    kickRise: 0.18,
    right: {
      pos: [0, -0.016, 0.012],
      up: [0, 0.95, -0.31],
      back: [0, 0.31, 0.95],
      halfW: 0.015,
      halfD: 0.02,
      forearm: [0.28, -0.42, 0.86],
    },
    left: {
      pos: [-0.004, -0.024, 0.002],
      up: [0, 0.9, -0.43],
      back: [-0.75, 0.1, 0.65],
      halfW: 0.03,
      halfD: 0.034,
      forearm: [-0.5, -0.45, 0.74],
    },
  },
};

const v = (a: V3): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]);

/** Gun origin in camera space when fully aimed: the sight line lies on the camera's forward axis. */
export function adsPosition(id: WeaponId, out = new THREE.Vector3()): THREE.Vector3 {
  const r = WEAPON_RIGS[id];
  return out.set(0, -r.sightY, -r.eyeZ);
}

/**
 * Rest pose (no bob, sway or kick) of a gun for an eased ADS amount: 0 = hip, 1 = aimed. The gun turns
 * square to the view as it comes up, so the sights line up before the move ends.
 */
export function restPose(id: WeaponId, ads: number, gun: THREE.Object3D): void {
  const r = WEAPON_RIGS[id];
  const k = 1 - ads;
  gun.position.set(
    r.hipPos[0] * k,
    r.hipPos[1] * k - r.sightY * ads,
    r.hipPos[2] * k - r.eyeZ * ads,
  );
  gun.rotation.set(r.hipRot[0] * k, r.hipRot[1] * k, r.hipRot[2] * k);
}

export function makeViewmodelCamera(aspect = 16 / 9): THREE.PerspectiveCamera {
  return new THREE.PerspectiveCamera(VIEWMODEL_VFOV, aspect, VIEWMODEL_NEAR, VIEWMODEL_FAR);
}

// ---- Materials (shared by every weapon; flat shaded to match the low-poly guns) ----

export interface RigMaterials {
  sight: THREE.Material;
  glove: THREE.Material;
  pad: THREE.Material;
  sleeve: THREE.Material;
  cuff: THREE.Material;
}

export function makeRigMaterials(): RigMaterials {
  const m = (color: string, roughness: number, metalness = 0): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading: true });
  return {
    sight: Object.assign(m('#232425', 0.5, 0.4), { name: 'Sight' }),
    glove: Object.assign(m('#6f5c40', 0.85), { name: 'Glove' }),
    pad: Object.assign(m('#2b2a27', 0.7), { name: 'GlovePad' }),
    sleeve: Object.assign(m('#4a5139', 0.95), { name: 'Sleeve' }),
    cuff: Object.assign(m('#343a29', 0.95), { name: 'Cuff' }),
  };
}

// ---- Iron sights ----

const box = (
  mat: THREE.Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  return mesh;
};

/**
 * A rear notch and a front post whose tops sit on the sight line. Null for weapons that don't need them
 * (the sniper aims through its scope, the pistol model has its own sights).
 */
export function buildSights(id: WeaponId, mats: RigMaterials): THREE.Group | null {
  const r = WEAPON_RIGS[id];
  const s = r.sights;
  if (!s) return null;
  const g = new THREE.Group();
  g.name = 'sights';
  const top = r.sightY;
  const notchDepth = 0.008;
  const rearW = s.notchW + s.earW * 2;
  // Rear: a leaf with a square notch cut in the top.
  const leafH = top - notchDepth - s.rearBaseY;
  if (leafH > 0) {
    g.add(box(mats.sight, rearW, leafH, 0.006, 0, s.rearBaseY + leafH / 2, r.rearZ));
  }
  for (const side of [-1, 1]) {
    const x = side * (s.notchW / 2 + s.earW / 2);
    g.add(box(mats.sight, s.earW, notchDepth, 0.006, x, top - notchDepth / 2, r.rearZ));
  }
  // Front: a post, on a wider foot so it reads as part of the gun.
  const postH = top - s.frontBaseY;
  g.add(box(mats.sight, s.postW, postH, 0.004, 0, s.frontBaseY + postH / 2, r.frontZ));
  g.add(
    box(mats.sight, s.postW * 3, postH * 0.35, 0.008, 0, s.frontBaseY + postH * 0.175, r.frontZ),
  );
  return g;
}

// ---- Arms ----

/** A faceted ellipsoid with the given full size: the soft parts of a glove. */
const blob = (
  mat: THREE.Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 1), mat);
  mesh.scale.set(w, h, d);
  mesh.position.set(x, y, z);
  return mesh;
};

type P = [number, number, number];

/** A capsule from a to b. */
function limb(mat: THREE.Material, a: P, b: P, radius: number, radial = 6): THREE.Mesh {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, len, 2, radial), mat);
  mesh.position.copy(va).add(vb).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.sub(va).normalize());
  return mesh;
}

/** A chain of capsules through the given points (one finger). */
function finger(mat: THREE.Material, pts: P[], radius: number): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push(limb(mat, pts[i]!, pts[i + 1]!, radius));
  return out;
}

const FINGER_R = 0.0105;
const FINGER_PITCH = 0.0225;
/** Wrist center in the hand frame for a grip of half depth `d`. */
const wristLocal = (d: number): P => [0.01, -0.014, d + 0.04];

/**
 * A gloved right hand closed around a bar that runs along local +y (little finger at -y, index at +y).
 * The palm is on +x, the fingers wrap around the front (-z) to the -x side, and the web of the hand and
 * the wrist are at +z. `trigger` lays the index finger forward along the frame instead of wrapping it.
 */
function buildHand(mats: RigMaterials, w: number, d: number, trigger: boolean): THREE.Group {
  const g = new THREE.Group();
  const r = FINGER_R;
  // Back of the hand (on the palm side of the grip), the heel behind the grip, and a knuckle guard.
  g.add(blob(mats.glove, 0.03, 0.094, 0.078, w + 0.011, -0.002, 0.004));
  g.add(blob(mats.glove, w * 2 + 0.034, 0.08, 0.04, 0.005, -0.006, d + 0.012));
  g.add(blob(mats.pad, 0.012, 0.07, 0.03, w + 0.024, 0.002, -0.014));
  // Fingers: index (i = 0) down to the little finger.
  for (let i = 0; i < 4; i++) {
    const y = 0.036 - i * FINGER_PITCH;
    if (i === 0 && trigger) {
      g.add(
        ...finger(
          mats.glove,
          [
            [w + 0.012, y, -0.006],
            [w + 0.009, y + 0.003, -d - 0.026],
            [w - 0.002, y + 0.005, -d - 0.056],
          ],
          r,
        ),
      );
      continue;
    }
    const tip = i === 3 ? 0.012 : 0.02; // the little finger is shorter
    g.add(
      ...finger(
        mats.glove,
        [
          [w + 0.012, y, -0.008],
          [w + 0.007, y, -d - 0.008],
          [-w - 0.006, y, -d - 0.008],
          [-w - 0.008, y - 0.002, -d + tip],
        ],
        r,
      ),
    );
  }
  // Thumb: from the web, around the back, forward along the far side.
  g.add(
    ...finger(
      mats.glove,
      [
        [0.004, 0.026, d + 0.016],
        [-w - 0.008, 0.036, d - 0.004],
        [-w - 0.011, 0.042, -d + 0.012],
      ],
      0.0118,
    ),
  );
  return g;
}

/** Wrist to the open elbow end of the sleeve, which must stay out of view. */
export const FOREARM_LEN = 0.34;

/** One arm in gun space: the hand at its grip plus a sleeved forearm running to the elbow. */
function buildArm(spec: HandSpec, mats: RigMaterials, side: 'left' | 'right'): THREE.Group {
  const arm = new THREE.Group();
  arm.name = `arm-${side}`;
  const y = v(spec.up).normalize();
  // Make `back` square to `up`.
  const z = v(spec.back).addScaledVector(y, -v(spec.back).dot(y)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  const hand = new THREE.Group();
  hand.matrix.makeBasis(x, y, z).setPosition(v(spec.pos));
  hand.matrix.decompose(hand.position, hand.quaternion, hand.scale);
  const inner = buildHand(mats, spec.halfW, spec.halfD, side === 'right');
  // The left hand is the right hand mirrored (three flips the winding for negative scales).
  if (side === 'left') inner.scale.x = -1;
  hand.add(inner);
  arm.add(hand);

  // The wrist: a glove-colored stub from the heel of the hand toward the elbow, then cuff and sleeve.
  const sx = side === 'left' ? -1 : 1;
  const wl = wristLocal(spec.halfD);
  const heel = new THREE.Vector3(sx * 0.006, -0.01, spec.halfD + 0.016).applyMatrix4(hand.matrix);
  const wrist = new THREE.Vector3(sx * wl[0], wl[1], wl[2]).applyMatrix4(hand.matrix);
  const dir = v(spec.forearm).normalize();
  const stubEnd = wrist.clone().addScaledVector(dir, 0.03);
  arm.add(limb(mats.glove, heel.toArray(), stubEnd.toArray(), 0.029, 8));
  const yAxis = new THREE.Vector3(0, 1, 0);
  const cuffLen = 0.04;
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.034, cuffLen, 10, 1), mats.cuff);
  cuff.position.copy(wrist).addScaledVector(dir, 0.025 + cuffLen / 2);
  cuff.quaternion.setFromUnitVectors(yAxis, dir);
  const sleeve = new THREE.Mesh(
    new THREE.CylinderGeometry(0.047, 0.035, FOREARM_LEN, 10, 1),
    mats.sleeve,
  );
  sleeve.position.copy(wrist).addScaledVector(dir, 0.025 + cuffLen * 0.7 + FOREARM_LEN / 2);
  sleeve.quaternion.copy(cuff.quaternion);
  sleeve.name = 'sleeve';
  arm.add(cuff, sleeve);
  return arm;
}

/** Both arms, in gun space: add the group to the gun so the arms follow it through every motion. */
export function buildArms(id: WeaponId, mats: RigMaterials): THREE.Group {
  const r = WEAPON_RIGS[id];
  const g = new THREE.Group();
  g.name = 'arms';
  g.add(buildArm(r.right, mats, 'right'), buildArm(r.left, mats, 'left'));
  return g;
}
