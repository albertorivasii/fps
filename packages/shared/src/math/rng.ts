// Deterministic, seeded randomness shared by client and server (doc 03 "Deterministic spread").
// Everything here is pure 32-bit integer math, so results are bit-identical on every JS engine.

/** Final avalanche step of MurmurHash3 (fmix32). Maps any u32 to a well-mixed u32. */
export function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Seed for one shot: `seed = hash(playerId, shotIndex)`.
 * `salt` lets one shot draw several independent streams (e.g. 0 = spread, 1 = recoil wobble).
 * Returns an unsigned 32-bit integer.
 */
export function hash(playerId: number, shotIndex: number, salt = 0): number {
  let h = 0x9e3779b9 ^ Math.imul(salt >>> 0, 0x27d4eb2f);
  h = fmix32(h ^ (playerId >>> 0));
  h = fmix32(Math.imul(h, 0x01000193) ^ (shotIndex >>> 0));
  return h;
}

/** Maps a u32 to a float in [0, 1). */
export function toUnit(u32: number): number {
  return (u32 >>> 0) / 4294967296;
}

export interface Rng {
  /** Next float in [0, 1). */
  next(): number;
  /** Next float in [min, max). */
  range(min: number, max: number): number;
  /** Next u32. */
  nextU32(): number;
}

/** Mulberry32 generator. Small, fast, and deterministic from a u32 seed. */
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  const nextU32 = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const next = (): number => toUnit(nextU32());
  return { next, nextU32, range: (min, max) => min + (max - min) * next() };
}

/** Convenience: an RNG stream for one shot of one player. */
export function shotRng(playerId: number, shotIndex: number, salt = 0): Rng {
  return createRng(hash(playerId, shotIndex, salt));
}
