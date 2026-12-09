// Pure sound logic (no Web Audio): footstep cadence and loudness, reload cue timing, edge detection
// on interpolated snapshots, distance attenuation and the voice limiter. Everything here is
// deterministic and unit-tested; `engine.ts` and `gameAudio.ts` turn the results into sound.
import type { PlayerId, V3, WeaponId } from '@game/shared';

// ---------------------------------------------------------------------------------------------
// Footsteps
// ---------------------------------------------------------------------------------------------

/** What footsteps need to know about a mover (local predicted state or an interpolated remote). */
export interface MoverState {
  /** Horizontal speed (m/s). */
  speed: number;
  grounded: boolean;
  crouching: boolean;
  sprinting: boolean;
  /** Aiming down sights (walking while aimed is silent). */
  ads: boolean;
  onLadder?: boolean;
  /** Sliding (own: PlayerState.slideTicks > 0; remote: inferred, see `remoteMover`). No steps. */
  sliding?: boolean;
  /** Vertical velocity (m/s), for landings. */
  vy: number;
}

export interface StepProfile {
  /** Meters travelled per footstep: cadence = speed / strideM steps per second. */
  strideM: number;
  /** Gain at the source (0..1). */
  gain: number;
  /** Audible range (m): the panner fades linearly to silence here. */
  rangeM: number;
}

/** Footstep tuning (post-v1 audio plan in doc 11: ~20 m sprinting, ~12 m running). */
export const FOOTSTEP = {
  /** Below this horizontal speed nobody makes steps (stopping, shuffling). */
  minSpeed: 1.2,
  sprint: { strideM: 2.3, gain: 1, rangeM: 20 },
  run: { strideM: 1.9, gain: 0.55, rangeM: 12 },
  crouch: { strideM: 1.1, gain: 0.12, rangeM: 5 },
  /** A landing makes a thump when the fall speed was at least this (m/s); a step-down doesn't. */
  landMinSpeed: 4,
  landRangeM: 16,
  /** Remote players have no grounded flag on the wire: |vy| below this counts as grounded. */
  remoteGroundedVy: 0.5,
  /** Phase a fresh walk starts at, so the first step comes a little after starting to move. */
  startPhase: 0.6,
} as const;

/**
 * Jetpack (s18): an ignition pop (`jet`) and the held thrust loop (`jet` loop) while thrust is on;
 * the loop fades out when it stops. Ours from prediction, others' from their `jetting` bit
 * (rising edge starts, falling edge stops), positional from `refM`.
 */
export const JET_AUDIO = { localGain: 0.4, remoteGain: 0.85, refM: 4 } as const;

/** Slide scrape: played once when a slide starts (no wire bit: remote slides are inferred). */
export const SLIDE_AUDIO = {
  gain: 0.8,
  rangeM: 16,
  /**
   * A remote player counts as sliding when crouched, grounded and faster than this (m/s): crouch-walk
   * tops out at 2.9 m/s, and a slide starts above 7.8 m/s and ends at 2.75.
   */
  remoteMinSpeed: 4.5,
} as const;

/** How a mover's steps sound right now, or null when they make none. */
export function stepProfile(m: MoverState): StepProfile | null {
  if (!m.grounded || m.onLadder || m.sliding || m.speed < FOOTSTEP.minSpeed) return null;
  if (m.crouching) return FOOTSTEP.crouch;
  if (m.sprinting) return FOOTSTEP.sprint;
  if (m.ads) return null; // walking aimed is silent
  return FOOTSTEP.run;
}

export interface StepEvents {
  /** A footstep this frame. */
  step: StepProfile | null;
  /** A landing this frame: gain 0..1 from the fall speed. */
  land: number | null;
  /** A slide started this frame. */
  slide: boolean;
}

/**
 * Turns a mover's state, sampled once per frame, into footsteps and landings. Cadence comes from the
 * horizontal speed (a phase advances by distance / stride); a landing resets the phase, so the next
 * step comes a full stride later.
 */
export class FootstepTracker {
  private phase: number = FOOTSTEP.startPhase;
  private airborne = false;
  private fallSpeed = 0;
  private sliding = false;

  update(dt: number, m: MoverState): StepEvents {
    const sliding = m.sliding === true && m.grounded;
    const out: StepEvents = { step: null, land: null, slide: sliding && !this.sliding };
    this.sliding = sliding;
    if (!m.grounded) {
      this.airborne = true;
      this.fallSpeed = Math.max(this.fallSpeed, -m.vy);
      return out;
    }
    if (this.airborne) {
      this.airborne = false;
      const v = this.fallSpeed;
      this.fallSpeed = 0;
      if (v >= FOOTSTEP.landMinSpeed) {
        out.land = Math.min(1, Math.max(0.3, (v - FOOTSTEP.landMinSpeed) / 8 + 0.3));
        if (m.crouching) out.land *= 0.5;
        this.phase = 0;
        return out;
      }
    }
    const p = stepProfile(m);
    if (!p) {
      this.phase = FOOTSTEP.startPhase;
      return out;
    }
    this.phase += (m.speed * Math.min(dt, 0.25)) / p.strideM;
    if (this.phase >= 1) {
      this.phase = Math.min(this.phase - 1, 0.99);
      out.step = p;
    }
    return out;
  }

  reset(): void {
    this.phase = FOOTSTEP.startPhase;
    this.airborne = false;
    this.fallSpeed = 0;
    this.sliding = false;
  }
}

/** A remote player's footstep input from its interpolated snapshot state. */
export function remoteMover(p: {
  vel: V3;
  crouching: boolean;
  sprinting: boolean;
  ads: boolean;
  onLadder: boolean;
}): MoverState {
  const speed = Math.hypot(p.vel.x, p.vel.z);
  const grounded = p.onLadder || Math.abs(p.vel.y) < FOOTSTEP.remoteGroundedVy;
  return {
    speed,
    grounded,
    sliding: p.crouching && grounded && !p.onLadder && speed > SLIDE_AUDIO.remoteMinSpeed,
    crouching: p.crouching,
    sprinting: p.sprinting,
    ads: p.ads,
    onLadder: p.onLadder,
    vy: p.vel.y,
  };
}

// ---------------------------------------------------------------------------------------------
// Sounds, guns and reloads
// ---------------------------------------------------------------------------------------------

export const SOUND_IDS = [
  'shot_sniper',
  'shot_ar',
  'shot_smg',
  'shot_pistol',
  'shot_shotgun',
  'shot_rocket',
  'shot_flamethrower',
  'shot_revolver',
  'step0',
  'step1',
  'step2',
  'step3',
  'land',
  'magOut',
  'magIn',
  'rack',
  'shell',
  'whoosh',
  'slide',
  'heal',
  'throw',
  'stick',
  'explosion',
  'knifeHit',
  'jet',
] as const;
export type SoundId = (typeof SOUND_IDS)[number];

/**
 * Looping sounds (s15): rendered so the end runs straight into the start, played on a looping
 * source until stopped. Kept apart from SOUND_IDS (one-shots end in silence; a loop never does).
 */
export const LOOP_IDS = ['flame', 'jet'] as const;
export type LoopId = (typeof LOOP_IDS)[number];

/** Flamethrower roar (s15): gain of our own loop, a remote one's loudness and audible range. `maxLoops` caps all loops at once (flame + jet; s18: 6 -> 8). */
export const FLAME_AUDIO = { localGain: 0.5, remoteGain: 0.8, refM: 4, maxLoops: 8 } as const;

export const STEP_SOUNDS: readonly SoundId[] = ['step0', 'step1', 'step2', 'step3'];

export function shotSound(weapon: WeaponId): SoundId {
  return `shot_${weapon}`;
}

/** Per-gun loudness: gain at the source and the panner's reference distance (inverse model). */
export const GUN_AUDIO: Record<WeaponId, { gain: number; refM: number }> = {
  sniper: { gain: 1, refM: 8 },
  ar: { gain: 0.8, refM: 5 },
  smg: { gain: 0.65, refM: 4 },
  pistol: { gain: 0.65, refM: 4 },
  shotgun: { gain: 1, refM: 7 },
  // Rocket launch: the loudest gun (heard further than the shotgun), still below an explosion.
  rocket: { gain: 1, refM: 9 },
  // Flamethrower ignition (the roar itself is the `flame` loop).
  flamethrower: { gain: 0.75, refM: 5 },
  // Revolver (s17): a heavy magnum crack, near the sniper, far louder than the pistol.
  revolver: { gain: 0.95, refM: 7 },
};

/** Remote reload clicks carry this far (m). */
export const RELOAD_RANGE_M = 10;
export const MELEE_RANGE_M = 10;

/** Throwables (v11): how far the whoosh, the grenade stick + beep and a knife hit carry (m). */
export const THROW_RANGE_M = 15;
export const STICK_RANGE_M = 20;
export const KNIFE_HIT_RANGE_M = 15;
/** Explosion: inverse falloff from this reference distance (louder than any gun). */
export const EXPLOSION_REF_M = 10;

export interface Cue {
  /** Seconds after the reload starts. */
  at: number;
  sound: SoundId;
  gain: number;
  rate: number;
}

/**
 * The mechanical clicks of a reload, spread over the gun's reload time: mag out, mag in, then the
 * charging handle / slide / bolt just before the reload ends. The shotgun breaks open, takes two
 * shells and snaps shut; the sniper works the bolt around the mag change.
 */
export function reloadCues(weapon: WeaponId, reloadSec: number): Cue[] {
  const r = Math.max(0.3, reloadSec);
  const end = r - 0.12;
  switch (weapon) {
    case 'shotgun':
      return [
        { at: 0.08 * r, sound: 'magOut', gain: 0.8, rate: 0.75 },
        { at: 0.4 * r, sound: 'shell', gain: 0.7, rate: 1 },
        { at: 0.58 * r, sound: 'shell', gain: 0.7, rate: 1.06 },
        { at: Math.max(0.72 * r, end), sound: 'rack', gain: 1, rate: 0.7 },
      ];
    case 'rocket':
      // A rocket slid into the tube, then the latch.
      return [
        { at: 0.12 * r, sound: 'magOut', gain: 0.8, rate: 0.7 },
        { at: 0.55 * r, sound: 'magIn', gain: 1, rate: 0.6 },
        { at: Math.max(0.75 * r, end), sound: 'rack', gain: 1, rate: 0.6 },
      ];
    case 'sniper':
      return [
        { at: 0.08 * r, sound: 'rack', gain: 0.7, rate: 0.85 },
        { at: 0.3 * r, sound: 'magOut', gain: 0.8, rate: 1 },
        { at: 0.62 * r, sound: 'magIn', gain: 0.9, rate: 0.95 },
        { at: Math.max(0.75 * r, end), sound: 'rack', gain: 1, rate: 0.85 },
      ];
    case 'revolver':
      // s17: the cylinder swings out, the empties drop, rounds go in, the cylinder snaps shut.
      return [
        { at: 0.06 * r, sound: 'magOut', gain: 0.7, rate: 1.4 },
        { at: 0.2 * r, sound: 'shell', gain: 0.6, rate: 1.3 },
        { at: 0.45 * r, sound: 'shell', gain: 0.6, rate: 1.4 },
        { at: 0.6 * r, sound: 'shell', gain: 0.6, rate: 1.45 },
        { at: Math.max(0.8 * r, end), sound: 'rack', gain: 0.8, rate: 1.5 },
      ];
    case 'pistol':
      return [
        { at: 0.12 * r, sound: 'magOut', gain: 0.7, rate: 1.25 },
        { at: 0.55 * r, sound: 'magIn', gain: 0.8, rate: 1.25 },
        { at: Math.max(0.7 * r, end), sound: 'rack', gain: 0.8, rate: 1.35 },
      ];
    default:
      return [
        { at: 0.12 * r, sound: 'magOut', gain: 0.8, rate: weapon === 'smg' ? 1.12 : 1 },
        { at: 0.55 * r, sound: 'magIn', gain: 0.9, rate: weapon === 'smg' ? 1.12 : 1 },
        { at: Math.max(0.7 * r, end), sound: 'rack', gain: 1, rate: weapon === 'smg' ? 1.15 : 1 },
      ];
  }
}

// ---------------------------------------------------------------------------------------------
// Snapshot edges
// ---------------------------------------------------------------------------------------------

export interface ReloadEdgeInput {
  id: PlayerId;
  alive: boolean;
  reloading: boolean;
  weapon: WeaponId;
}

/**
 * Rising and falling edges of each remote player's `reloading` flag across interpolated frames.
 * A player seen for the first time already reloading doesn't count (we joined mid-reload); dying
 * or leaving ends a reload.
 */
export class ReloadEdges {
  private readonly prev = new Map<PlayerId, boolean>();

  update(players: readonly ReloadEdgeInput[]): {
    started: ReloadEdgeInput[];
    stopped: PlayerId[];
  } {
    const started: ReloadEdgeInput[] = [];
    const stopped: PlayerId[] = [];
    const seen = new Set<PlayerId>();
    for (const p of players) {
      seen.add(p.id);
      const now = p.alive && p.reloading;
      const was = this.prev.get(p.id);
      if (was === false && now) started.push(p);
      if (was === true && !now) stopped.push(p.id);
      this.prev.set(p.id, now);
    }
    for (const [id, was] of this.prev) {
      if (seen.has(id)) continue;
      if (was) stopped.push(id);
      this.prev.delete(id);
    }
    return { started, stopped };
  }

  clear(): void {
    this.prev.clear();
  }
}

// ---------------------------------------------------------------------------------------------
// Distance and voices
// ---------------------------------------------------------------------------------------------

/** How a positional sound fades with distance (mirrors Web Audio's PannerNode models). */
export type Falloff = { model: 'linear'; maxM: number } | { model: 'inverse'; refM: number };

/** Gunshots stop being played at all past this distance (m). */
export const MAX_AUDIBLE_M = 200;

/** The gain factor the panner will apply at distance `d` (refDistance 1 for the linear model). */
export function attenuation(f: Falloff, d: number): number {
  if (f.model === 'linear') {
    if (d >= f.maxM) return 0;
    return 1 - Math.max(0, d - 1) / Math.max(1e-6, f.maxM - 1);
  }
  if (d > MAX_AUDIBLE_M) return 0;
  return f.refM / (f.refM + Math.max(0, d - f.refM));
}

export function distance(a: V3, b: V3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Below this gain at the listener a positional sound isn't played (saves a voice). */
export const MIN_AUDIBLE_GAIN = 0.01;

/**
 * Fixed pool of voices. A new sound takes a free voice; with none free it steals the quietest
 * playing one (oldest first on a tie) if that one is no louder than the new sound, else it's dropped.
 */
export class VoiceLimiter {
  private readonly endsAt: number[];
  private readonly startedAt: number[];
  private readonly priority: number[];

  constructor(readonly size: number) {
    this.endsAt = new Array<number>(size).fill(-Infinity);
    this.startedAt = new Array<number>(size).fill(-Infinity);
    this.priority = new Array<number>(size).fill(0);
  }

  /** Voice index for a sound from `now` lasting `durSec`, or -1 if it should be dropped. */
  acquire(now: number, durSec: number, priority: number): number {
    let pick = -1;
    for (let i = 0; i < this.size; i++) {
      if (this.endsAt[i]! <= now) {
        pick = i;
        break;
      }
      if (
        pick < 0 ||
        this.priority[i]! < this.priority[pick]! ||
        (this.priority[i] === this.priority[pick] && this.startedAt[i]! < this.startedAt[pick]!)
      )
        pick = i;
    }
    if (pick < 0) return -1;
    if (this.endsAt[pick]! > now && this.priority[pick]! > priority) return -1;
    this.endsAt[pick] = now + durSec;
    this.startedAt[pick] = now;
    this.priority[pick] = priority;
    return pick;
  }

  release(i: number): void {
    if (i >= 0 && i < this.size) this.endsAt[i] = -Infinity;
  }

  /** Voices busy at `now`. */
  busy(now: number): number {
    return this.endsAt.filter((t) => t > now).length;
  }
}

/** Volume sliders in the settings screen (percent). */
export const VOLUME_RANGE = { min: 0, max: 100, step: 1 } as const;
export const DEFAULT_MASTER_VOLUME = 70;
export const DEFAULT_SFX_VOLUME = 70;

/** Makeup gain on the SFX bus, so the default sliders (70 % x 70 %) sit at a comfortable level. */
export const BUS_MAKEUP = 1.5;

/** Settings sliders (0..100 each) to the gain of the SFX bus. */
export function busGain(masterPct: number, sfxPct: number): number {
  const c = (v: number) => (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) / 100 : 0);
  return c(masterPct) * c(sfxPct) * BUS_MAKEUP;
}
