// The Web Audio side: one AudioContext (created and resumed on the first user gesture), the
// synthesized buffers, a master -> SFX bus with a limiter, and two fixed voice pools that are reused
// for every sound: positional voices (gain -> HRTF panner) for other players and plain voices for
// our own gun, steps and reloads. Buffer sources are one-shot by design in Web Audio, so each sound
// makes one; the gain and panner nodes are never recreated.
import type { V3 } from '@game/shared';
import { viewDir } from '@game/shared';
import { MIN_AUDIBLE_GAIN, SOUND_IDS, VoiceLimiter, attenuation, busGain, distance } from './logic';
import type { Falloff, SoundId } from './logic';
import { synthAll } from './synth';

/** Voices for positional (remote player) sounds. */
export const POSITIONAL_VOICES = 10;
/** Voices for our own sounds. */
export const LOCAL_VOICES = 6;

export interface PlayOptions {
  gain?: number;
  /** Playback rate (pitch and speed), e.g. 1 ± a little for variety. */
  rate?: number;
  /** Seconds from now. */
  delay?: number;
  /** World position: makes the sound positional. Omitted = non-positional (our own sounds). */
  pos?: V3;
  /** Distance model for a positional sound. Default: inverse, 3 m reference. */
  falloff?: Falloff;
}

/** A playing (or scheduled) sound. */
export interface SoundHandle {
  /** Stops it if it hasn't started yet; one already playing rings out. */
  cancelPending(): void;
}

interface Voice {
  gain: GainNode;
  panner: PannerNode | null;
  src: AudioBufferSourceNode | null;
}

type ContextFactory = () => AudioContext | null;

const defaultFactory: ContextFactory = () => {
  const Ctor =
    typeof window === 'undefined'
      ? undefined
      : (window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  return Ctor ? new Ctor({ latencyHint: 'interactive' }) : null;
};

function setParam(p: AudioParam | undefined, v: number): boolean {
  if (!p) return false;
  p.value = v;
  return true;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private buffers: Partial<Record<SoundId, AudioBuffer>> = {};
  private sfx: GainNode | null = null;
  private positional: Voice[] = [];
  private local: Voice[] = [];
  private readonly posLimiter = new VoiceLimiter(POSITIONAL_VOICES);
  private readonly localLimiter = new VoiceLimiter(LOCAL_VOICES);
  private listenerPos: V3 = { x: 0, y: 0, z: 0 };
  private volume = { master: 70, sfx: 70 };
  private failed = false;

  constructor(private readonly factory: ContextFactory = defaultFactory) {}

  /** True once the context exists and the sounds are rendered. */
  get ready(): boolean {
    return this.ctx !== null;
  }

  /**
   * Call from a user gesture (click, key, pointer lock): creates the context and the sounds the
   * first time, and resumes it whenever the browser suspended it.
   */
  unlock(): void {
    if (this.failed) return;
    if (!this.ctx) {
      try {
        const ctx = this.factory();
        if (!ctx) {
          this.failed = true;
          return;
        }
        this.build(ctx);
        this.ctx = ctx;
      } catch (err) {
        console.warn('audio unavailable', err);
        this.failed = true;
        return;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
  }

  private build(ctx: AudioContext): void {
    const sr = ctx.sampleRate;
    const data = synthAll(sr);
    for (const id of SOUND_IDS) {
      const d = data[id];
      const buf = ctx.createBuffer(1, d.length, sr);
      buf.getChannelData(0).set(d);
      this.buffers[id] = buf;
    }
    // Master gain -> soft limiter -> speakers, so a crowd of gunshots doesn't clip.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.15;
    limiter.connect(ctx.destination);
    const sfx = ctx.createGain();
    sfx.connect(limiter);
    this.sfx = sfx;
    this.applyVolume();
    for (let i = 0; i < POSITIONAL_VOICES; i++) {
      const gain = ctx.createGain();
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 3;
      panner.maxDistance = 10000;
      panner.rolloffFactor = 1;
      gain.connect(panner);
      panner.connect(sfx);
      this.positional.push({ gain, panner, src: null });
    }
    for (let i = 0; i < LOCAL_VOICES; i++) {
      const gain = ctx.createGain();
      gain.connect(sfx);
      this.local.push({ gain, panner: null, src: null });
    }
  }

  /** Master and SFX volume sliders, 0..100 each. */
  setVolumes(masterPct: number, sfxPct: number): void {
    this.volume = { master: masterPct, sfx: sfxPct };
    this.applyVolume();
  }

  private applyVolume(): void {
    if (this.sfx) this.sfx.gain.value = busGain(this.volume.master, this.volume.sfx);
  }

  /** The listener is the camera: eye position and view direction. */
  setListener(pos: V3, yaw: number, pitch: number): void {
    this.listenerPos = { x: pos.x, y: pos.y, z: pos.z };
    const l = this.ctx?.listener;
    if (!l) return;
    const f = viewDir(yaw, pitch);
    // Up is the camera's up: forward rotated 90° in pitch.
    const u = viewDir(yaw, pitch + Math.PI / 2);
    if (!setParam(l.positionX, pos.x)) {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z);
      return;
    }
    setParam(l.positionY, pos.y);
    setParam(l.positionZ, pos.z);
    setParam(l.forwardX, f.x);
    setParam(l.forwardY, f.y);
    setParam(l.forwardZ, f.z);
    setParam(l.upX, u.x);
    setParam(l.upY, u.y);
    setParam(l.upZ, u.z);
  }

  /** Plays a sound now (or after `delay`). Returns null if it was culled or dropped. */
  play(id: SoundId, o: PlayOptions = {}): SoundHandle | null {
    const ctx = this.ctx;
    const buf = this.buffers[id];
    if (!ctx || !buf || ctx.state !== 'running') return null;
    const gain = o.gain ?? 1;
    const rate = o.rate ?? 1;
    const delay = Math.max(0, o.delay ?? 0);
    const falloff: Falloff = o.falloff ?? { model: 'inverse', refM: 3 };
    // Loudness at the listener decides culling and who wins a voice.
    const heard = o.pos ? gain * attenuation(falloff, distance(o.pos, this.listenerPos)) : gain;
    if (o.pos && heard < MIN_AUDIBLE_GAIN) return null;
    const now = ctx.currentTime;
    const limiter = o.pos ? this.posLimiter : this.localLimiter;
    const pool = o.pos ? this.positional : this.local;
    const idx = limiter.acquire(now, delay + buf.duration / rate, heard);
    if (idx < 0) return null;
    const v = pool[idx]!;
    if (v.src) {
      try {
        v.src.stop();
      } catch {
        // never started or already stopped
      }
      v.src.disconnect();
      v.src = null;
    }
    v.gain.gain.value = gain;
    if (v.panner && o.pos) {
      const p = v.panner;
      if (falloff.model === 'linear') {
        p.distanceModel = 'linear';
        p.refDistance = 1;
        p.maxDistance = falloff.maxM;
      } else {
        p.distanceModel = 'inverse';
        p.refDistance = falloff.refM;
        p.maxDistance = 10000;
      }
      if (!setParam(p.positionX, o.pos.x)) p.setPosition(o.pos.x, o.pos.y, o.pos.z);
      else {
        setParam(p.positionY, o.pos.y);
        setParam(p.positionZ, o.pos.z);
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    src.connect(v.gain);
    const startAt = now + delay;
    src.start(startAt);
    src.onended = () => {
      if (v.src === src) {
        v.src = null;
        src.disconnect();
      }
    };
    v.src = src;
    return {
      cancelPending: () => {
        if (v.src !== src || ctx.currentTime >= startAt) return;
        try {
          src.stop();
        } catch {
          // already stopped
        }
        src.disconnect();
        v.src = null;
        limiter.release(idx);
      },
    };
  }

  dispose(): void {
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.buffers = {};
    this.positional = [];
    this.local = [];
    this.sfx = null;
  }
}

let shared: AudioEngine | null = null;

/** The one AudioEngine of the page (one AudioContext). */
export function getAudioEngine(): AudioEngine {
  shared ??= new AudioEngine();
  return shared;
}

/**
 * Unlocks audio on every user gesture (cheap after the first: only resumes a suspended context).
 * Returns a remover.
 */
export function installAudioUnlock(target: EventTarget, engine = getAudioEngine()): () => void {
  const onGesture = () => engine.unlock();
  const events = ['pointerdown', 'keydown', 'touchend'];
  for (const e of events) target.addEventListener(e, onGesture, { capture: true });
  return () => {
    for (const e of events) target.removeEventListener(e, onGesture, { capture: true });
  };
}
