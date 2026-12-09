// Client-side prediction + server reconciliation (doc 03).
//
// Every local input is simulated immediately with `stepPlayer` at a predicted server tick and kept in
// a pending buffer. When a snapshot arrives, inputs up to `lastProcessedSeq` are dropped; the
// predicted state right after that input is corrected with the authoritative fields the snapshot
// carries; and the remaining inputs are replayed with the SAME ticks they were first predicted at.
//
// Snapshots don't carry the full PlayerState (weapon timers, mantle, grounded, ...), so those fields
// come from our own prediction at that input: only what the server sends is overwritten.
//
// Position and velocity arrive as f32 while both sims run in f64. Adopting the f32 copy every time
// would make the replay drift (the character controller amplifies 1e-7 differences near walls), so
// they are only taken from the server when they really disagree with our prediction (KINEMATIC_EPS).
// Otherwise our f64 state is, bit for bit, what the server has.
import {
  RECONCILE_SNAP_DISTANCE_M,
  RECONCILE_SMOOTH_MS,
  isSecondaryId,
  isSpecialWeaponId,
  clonePlayerState,
  ladderAt,
  stepPlayer,
} from '@game/shared';
import type {
  InputCmd,
  PhysicsWorld,
  PlayerState,
  SnapshotPlayer,
  V3,
  WeaponStepResult,
} from '@game/shared';

interface PendingInput {
  cmd: InputCmd;
  /** Tick it was predicted at; replays reuse it so tick-based timers match. */
  tick: number;
}

export interface ReconcileResult {
  /** Inputs replayed on top of the server state. */
  replayed: number;
  /** Predicted position before minus after the correction (where we drew vs. where we are). */
  error: V3;
  /** True if the error was over RECONCILE_SNAP_DISTANCE_M and the view snapped. */
  snapped: boolean;
}

/** Position (m) and velocity (m/s) differences below this are f32 rounding, not a misprediction. */
export const KINEMATIC_EPS = 1e-3;

/** True when the server's pos/vel only differ from `s` by wire rounding. */
export function kinematicsMatch(s: PlayerState, p: SnapshotPlayer): boolean {
  return (
    Math.abs(s.pos.x - p.pos.x) < KINEMATIC_EPS &&
    Math.abs(s.pos.y - p.pos.y) < KINEMATIC_EPS &&
    Math.abs(s.pos.z - p.pos.z) < KINEMATIC_EPS &&
    Math.abs(s.vel.x - p.vel.x) < KINEMATIC_EPS &&
    Math.abs(s.vel.y - p.vel.y) < KINEMATIC_EPS &&
    Math.abs(s.vel.z - p.vel.z) < KINEMATIC_EPS
  );
}

/**
 * Copies the fields a snapshot carries for its receiver onto a predicted state. Pos/vel are kept at
 * full precision when they already match (see KINEMATIC_EPS).
 */
export function applyServerFields(s: PlayerState, p: SnapshotPlayer, world: PhysicsWorld): void {
  if (s.alive !== p.alive || !kinematicsMatch(s, p)) {
    s.pos = { ...p.pos };
    s.vel = { ...p.vel };
  }
  s.alive = p.alive;
  s.stance = p.crouching ? 'crouch' : 'stand';
  s.sprinting = p.sprinting;
  s.cls = p.cls;
  if (!p.onLadder) s.ladder = -1;
  else if (s.ladder < 0) s.ladder = ladderAt(world, s.pos);
  const w = s.weapon;
  if (isSecondaryId(p.weapon)) {
    w.active = 'pistol'; // the secondary slot (s17: pistol or revolver)
    w.secondary = p.weapon;
  } else if (isSpecialWeaponId(p.weapon)) w.active = 'special';
  else {
    w.active = 'primary';
    w.primary = p.weapon; // a hold-E drop swap changes the primary
  }
  if (!p.reloading) w.reloadEndTick = null;
  if (p.own) {
    s.health = p.own.health;
    s.shield = p.own.shield;
    w.primaryAmmo = { mag: p.own.mag, reserve: p.own.reserve };
    w.pistolAmmo = { mag: p.own.pistolMag, reserve: p.own.pistolReserve };
    w.secondary = p.own.secondary; // v15: the secondary carried this life
    // The special slot (Rocket Launcher or Flamethrower, v13 says which) is given and taken by the
    // server: pickups, drops, running dry.
    w.specialAmmo = p.own.special ? { ...p.own.special } : null;
    s.slideTicks = p.own.slideTicks;
    s.slideCooldownTicks = p.own.slideCooldownTicks;
    // v15: jetpack fuel and burst are server-authoritative.
    s.jetFuel = p.own.jetFuel;
    s.jetTicks = p.own.jetTicks;
    s.jetDelayTicks = p.own.jetDelayTicks;
    // v11: throwables carried (thrown, taken back, reset on spawn: all decided by the server).
    w.grenades = p.own.grenades;
    w.knives = p.own.knives;
  }
  // Never hold a gun we don't have (the own extras win over the held-weapon byte).
  if (w.active === 'special' && !w.specialAmmo) w.active = 'primary';
}

export class Predictor {
  /** Current predicted state (after every pending input). */
  state: PlayerState;
  private pending: PendingInput[] = [];
  /** Predicted state right after the last acknowledged input, before server fields are applied. */
  private acked: PlayerState;
  private lastAckSeq = -1;

  constructor(
    private readonly world: PhysicsWorld,
    initial: PlayerState,
  ) {
    this.state = clonePlayerState(initial);
    this.acked = clonePlayerState(initial);
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  /** Starts over from an authoritative state (spawn). Inputs predicted before it are discarded. */
  reset(state: PlayerState, lastAckSeq: number): void {
    this.state = clonePlayerState(state);
    this.acked = clonePlayerState(state);
    this.pending = [];
    this.lastAckSeq = lastAckSeq;
  }

  /** Simulates a new local input. Returns the weapon result (shots) for local effects. */
  predict(cmd: InputCmd, tick: number): WeaponStepResult {
    this.pending.push({ cmd, tick });
    return stepPlayer(this.state, cmd, this.world, tick);
  }

  /** Applies a snapshot's entry for the local player. */
  reconcile(server: SnapshotPlayer, lastProcessedSeq: number): ReconcileResult {
    const before = { ...this.state.pos };

    // Advance the acked state over newly acknowledged inputs (their predicted results).
    if (lastProcessedSeq > this.lastAckSeq) {
      let k = 0;
      while (k < this.pending.length && this.pending[k]!.cmd.seq <= lastProcessedSeq) {
        const p = this.pending[k]!;
        stepPlayer(this.acked, p.cmd, this.world, p.tick);
        k++;
      }
      this.pending.splice(0, k);
      this.lastAckSeq = lastProcessedSeq;
    }

    // Server truth for what it sends, our prediction for the rest; then replay.
    applyServerFields(this.acked, server, this.world);
    const s = clonePlayerState(this.acked);
    for (const p of this.pending) stepPlayer(s, p.cmd, this.world, p.tick);
    this.state = s;

    const error = { x: before.x - s.pos.x, y: before.y - s.pos.y, z: before.z - s.pos.z };
    const snapped = Math.hypot(error.x, error.y, error.z) > RECONCILE_SNAP_DISTANCE_M;
    return { replayed: this.pending.length, error, snapped };
  }
}

/**
 * Visual smoothing of corrections: the camera is drawn at predicted + offset, and the offset decays
 * to ~5% within RECONCILE_SMOOTH_MS. Errors over RECONCILE_SNAP_DISTANCE_M snap.
 */
export class CorrectionSmoother {
  readonly offset: V3 = { x: 0, y: 0, z: 0 };
  private readonly tau = RECONCILE_SMOOTH_MS / 1000 / 3;

  add(r: ReconcileResult): void {
    const o = this.offset;
    const nx = o.x + r.error.x,
      ny = o.y + r.error.y,
      nz = o.z + r.error.z;
    if (r.snapped || Math.hypot(nx, ny, nz) > RECONCILE_SNAP_DISTANCE_M) this.clear();
    else {
      o.x = nx;
      o.y = ny;
      o.z = nz;
    }
  }

  update(dt: number): void {
    const k = Math.exp(-dt / this.tau);
    this.offset.x *= k;
    this.offset.y *= k;
    this.offset.z *= k;
  }

  clear(): void {
    this.offset.x = this.offset.y = this.offset.z = 0;
  }
}
