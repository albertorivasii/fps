import { describe, expect, it } from 'vitest';
import {
  DAMAGE_MERGE_MS,
  DAMAGE_NUMBERS_MAX,
  DAMAGE_NUMBER_MS,
  DAMAGE_RISE_PX,
  addDamageHit,
  damageNumberViews,
  hitKind,
  pruneDamageNumbers,
} from './damageNumbers';
import type { DamageHit, DamageNumber } from './damageNumbers';

const hit = (targetId: number, damage: number, over: Partial<DamageHit> = {}): DamageHit => ({
  targetId,
  damage,
  headshot: false,
  killed: false,
  ...over,
});
const texts = (l: DamageNumber[], now: number) =>
  damageNumberViews(l, now, true).map((v) => v.text);

describe('damage numbers', () => {
  it('merges rapid hits on one target into an accumulating number (AR burst 34 -> 68 -> 102)', () => {
    const l: DamageNumber[] = [];
    addDamageHit(l, hit(2, 34), 0);
    expect(texts(l, 0)).toEqual(['34']);
    addDamageHit(l, hit(2, 34), 100);
    expect(texts(l, 100)).toEqual(['68']);
    addDamageHit(l, hit(2, 34), 200);
    expect(texts(l, 200)).toEqual(['102']);
    expect(l).toHaveLength(1);
  });

  it('the merge window is measured from the last hit and closes at 0.5 s', () => {
    const l: DamageNumber[] = [];
    addDamageHit(l, hit(2, 10), 0);
    addDamageHit(l, hit(2, 10), DAMAGE_MERGE_MS - 1);
    addDamageHit(l, hit(2, 10), 2 * DAMAGE_MERGE_MS - 2); // 499 ms after the last hit: merges
    expect(l).toHaveLength(1);
    expect(l[0]!.total).toBe(30);
    const later = 2 * DAMAGE_MERGE_MS - 2 + DAMAGE_MERGE_MS; // exactly 500 ms later: new number
    addDamageHit(l, hit(2, 10), later);
    expect(l).toHaveLength(2);
    expect(texts(l, later)).toEqual(['30', '10']);
  });

  it('different targets get separate numbers; shotgun pellet events on one target sum', () => {
    const l: DamageNumber[] = [];
    for (let i = 0; i < 3; i++) addDamageHit(l, hit(3, 18), 50);
    addDamageHit(l, hit(4, 25), 60);
    expect(texts(l, 60)).toEqual(['54', '25']);
  });

  it('colour priority kill > head > body, kept for the whole merged number', () => {
    expect(hitKind({ headshot: false, killed: false })).toBe('body');
    expect(hitKind({ headshot: true, killed: false })).toBe('head');
    expect(hitKind({ headshot: true, killed: true })).toBe('kill');
    const l: DamageNumber[] = [];
    addDamageHit(l, hit(2, 20), 0);
    expect(l[0]!.kind).toBe('body');
    addDamageHit(l, hit(2, 40, { headshot: true }), 100);
    expect(l[0]!.kind).toBe('head');
    addDamageHit(l, hit(2, 20), 200); // a later body hit doesn't downgrade
    expect(l[0]!.kind).toBe('head');
    addDamageHit(l, hit(2, 20, { killed: true }), 300);
    expect(l[0]!.kind).toBe('kill');
    addDamageHit(l, hit(2, 5, { headshot: true }), 350);
    expect(damageNumberViews(l, 350, true)[0]).toMatchObject({ kind: 'kill', text: '105' });
  });

  it('fades out and floats up over 0.7 s, restarting on every merged hit', () => {
    const l: DamageNumber[] = [];
    addDamageHit(l, hit(2, 30), 1000);
    const v0 = damageNumberViews(l, 1000, true)[0]!;
    expect(v0.opacity).toBe(1);
    expect(v0.risePx).toBe(0);
    expect(v0.scale).toBeGreaterThan(1); // pop on the hit
    const mid = damageNumberViews(l, 1000 + DAMAGE_NUMBER_MS / 2, true)[0]!;
    expect(mid.opacity).toBeCloseTo(0.75);
    expect(mid.risePx).toBeCloseTo(DAMAGE_RISE_PX / 2);
    expect(mid.scale).toBe(1);
    expect(damageNumberViews(l, 1000 + DAMAGE_NUMBER_MS, true)).toEqual([]);

    addDamageHit(l, hit(2, 30), 1400); // within the merge window: fade restarts
    expect(damageNumberViews(l, 1400, true)[0]).toMatchObject({
      text: '60',
      opacity: 1,
      risePx: 0,
    });
    expect(damageNumberViews(l, 1400 + DAMAGE_NUMBER_MS - 1, true)).toHaveLength(1);

    pruneDamageNumbers(l, 1400 + DAMAGE_NUMBER_MS - 1);
    expect(l).toHaveLength(1);
    pruneDamageNumbers(l, 1400 + DAMAGE_NUMBER_MS);
    expect(l).toHaveLength(0);
  });

  it('rounds the displayed total to whole numbers, summing unrounded damage', () => {
    const l: DamageNumber[] = [];
    addDamageHit(l, hit(2, 12.4), 0);
    expect(texts(l, 0)).toEqual(['12']);
    addDamageHit(l, hit(2, 12.4), 10);
    expect(texts(l, 10)).toEqual(['25']); // 24.8
    addDamageHit(l, hit(5, Number.NaN), 20);
    addDamageHit(l, hit(6, -4), 20);
    expect(texts(l, 20)).toEqual(['25', '0', '0']);
  });

  it('keeps at most DAMAGE_NUMBERS_MAX numbers, dropping the oldest; a re-hit moves to the end', () => {
    const l: DamageNumber[] = [];
    for (let id = 1; id <= DAMAGE_NUMBERS_MAX + 2; id++) addDamageHit(l, hit(id, id), id);
    expect(l.map((n) => n.targetId)).toEqual([3, 4, 5, 6]);
    addDamageHit(l, hit(3, 1), 20);
    expect(l.map((n) => n.targetId)).toEqual([4, 5, 6, 3]);
  });

  it('the setting off hides every number', () => {
    const l: DamageNumber[] = [];
    addDamageHit(l, hit(2, 30), 0);
    expect(damageNumberViews(l, 0, false)).toEqual([]);
    expect(damageNumberViews(l, 0, true)).toHaveLength(1);
  });
});
