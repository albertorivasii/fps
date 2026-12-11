// Super Shotgun kill fling (s19): a cosmetic, client-only "almost ragdoll". When a remote player dies to
// a shotgun blast, their body is thrown back away from the shooter in a short arc, turns its back to the
// travel direction while the death clip (which falls backward) plays faster, bounces and slides to a stop,
// and the limbs flail on damped springs layered over the clip. No physics engine: a fixed-step particle
// for the feet, three map raycasts per step (motion, head clearance, ground), and a handful of 1D springs.
// Deterministic for a given seed whatever the frame rate (fixed 60 Hz substeps), so Node tests pin it.
import type { KillWeapon } from '@game/shared';
import { hash, toUnit } from '@game/shared';

interface V3 {
  x: number;
  y: number;
  z: number;
}

/** A map raycast (unit `dir`): first hit within `maxDist`, or null. A ray starting inside geometry hits at 0. */
export type FlingRay = (
  origin: V3,
  dir: V3,
  maxDist: number,
) => { dist: number; normal: V3 } | null;

/** Tuning (cosmetic, client-only). Distances in m, speeds in m/s, angles in rad. */
export const FLING = {
  /** Shooter at or inside this horizontal distance: the strongest throw. */
  nearM: 2,
  /** At or past this distance: the weakest throw (shotgun kills end at about 14 m, doc 08). */
  farM: 12,
  /** Horizontal launch speed, far → near (s21: was 3.2 → 5). */
  speedFar: 4,
  speedNear: 6.6,
  /** Upward launch speed, far → near (apex 0.6–1.2 m; s21: was 2.2 → 3.4). */
  upFar: 3.4,
  upNear: 4.9,
  gravity: 9.81,
  /** Landing: vertical speed kept on a bounce, and the share of horizontal speed kept per impact. */
  bounce: 0.42,
  /** Landings slower than this don't bounce. */
  bounceMinUp: 0.8,
  impactKeep: 0.65,
  /** Sliding deceleration on the ground. */
  friction: 7,
  /** Walls: body radius around the feet line, and the speed kept off a wall (restitution). */
  radiusM: 0.25,
  wallBounce: 0.1,
  /** The lying soldier's head ends this far past its feet (measured from the death clip: 1.33 m + skull). */
  headReachM: 1.45,
  /** The death clip plays this much faster during a fling, so the fall matches the flight. */
  clipSpeed: 1.8,
  /** Seconds the death clip takes to reach the floor at 1× (measured, of 1.04 s). */
  clipFallSec: 0.67,
  /** Wall rays start this high above the feet: standing, and once lying. */
  rayHighM: 0.9,
  rayLowM: 0.35,
  /** Ground probe: starts this far above the feet and looks this far below them. */
  groundUpM: 0.6,
  groundDownM: 8,
  /** Yaw spring that turns the body's back to the throw (rad/s natural frequency, critical). */
  yawOmega: 14,
  /** Limb springs: natural frequency and damping ratio (under-damped, so they wobble loosely). */
  limbOmega: 10,
  limbZeta: 0.3,
  /** Limb kick speeds at launch, and per m/s of landing speed. */
  limbKick: 11,
  limbImpact: 1.4,
  limbMax: 2,
  /** Hard stop: the body freezes this long after the kill even if something still wobbles. */
  maxSec: 4,
} as const;

/** Kills that fling the body. Only the Super Shotgun; every other weapon keeps the plain death clip. */
export function flingForKill(weapon: KillWeapon): boolean {
  return weapon === 'shotgun';
}

/**
 * The bones the fling flails and the local axis each channel turns about. Limb bones run along their
 * local +y on this rig, so x and z swing them.
 */
export const FLING_LIMBS = [
  { bone: 'UpperArmL', axis: 'x' },
  { bone: 'UpperArmL', axis: 'z' },
  { bone: 'UpperArmR', axis: 'x' },
  { bone: 'UpperArmR', axis: 'z' },
  { bone: 'LowerArmL', axis: 'x' },
  { bone: 'LowerArmR', axis: 'x' },
  { bone: 'UpperLegL', axis: 'x' },
  { bone: 'UpperLegL', axis: 'z' },
  { bone: 'UpperLegR', axis: 'x' },
  { bone: 'UpperLegR', axis: 'z' },
  { bone: 'LowerLegL', axis: 'x' },
  { bone: 'LowerLegR', axis: 'x' },
  { bone: 'Neck', axis: 'x' },
  { bone: 'Chest', axis: 'x' },
] as const;

export interface FlingStart {
  /** The victim's feet when the death shows. */
  victim: V3;
  /** Where the shot came from (the killer's position); null = straight back from the victim's facing. */
  shooter: V3 | null;
  /** The victim's yaw at death (yaw 0 faces -z). */
  yaw: number;
  /** Seed for the limb flail (e.g. the victim id): same seed, same fling. */
  seed: number;
}

const STEP = 1 / 60;
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Launch direction (unit, horizontal), proximity 0..1, and launch speeds. */
export function flingLaunch(s: Pick<FlingStart, 'victim' | 'shooter' | 'yaw'>): {
  dirX: number;
  dirZ: number;
  near: number;
  speed: number;
  up: number;
} {
  let dx = 0;
  let dz = 0;
  let dist: number = FLING.farM;
  if (s.shooter) {
    dx = s.victim.x - s.shooter.x;
    dz = s.victim.z - s.shooter.z;
    dist = Math.hypot(dx, dz);
  }
  if (dist > 1e-3 && s.shooter) {
    dx /= dist;
    dz /= dist;
  } else {
    // No shooter (or on top of us): straight back from where the victim faced.
    dx = Math.sin(s.yaw);
    dz = Math.cos(s.yaw);
    if (!s.shooter) dist = (FLING.nearM + FLING.farM) / 2;
  }
  const near = clamp01((FLING.farM - dist) / (FLING.farM - FLING.nearM));
  return {
    dirX: dx,
    dirZ: dz,
    near,
    speed: lerp(FLING.speedFar, FLING.speedNear, near),
    up: lerp(FLING.upFar, FLING.upNear, near),
  };
}

/** One shotgun-kill fling: feet position, facing yaw and limb offsets, advanced in fixed 60 Hz steps. */
export class BodyFling {
  /** Feet position (where the avatar root goes). */
  readonly pos: V3;
  /** Facing yaw for the avatar root (turns so the back faces the throw). */
  yaw: number;
  /** Limb offsets (rad), one per `FLING_LIMBS` entry. */
  readonly limbs: Float32Array;
  /** Seconds since the kill (in whole steps). */
  t = 0;
  grounded = false;
  settled = false;
  /** Highest the feet have been above the start (tests, tuning). */
  apex = 0;
  readonly start: V3;
  readonly dirX: number;
  readonly dirZ: number;
  private vx: number;
  private vy: number;
  private vz: number;
  private yawVel = 0;
  private readonly targetYaw: number;
  private readonly limbVel: Float32Array;
  private readonly airTarget: Float32Array;
  private readonly impactSign: Float32Array;
  private acc = 0;

  constructor(
    s: FlingStart,
    private readonly ray: FlingRay | null,
  ) {
    const l = flingLaunch(s);
    this.start = { ...s.victim };
    this.pos = { ...s.victim };
    this.dirX = l.dirX;
    this.dirZ = l.dirZ;
    this.vx = l.dirX * l.speed;
    this.vz = l.dirZ * l.speed;
    this.vy = l.up;
    this.yaw = s.yaw;
    // Facing (-sin yaw, -cos yaw) opposite the throw: the back leads, the clip falls backward along it.
    this.targetYaw = s.yaw + wrapAngle(Math.atan2(l.dirX, l.dirZ) - s.yaw);
    const n = FLING_LIMBS.length;
    this.limbs = new Float32Array(n);
    this.limbVel = new Float32Array(n);
    this.airTarget = new Float32Array(n);
    this.impactSign = new Float32Array(n);
    const kick = FLING.limbKick * (0.6 + 0.4 * l.near);
    for (let i = 0; i < n; i++) {
      const u = (salt: number) => toUnit(hash(s.seed >>> 0, i, salt));
      // Arms and legs trail toward the shooter while the body flies: a loose, spread-eagle pose.
      this.airTarget[i] = (u(1) * 2 - 1) * 0.9;
      this.limbVel[i] = (u(2) < 0.5 ? -1 : 1) * kick * (0.5 + 0.5 * u(3));
      this.impactSign[i] = u(4) < 0.5 ? -1 : 1;
    }
    // The chest and neck whip backward hardest.
    this.limbVel[n - 1] = -kick * 1.2;
    this.limbVel[n - 2] = -kick;
  }

  /** How far the body reaches past the feet along the throw: grows as the clip lies it down. */
  reach(): number {
    const p = clamp01((this.t * FLING.clipSpeed) / FLING.clipFallSec);
    const s = p * p * (3 - 2 * p);
    return lerp(FLING.radiusM, FLING.headReachM, s);
  }

  private rayHeight(): number {
    const p = clamp01((this.t * FLING.clipSpeed) / FLING.clipFallSec);
    return lerp(FLING.rayHighM, FLING.rayLowM, p);
  }

  /** Advances by `dt` seconds of frame time (fixed internal steps). */
  step(dt: number): void {
    if (this.settled) return;
    this.acc += Math.min(dt, 0.25);
    while (this.acc >= STEP - 1e-9 && !this.settled) {
      this.acc -= STEP;
      this.tick();
    }
  }

  private tick(): void {
    const h = STEP;
    this.t += h;
    const p = this.pos;
    const ray = this.ray;

    // Horizontal motion, stopped by walls (the feet line, radius R).
    let hx = this.vx * h;
    let hz = this.vz * h;
    const hLen = Math.hypot(hx, hz);
    const rayY = p.y + this.rayHeight();
    if (ray && hLen > 1e-6) {
      const d = { x: hx / hLen, y: 0, z: hz / hLen };
      const hit = ray({ x: p.x, y: rayY, z: p.z }, d, hLen + FLING.radiusM);
      if (hit) {
        const allowed = Math.max(0, hit.dist - FLING.radiusM);
        hx = d.x * allowed;
        hz = d.z * allowed;
        this.wallHit(hit.normal);
      }
    }
    p.x += hx;
    p.z += hz;

    // Head clearance: the lying body must not poke through a wall along the throw.
    if (ray) {
      const reach = this.reach();
      const d = { x: this.dirX, y: 0, z: this.dirZ };
      const hit = ray({ x: p.x, y: rayY, z: p.z }, d, reach);
      if (hit && hit.dist < reach) {
        const back = reach - hit.dist;
        p.x -= d.x * back;
        p.z -= d.z * back;
        this.wallHit(hit.normal);
        const along = this.vx * d.x + this.vz * d.z;
        if (along > 0) {
          this.vx -= along * d.x * (1 + FLING.wallBounce);
          this.vz -= along * d.z * (1 + FLING.wallBounce);
        }
      }
    }

    // Vertical: gravity, then the ground under the feet (steps up onto low ledges, falls off high ones).
    if (!this.grounded) this.vy -= FLING.gravity * h;
    p.y += this.vy * h;
    const groundY = this.groundAt(p);
    let impact = 0;
    if (p.y <= groundY) {
      p.y = groundY;
      if (!this.grounded) {
        impact = -this.vy;
        if (impact > FLING.bounceMinUp) {
          this.vy = impact * FLING.bounce;
        } else {
          this.vy = 0;
          this.grounded = true;
        }
        this.vx *= FLING.impactKeep;
        this.vz *= FLING.impactKeep;
      }
    } else if (this.grounded && p.y > groundY + 0.05) {
      this.grounded = false; // slid off an edge
    }
    if (this.grounded) {
      p.y = groundY;
      const sp = Math.hypot(this.vx, this.vz);
      const k = sp > 1e-6 ? Math.max(0, sp - FLING.friction * h) / sp : 0;
      this.vx *= k;
      this.vz *= k;
    }
    this.apex = Math.max(this.apex, p.y - this.start.y);

    // Yaw: critically damped toward the back-first facing.
    const w = FLING.yawOmega;
    this.yawVel += (-w * w * (this.yaw - this.targetYaw) - 2 * w * this.yawVel) * h;
    this.yaw += this.yawVel * h;

    // Limbs: under-damped springs toward a loose spread in the air and the clip pose once down.
    const lw = FLING.limbOmega;
    const lz = FLING.limbZeta;
    const airborne = !this.grounded;
    let restless = false;
    for (let i = 0; i < this.limbs.length; i++) {
      const target = airborne ? this.airTarget[i]! : this.airTarget[i]! * 0.25;
      let v = this.limbVel[i]!;
      if (impact > 0) v += this.impactSign[i]! * impact * FLING.limbImpact;
      v += (-lw * lw * (this.limbs[i]! - target) - 2 * lz * lw * v) * h;
      let a = this.limbs[i]! + v * h;
      if (a > FLING.limbMax) {
        a = FLING.limbMax;
        v = Math.min(0, v);
      } else if (a < -FLING.limbMax) {
        a = -FLING.limbMax;
        v = Math.max(0, v);
      }
      this.limbs[i] = a;
      this.limbVel[i] = v;
      if (Math.abs(v) > 0.05 || Math.abs(a - target) > 0.01) restless = true;
    }

    const still =
      this.grounded &&
      Math.hypot(this.vx, this.vz) < 0.02 &&
      Math.abs(this.yawVel) < 0.02 &&
      !restless &&
      this.t * FLING.clipSpeed >= FLING.clipFallSec;
    if (still || this.t >= FLING.maxSec) this.settled = true;
  }

  /** Reflects the horizontal velocity off a wall normal and bleeds speed. */
  private wallHit(n: V3): void {
    const vn = this.vx * n.x + this.vz * n.z;
    if (vn < 0) {
      this.vx -= (1 + FLING.wallBounce) * vn * n.x;
      this.vz -= (1 + FLING.wallBounce) * vn * n.z;
      this.vx *= 0.3;
      this.vz *= 0.3;
    }
  }

  /** Floor height under `p` (map ray down), or the start height when nothing is there / no map. */
  private groundAt(p: V3): number {
    if (!this.ray) return this.start.y;
    const top = p.y + FLING.groundUpM;
    const hit = this.ray(
      { x: p.x, y: top, z: p.z },
      { x: 0, y: -1, z: 0 },
      FLING.groundUpM + FLING.groundDownM,
    );
    return hit ? top - hit.dist : Math.min(this.start.y, p.y);
  }

  /** Horizontal distance travelled from the death spot. */
  get distance(): number {
    return Math.hypot(this.pos.x - this.start.x, this.pos.z - this.start.z);
  }
}

/** Our own shotgun death (s19): the death camera is shoved back and down, tipping up a little. */
export const FLING_CAM = {
  /** Back distance far → near (m), stopped `wallGapM` short of a wall. */
  backFar: 1,
  backNear: 2.2,
  wallGapM: 0.3,
  /** Drop (m) and upward tilt (rad) at the end. */
  dropM: 0.7,
  tiltRad: 0.45,
  /** Seconds for the shove (ease-out). */
  sec: 0.55,
} as const;

/** Camera offset `elapsed` s into our own shotgun death; `maxBack` = the room behind (m). */
export function deathCamShove(
  elapsed: number,
  near: number,
  maxBack: number,
): { back: number; drop: number; tilt: number } {
  const p = clamp01(elapsed / FLING_CAM.sec);
  const e = 1 - (1 - p) ** 3;
  const back = Math.min(lerp(FLING_CAM.backFar, FLING_CAM.backNear, near), Math.max(0, maxBack));
  return { back: back * e, drop: FLING_CAM.dropM * e, tilt: FLING_CAM.tiltRad * e };
}
