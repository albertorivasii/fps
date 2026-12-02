import { describe, expect, it } from 'vitest';
import { createRng, hash, shotRng, toUnit } from './rng';

describe('hash', () => {
  it('is deterministic', () => {
    expect(hash(3, 17)).toBe(hash(3, 17));
    expect(hash(3, 17, 1)).toBe(hash(3, 17, 1));
  });

  it('returns an unsigned 32-bit integer', () => {
    for (let p = 0; p < 8; p++) {
      for (let s = 0; s < 100; s++) {
        const h = hash(p, s);
        expect(Number.isInteger(h)).toBe(true);
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBeLessThan(2 ** 32);
      }
    }
  });

  it('pins known values so client and server builds can never drift', () => {
    // Golden values. If this fails, the RNG changed: client and server would disagree on spread,
    // so treat it as a protocol change (bump PROTOCOL_VERSION).
    expect(hash(0, 0)).toMatchInlineSnapshot(`2043976379`);
    expect(hash(1, 0)).toMatchInlineSnapshot(`1966882671`);
    expect(hash(5, 1234)).toMatchInlineSnapshot(`1906530177`);
    expect(hash(5, 1234, 1)).toMatchInlineSnapshot(`3875743138`);
    expect(createRng(12345).next()).toMatchInlineSnapshot(`0.9797282677609473`);
  });

  it('differs across players, shots, and salts', () => {
    const seen = new Set<number>();
    for (let p = 0; p < 6; p++) {
      for (let s = 0; s < 1000; s++) seen.add(hash(p, s));
    }
    expect(seen.size).toBe(6000);
    expect(hash(1, 2)).not.toBe(hash(2, 1));
    expect(hash(1, 2, 0)).not.toBe(hash(1, 2, 1));
  });

  it('is roughly uniform', () => {
    const buckets = new Array<number>(10).fill(0);
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const b = Math.floor(toUnit(hash(i % 6, i)) * 10);
      buckets[b] = (buckets[b] ?? 0) + 1;
    }
    for (const c of buckets) expect(Math.abs(c - n / 10)).toBeLessThan((n / 10) * 0.1);
  });
});

describe('createRng', () => {
  it('produces the same sequence from the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    for (let i = 0; i < 50; i++) expect(a.next()).toBe(b.next());
  });

  it('stays in range', () => {
    const r = shotRng(2, 9);
    for (let i = 0; i < 1000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      const w = r.range(-3, 5);
      expect(w).toBeGreaterThanOrEqual(-3);
      expect(w).toBeLessThan(5);
    }
  });

  it('shotRng matches createRng(hash(...))', () => {
    expect(shotRng(4, 7, 1).next()).toBe(createRng(hash(4, 7, 1)).next());
  });
});
