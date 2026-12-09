// Procedural sound synthesis: every sound is rendered once, in code, into a mono Float32Array at
// startup (no audio files, nothing to license). Recipes are layered noise bursts through one-pole
// filters, exponential envelopes and pitch-swept sine thumps. Deterministic (seeded), pure, and
// cheap: the whole set is about 4 s of samples.
import type { WeaponId } from '@game/shared';
import type { LoopId, SoundId } from './logic';

/** Small seeded PRNG (mulberry32), so every build of the sounds is identical. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function noise(n: number, seed: number): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = r() * 2 - 1;
  return out;
}

const coef = (hz: number, sr: number) => 1 - Math.exp((-2 * Math.PI * hz) / sr);

/** One-pole low-pass, in place. */
function lowpass(x: Float32Array, hz: number, sr: number, passes = 1): Float32Array {
  const a = coef(hz, sr);
  for (let p = 0; p < passes; p++) {
    let y = 0;
    for (let i = 0; i < x.length; i++) {
      y += a * (x[i]! - y);
      x[i] = y;
    }
  }
  return x;
}

/** One-pole high-pass, in place. */
function highpass(x: Float32Array, hz: number, sr: number): Float32Array {
  const a = coef(hz, sr);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y += a * (x[i]! - y);
    x[i] = x[i]! - y;
  }
  return x;
}

/** Band-pass as high-pass then low-pass. */
const bandpass = (x: Float32Array, lo: number, hi: number, sr: number) =>
  lowpass(highpass(x, lo, sr), hi, sr, 2);

/** Scales so the peak is `peak` and fades the last few ms out (no click at the end). */
function finish(x: Float32Array, peak: number, sr: number): Float32Array {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]!));
  const k = m > 0 ? peak / m : 0;
  const fade = Math.min(x.length, Math.round(0.005 * sr));
  for (let i = 0; i < x.length; i++) {
    const f = i >= x.length - fade ? (x.length - i) / fade : 1;
    x[i] = x[i]! * k * f;
  }
  return x;
}

/** Adds `src` × gain × exp(-t/tau) (after `delay` s, with a short attack) into `out`. */
function addDecay(
  out: Float32Array,
  src: Float32Array,
  sr: number,
  gain: number,
  tau: number,
  delay = 0,
  attack = 0.0008,
): void {
  const d = Math.round(delay * sr);
  for (let i = d; i < out.length && i - d < src.length; i++) {
    const t = (i - d) / sr;
    const env = Math.min(1, t / attack) * Math.exp(-t / tau);
    out[i] = out[i]! + src[i - d]! * gain * env;
  }
}

/** Adds a sine whose pitch sweeps from f0 down to f1 (time constant `sweep`), decaying with `tau`. */
function addThump(
  out: Float32Array,
  sr: number,
  gain: number,
  f0: number,
  f1: number,
  sweep: number,
  tau: number,
  delay = 0,
): void {
  let ph = 0;
  const d = Math.round(delay * sr);
  for (let i = d; i < out.length; i++) {
    const t = (i - d) / sr;
    const f = f1 + (f0 - f1) * Math.exp(-t / sweep);
    ph += (2 * Math.PI * f) / sr;
    out[i] = out[i]! + Math.sin(ph) * gain * Math.min(1, t / 0.001) * Math.exp(-t / tau);
  }
}

/** Gentle saturation (tanh) for weight without hard clipping. */
function drive(x: Float32Array, amount: number): Float32Array {
  const k = Math.tanh(amount);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i]! * amount) / k;
  return x;
}

interface GunRecipe {
  dur: number;
  /** Sharp high-passed crack (the supersonic snap / mechanism). */
  crack: { hp: number; gain: number; tau: number };
  /** Mid-band blast body. */
  body: { lp: number; gain: number; tau: number };
  /** Low pitch-swept thump. */
  thump: { f0: number; f1: number; gain: number; tau: number };
  /** Long low rumble (distant echo). */
  tail: { lp: number; gain: number; tau: number };
  drive: number;
  peak: number;
}

/**
 * Per-gun recipes: sniper heavy crack, shotgun boom, SMG light and fast, AR mid, pistol pop,
 * rocket launch whoosh, revolver magnum boom.
 */
export const GUN_RECIPES: Record<WeaponId, GunRecipe> = {
  sniper: {
    dur: 1.3,
    crack: { hp: 2500, gain: 1.1, tau: 0.006 },
    body: { lp: 1800, gain: 1, tau: 0.06 },
    thump: { f0: 140, f1: 42, gain: 0.9, tau: 0.12 },
    tail: { lp: 420, gain: 0.45, tau: 0.38 },
    drive: 2.2,
    peak: 0.95,
  },
  ar: {
    dur: 0.55,
    crack: { hp: 2200, gain: 0.8, tau: 0.004 },
    body: { lp: 2000, gain: 0.9, tau: 0.035 },
    thump: { f0: 170, f1: 70, gain: 0.6, tau: 0.05 },
    tail: { lp: 600, gain: 0.25, tau: 0.15 },
    drive: 1.8,
    peak: 0.9,
  },
  smg: {
    dur: 0.35,
    crack: { hp: 3000, gain: 0.75, tau: 0.003 },
    body: { lp: 2800, gain: 0.8, tau: 0.022 },
    thump: { f0: 220, f1: 110, gain: 0.4, tau: 0.03 },
    tail: { lp: 900, gain: 0.15, tau: 0.08 },
    drive: 1.6,
    peak: 0.85,
  },
  pistol: {
    dur: 0.4,
    crack: { hp: 1800, gain: 0.9, tau: 0.004 },
    body: { lp: 1500, gain: 0.8, tau: 0.03 },
    thump: { f0: 260, f1: 120, gain: 0.45, tau: 0.035 },
    tail: { lp: 700, gain: 0.15, tau: 0.1 },
    drive: 1.5,
    peak: 0.85,
  },
  shotgun: {
    dur: 1.0,
    crack: { hp: 1500, gain: 0.6, tau: 0.008 },
    body: { lp: 900, gain: 1.2, tau: 0.08 },
    thump: { f0: 110, f1: 38, gain: 1.1, tau: 0.14 },
    tail: { lp: 350, gain: 0.5, tau: 0.3 },
    drive: 2.5,
    peak: 0.98,
  },
  // Rocket launch: a soft pop, a deep thump and a long bright hiss of the motor leaving the tube.
  rocket: {
    dur: 1.2,
    crack: { hp: 900, gain: 0.5, tau: 0.012 },
    body: { lp: 3800, gain: 1.1, tau: 0.32 },
    thump: { f0: 95, f1: 30, gain: 1.25, tau: 0.2 },
    tail: { lp: 320, gain: 0.6, tau: 0.45 },
    drive: 2.4,
    peak: 1,
  },
  // Flamethrower ignition: a soft low "whump" of gas catching, no crack (the roar is a loop).
  flamethrower: {
    dur: 0.6,
    crack: { hp: 600, gain: 0.15, tau: 0.01 },
    body: { lp: 1200, gain: 0.9, tau: 0.14 },
    thump: { f0: 85, f1: 38, gain: 0.9, tau: 0.12 },
    tail: { lp: 300, gain: 0.35, tau: 0.18 },
    drive: 1.6,
    peak: 0.8,
  },
  // Revolver (s17): a magnum. Sharper crack and a much deeper, longer boom than the pistol, with a
  // rolling tail; between the pistol and the sniper.
  revolver: {
    dur: 0.85,
    crack: { hp: 2000, gain: 1.05, tau: 0.005 },
    body: { lp: 1300, gain: 1.05, tau: 0.05 },
    thump: { f0: 160, f1: 48, gain: 0.95, tau: 0.09 },
    tail: { lp: 480, gain: 0.4, tau: 0.24 },
    drive: 2.3,
    peak: 0.95,
  },
};

export function synthGun(weapon: WeaponId, sr: number, seed = 1): Float32Array {
  const r = GUN_RECIPES[weapon];
  const n = Math.round(r.dur * sr);
  const out = new Float32Array(n);
  addDecay(out, highpass(noise(n, seed), r.crack.hp, sr), sr, r.crack.gain, r.crack.tau);
  addDecay(out, lowpass(noise(n, seed + 1), r.body.lp, sr, 2), sr, r.body.gain * 2, r.body.tau);
  addThump(out, sr, r.thump.gain, r.thump.f0, r.thump.f1, 0.02, r.thump.tau);
  addDecay(
    out,
    lowpass(noise(n, seed + 2), r.tail.lp, sr, 2),
    sr,
    r.tail.gain * 4,
    r.tail.tau,
    0.01,
    0.02,
  );
  return finish(drive(out, r.drive), r.peak, sr);
}

/** A boot on hard ground: low thud plus a short gritty scuff. Variants differ by seed and tone. */
export function synthStep(variant: number, sr: number): Float32Array {
  const n = Math.round(0.16 * sr);
  const out = new Float32Array(n);
  const tone = 1 + (variant - 1.5) * 0.08;
  addDecay(out, lowpass(noise(n, 100 + variant), 260 * tone, sr, 2), sr, 6, 0.025);
  addThump(out, sr, 0.35, 120 * tone, 70, 0.01, 0.03);
  addDecay(out, bandpass(noise(n, 200 + variant), 1800, 5000, sr), sr, 1.2, 0.018, 0.012, 0.004);
  return finish(out, 0.8, sr);
}

/** Landing: heavy body thump plus a rattle of gear. */
export function synthLand(sr: number): Float32Array {
  const n = Math.round(0.3 * sr);
  const out = new Float32Array(n);
  addDecay(out, lowpass(noise(n, 300), 180, sr, 2), sr, 10, 0.06);
  addThump(out, sr, 0.8, 95, 50, 0.02, 0.07);
  addDecay(out, bandpass(noise(n, 301), 2500, 7000, sr), sr, 0.6, 0.04, 0.015, 0.005);
  return finish(drive(out, 1.4), 0.9, sr);
}

/** A sharp metallic click (with a small ring at `ringHz`). */
function addClick(out: Float32Array, sr: number, at: number, gain: number, ringHz: number): void {
  const n = Math.round(0.03 * sr);
  addDecay(out, highpass(noise(n, Math.round(at * 1e4) + ringHz), 3000, sr), sr, gain, 0.003, at);
  const d = Math.round(at * sr);
  for (let i = 0; i < n * 2 && d + i < out.length; i++) {
    const t = i / sr;
    const ring =
      Math.sin(2 * Math.PI * ringHz * t) + 0.6 * Math.sin(2 * Math.PI * ringHz * 1.53 * t);
    out[d + i] = out[d + i]! + ring * gain * 0.15 * Math.exp(-t / 0.012);
  }
}

/** Metal sliding on metal over `len` s from `at`. */
function addScrape(out: Float32Array, sr: number, at: number, len: number, gain: number): void {
  const n = Math.round(len * sr);
  const src = bandpass(noise(n, Math.round(len * 1e4)), 1200, 4000, sr);
  const d = Math.round(at * sr);
  for (let i = 0; i < n && d + i < out.length; i++) {
    const t = i / n;
    out[d + i] = out[d + i]! + src[i]! * gain * Math.sin(Math.PI * t) ** 2;
  }
}

/** Reload parts. */
export function synthMechanical(kind: 'magOut' | 'magIn' | 'rack' | 'shell', sr: number) {
  const n = Math.round(0.2 * sr);
  const out = new Float32Array(n);
  switch (kind) {
    case 'magOut':
      addClick(out, sr, 0, 0.8, 2100);
      addScrape(out, sr, 0.01, 0.07, 0.5);
      break;
    case 'magIn':
      addScrape(out, sr, 0, 0.04, 0.4);
      addClick(out, sr, 0.04, 1, 2600);
      addClick(out, sr, 0.062, 0.6, 3100);
      break;
    case 'rack':
      addClick(out, sr, 0, 0.7, 1900);
      addScrape(out, sr, 0.005, 0.06, 0.6);
      addClick(out, sr, 0.075, 1, 2400);
      break;
    case 'shell':
      addScrape(out, sr, 0, 0.05, 0.3);
      addClick(out, sr, 0.045, 0.7, 1500);
      break;
  }
  return finish(out, 0.8, sr);
}

/** Melee swing: band-limited noise whose brightness rises and falls with the swing. */
export function synthWhoosh(sr: number): Float32Array {
  const dur = 0.3;
  const n = Math.round(dur * sr);
  const src = noise(n, 400);
  const out = new Float32Array(n);
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const env = Math.sin(Math.PI * t) ** 2;
    const a = coef(300 + 2200 * env, sr);
    y1 += a * (src[i]! - y1);
    y2 += a * (y1 - y2);
    out[i] = (y1 - y2 * 0.7) * env;
  }
  return finish(out, 0.7, sr);
}

/**
 * Slide: a 0.45 s scrape of band-passed noise with a gritty flutter, fast attack and a long fade
 * (cloth and boots on the ground), brightest at the start.
 */
export function synthSlide(sr: number): Float32Array {
  const dur = 0.45;
  const n = Math.round(dur * sr);
  const grit = rng(500);
  const src = bandpass(noise(n, 501), 350, 2600, sr);
  const hiss = bandpass(noise(n, 502), 2500, 6000, sr);
  const out = new Float32Array(n);
  let flutter = 1;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (i % Math.round(sr * 0.012) === 0) flutter = 0.55 + 0.45 * grit();
    const env = Math.min(1, t / 0.02) * Math.exp(-t / 0.2);
    out[i] = (src[i]! * flutter + hiss[i]! * 0.35 * Math.exp(-t / 0.12)) * env;
  }
  return finish(out, 0.6, sr);
}

/** Health pack (D169): two quick rising sine notes, soft attack. Own player only. */
export function synthHeal(sr: number): Float32Array {
  const dur = 0.3;
  const n = Math.round(dur * sr);
  const out = new Float32Array(n);
  const notes: [number, number][] = [
    [0, 880],
    [0.09, 1318.5],
  ];
  for (const [at, hz] of notes)
    for (let i = Math.round(at * sr); i < n; i++) {
      const t = i / sr - at;
      const env = Math.min(1, t / 0.008) * Math.exp(-t / 0.09);
      out[i]! += (Math.sin(2 * Math.PI * hz * t) + 0.3 * Math.sin(4 * Math.PI * hz * t)) * env;
    }
  return finish(out, 0.6, sr);
}

/** Throw (v11): a short, bright swish, quicker than the melee whoosh. */
export function synthThrow(sr: number): Float32Array {
  const dur = 0.18;
  const n = Math.round(dur * sr);
  const src = noise(n, 600);
  const out = new Float32Array(n);
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const env = Math.sin(Math.PI * Math.min(1, t * 1.4)) ** 2 * (1 - t);
    const a = coef(700 + 3800 * env, sr);
    y1 += a * (src[i]! - y1);
    y2 += a * (y1 - y2);
    out[i] = (y1 - y2 * 0.6) * env;
  }
  return finish(out, 0.6, sr);
}

/** Sticky grenade sticking: a dull thunk, then a short high beep (it's armed). */
export function synthStick(sr: number): Float32Array {
  const dur = 0.32;
  const n = Math.round(dur * sr);
  const out = new Float32Array(n);
  addDecay(out, lowpass(noise(n, 700), 500, sr, 2), sr, 5, 0.03);
  addThump(out, sr, 0.9, 180, 90, 0.01, 0.05);
  const at = 0.14;
  for (let i = Math.round(at * sr); i < n; i++) {
    const t = i / sr - at;
    if (t > 0.09) break;
    const env = Math.min(1, t / 0.004) * Math.min(1, (0.09 - t) / 0.01);
    out[i]! += Math.sin(2 * Math.PI * 2400 * t) * 0.35 * env;
  }
  return finish(out, 0.7, sr);
}

/** Grenade explosion: a hard crack, a deep pitch-dropping boom and a long rumbling tail. */
export function synthExplosion(sr: number): Float32Array {
  const dur = 1.1;
  const n = Math.round(dur * sr);
  const out = new Float32Array(n);
  addDecay(out, highpass(noise(n, 800), 1500, sr), sr, 1.2, 0.012);
  addDecay(out, lowpass(noise(n, 801), 900, sr, 2), sr, 5, 0.12);
  addThump(out, sr, 1.6, 120, 32, 0.08, 0.35);
  addDecay(out, lowpass(noise(n, 802), 220, sr, 2), sr, 9, 0.45, 0.03, 0.05);
  drive(out, 2.2);
  return finish(out, 0.95, sr);
}

/** Knife hit: a short wet thud with a little tick of the blade. */
export function synthKnifeHit(sr: number): Float32Array {
  const dur = 0.2;
  const n = Math.round(dur * sr);
  const out = new Float32Array(n);
  addDecay(out, lowpass(noise(n, 900), 350, sr, 2), sr, 8, 0.03);
  addThump(out, sr, 0.8, 140, 70, 0.012, 0.04);
  addDecay(out, bandpass(noise(n, 901), 2500, 7000, sr), sr, 0.5, 0.006);
  return finish(out, 0.7, sr);
}

/**
 * Jetpack ignition (s18): the short pop and gas burst when thrust starts (0.2 s). The thrust itself
 * is the `jet` loop, held while thrust is on.
 */
export function synthJet(sr: number): Float32Array {
  const dur = 0.2;
  const n = Math.round(dur * sr);
  const out = new Float32Array(n);
  addDecay(out, bandpass(noise(n, 1201), 900, 4800, sr), sr, 0.9, 0.06, 0, 0.004);
  addDecay(out, lowpass(noise(n, 1200), 260, sr, 2), sr, 6, 0.07, 0, 0.004);
  addThump(out, sr, 0.6, 130, 60, 0.004, 0.05);
  drive(out, 1.2);
  return finish(out, 0.7, sr);
}

/**
 * Jetpack thrust (s18), a seamless 1 s loop held while thrust is on: a low roar under a broadband
 * hiss with a fast flutter. Same seam trick as the flame loop (overhang cross-faded into the start).
 */
export function synthJetLoop(sr: number): Float32Array {
  const n = Math.round(1.0 * sr);
  const fade = Math.round(0.1 * sr);
  const m = n + fade;
  const roar = lowpass(noise(m, 1210), 260, sr, 2);
  const hiss = bandpass(noise(m, 1211), 900, 4800, sr);
  const raw = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    // Flutter: periods that divide the loop length, so they match at the seam.
    const t = (i % n) / n;
    const flutter =
      1 + 0.12 * Math.sin(2 * Math.PI * 37 * t) + 0.08 * Math.sin(2 * Math.PI * 11 * t);
    raw[i] = (roar[i]! * 7 + hiss[i]! * 0.8) * flutter;
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = raw[i]!;
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    out[i] = raw[i]! * w + raw[n + i]! * (1 - w);
  }
  drive(out, 1.2);
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]!));
  const k = peak > 0 ? 0.7 / peak : 0;
  for (let i = 0; i < n; i++) out[i] = out[i]! * k;
  return out;
}

/** Renders every sound at sample rate `sr`. */
export function synthAll(sr: number): Record<SoundId, Float32Array> {
  return {
    shot_sniper: synthGun('sniper', sr, 11),
    shot_ar: synthGun('ar', sr, 21),
    shot_smg: synthGun('smg', sr, 31),
    shot_pistol: synthGun('pistol', sr, 41),
    shot_shotgun: synthGun('shotgun', sr, 51),
    shot_rocket: synthGun('rocket', sr, 61),
    shot_flamethrower: synthGun('flamethrower', sr, 71),
    shot_revolver: synthGun('revolver', sr, 81),
    step0: synthStep(0, sr),
    step1: synthStep(1, sr),
    step2: synthStep(2, sr),
    step3: synthStep(3, sr),
    land: synthLand(sr),
    magOut: synthMechanical('magOut', sr),
    magIn: synthMechanical('magIn', sr),
    rack: synthMechanical('rack', sr),
    shell: synthMechanical('shell', sr),
    whoosh: synthWhoosh(sr),
    slide: synthSlide(sr),
    heal: synthHeal(sr),
    throw: synthThrow(sr),
    stick: synthStick(sr),
    explosion: synthExplosion(sr),
    knifeHit: synthKnifeHit(sr),
    jet: synthJet(sr),
  };
}

/**
 * Flamethrower roar (s15), a seamless loop: a low rumble of burning gas, a softer hiss on top and
 * sparse crackles, with a slow surge. Rendered a little longer than the loop and the overhang
 * cross-faded into the start, so the last sample runs into the first with no click.
 */
export function synthFlameLoop(sr: number): Float32Array {
  const n = Math.round(1.6 * sr);
  const fade = Math.round(0.12 * sr);
  const m = n + fade;
  const raw = new Float32Array(m);
  const rumble = lowpass(noise(m, 1100), 420, sr, 2);
  const hiss = bandpass(noise(m, 1101), 1400, 5200, sr);
  const r = rng(1102);
  for (let i = 0; i < m; i++) {
    // Surge: two slow wobbles whose periods divide the loop length, so they match at the seam.
    const t = (i % n) / n;
    const surge = 1 + 0.18 * Math.sin(2 * Math.PI * 3 * t) + 0.1 * Math.sin(2 * Math.PI * 7 * t);
    raw[i] = (rumble[i]! * 9 + hiss[i]! * 0.9) * surge;
  }
  // Crackles: short decaying ticks of high noise.
  const tick = highpass(noise(Math.round(0.006 * sr), 1103), 2500, sr);
  for (let c = 0; c < 26; c++) {
    const at = Math.floor(r() * (m - tick.length));
    const g = 0.4 + r() * 0.6;
    for (let k = 0; k < tick.length; k++)
      raw[at + k] = raw[at + k]! + tick[k]! * g * Math.exp(-k / (0.0015 * sr));
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = raw[i]!;
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    out[i] = raw[i]! * w + raw[n + i]! * (1 - w);
  }
  drive(out, 1.4);
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]!));
  const k = peak > 0 ? 0.8 / peak : 0;
  for (let i = 0; i < n; i++) out[i] = out[i]! * k;
  return out;
}

/** Renders every looping sound at sample rate `sr`. */
export function synthLoops(sr: number): Record<LoopId, Float32Array> {
  return { flame: synthFlameLoop(sr), jet: synthJetLoop(sr) };
}
