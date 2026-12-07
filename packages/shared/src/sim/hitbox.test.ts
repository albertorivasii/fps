import { describe, expect, it } from 'vitest';
import { HITBOX } from '../config';
import { rayCapsule, raySphere, segmentSegmentDistSq } from '../math/geom';
import { hitboxesAt, meleeSweepHits, raycastHitboxes } from './hitbox';

const o = (x: number, y: number, z: number) => ({ x, y, z });

describe('geom', () => {
  it('raySphere', () => {
    expect(raySphere(o(0, 0, 10), o(0, 0, -1), o(0, 0, 0), 1)).toBeCloseTo(9);
    expect(raySphere(o(0, 2, 10), o(0, 0, -1), o(0, 0, 0), 1)).toBeNull();
    expect(raySphere(o(0, 0, -10), o(0, 0, -1), o(0, 0, 0), 1)).toBeNull(); // behind
    expect(raySphere(o(0, 0, 0), o(0, 0, -1), o(0, 0, 0), 1)).toBe(0); // inside
  });
  it('rayCapsule hits the side and the caps', () => {
    const a = o(0, 0, 0);
    const b = o(0, 2, 0);
    expect(rayCapsule(o(5, 1, 0), o(-1, 0, 0), a, b, 0.5)).toBeCloseTo(4.5);
    expect(rayCapsule(o(0, 10, 0), o(0, -1, 0), a, b, 0.5)).toBeCloseTo(7.5);
    expect(rayCapsule(o(5, 3, 0), o(-1, 0, 0), a, b, 0.5)).toBeNull();
    expect(rayCapsule(o(0, 1, 0), o(1, 0, 0), a, b, 0.5)).toBe(0);
  });
  it('segmentSegmentDistSq', () => {
    expect(segmentSegmentDistSq(o(0, 0, 0), o(1, 0, 0), o(0, 1, 0), o(1, 1, 0))).toBeCloseTo(1);
    expect(segmentSegmentDistSq(o(-1, 0, 0), o(1, 0, 0), o(0, -1, 2), o(0, 1, 2))).toBeCloseTo(4);
  });
});

describe('hitboxes', () => {
  it('a level shot at head height is a headshot, at chest height is not', () => {
    const hb = hitboxesAt(o(0, 0, 0), 'stand');
    const head = raycastHitboxes(o(0, 1.62, 20), o(0, 0, -1), hb, 100);
    expect(head?.headshot).toBe(true);
    expect(head?.dist).toBeCloseTo(20 - 0.16);
    const chest = raycastHitboxes(o(0, 1.0, 20), o(0, 0, -1), hb, 100);
    expect(chest?.headshot).toBe(false);
    expect(chest?.dist).toBeCloseTo(20 - 0.32);
  });
  it('a body hit below the waist is a leg hit; stance moves the waist (D146)', () => {
    const stand = hitboxesAt(o(0, 0, 0), 'stand');
    expect(raycastHitboxes(o(0, 1.0, 20), o(0, 0, -1), stand, 100)?.legshot).toBe(false);
    expect(raycastHitboxes(o(0, 0.9, 20), o(0, 0, -1), stand, 100)?.legshot).toBe(false);
    expect(raycastHitboxes(o(0, 0.8, 20), o(0, 0, -1), stand, 100)?.legshot).toBe(true);
    expect(raycastHitboxes(o(0, 0.3, 20), o(0, 0, -1), stand, 100)?.legshot).toBe(true);
    expect(raycastHitboxes(o(0, 1.62, 20), o(0, 0, -1), stand, 100)?.legshot).toBe(false);
    const crouch = hitboxesAt(o(0, 0, 0), 'crouch');
    expect(raycastHitboxes(o(0, 0.6, 20), o(0, 0, -1), crouch, 100)?.legshot).toBe(false);
    expect(raycastHitboxes(o(0, 0.35, 20), o(0, 0, -1), crouch, 100)?.legshot).toBe(true);
    // The waist follows the feet.
    const up = hitboxesAt(o(0, 2, 0), 'stand');
    expect(raycastHitboxes(o(0, 2.8, 20), o(0, 0, -1), up, 100)?.legshot).toBe(true);
    expect(raycastHitboxes(o(0, 3.0, 20), o(0, 0, -1), up, 100)?.legshot).toBe(false);
  });
  it('a body hit below the bottom of the chest is a lower-body hit; stance moves the line (s12)', () => {
    const hit = (hb: ReturnType<typeof hitboxesAt>, y: number) =>
      raycastHitboxes(o(0, y, 20), o(0, 0, -1), hb, 100);
    const stand = hitboxesAt(o(0, 0, 0), 'stand');
    expect(HITBOX.stand.chestBottom).toBeCloseTo(1.12);
    expect(HITBOX.crouch.chestBottom).toBeCloseTo(0.62);
    // Between the waist and the shoulders in both stances.
    for (const h of [HITBOX.stand, HITBOX.crouch]) {
      expect(h.chestBottom).toBeGreaterThan(h.legTop);
      expect(h.chestBottom).toBeLessThan(h.bodyTop);
    }
    expect(hit(stand, 1.3)?.lowerBody).toBe(false);
    expect(hit(stand, 1.13)?.lowerBody).toBe(false);
    expect(hit(stand, 1.11)?.lowerBody).toBe(true);
    expect(hit(stand, 1.11)?.legshot).toBe(false); // stomach: lower body, not legs
    expect(hit(stand, 0.5)).toMatchObject({ lowerBody: true, legshot: true });
    expect(hit(stand, 1.62)).toMatchObject({ headshot: true, lowerBody: false });
    const crouch = hitboxesAt(o(0, 0, 0), 'crouch');
    expect(hit(crouch, 0.7)?.lowerBody).toBe(false);
    expect(hit(crouch, 0.6)).toMatchObject({ lowerBody: true, legshot: false });
    expect(hit(crouch, 0.3)).toMatchObject({ lowerBody: true, legshot: true });
    // The line follows the feet.
    const up = hitboxesAt(o(0, 2, 0), 'stand');
    expect(hit(up, 3.1)?.lowerBody).toBe(true);
    expect(hit(up, 3.15)?.lowerBody).toBe(false);
  });
  it('respects maxDist and misses wide shots', () => {
    const hb = hitboxesAt(o(0, 0, 0), 'stand');
    expect(raycastHitboxes(o(0, 1, 20), o(0, 0, -1), hb, 10)).toBeNull();
    expect(raycastHitboxes(o(1, 1, 20), o(0, 0, -1), hb, 100)).toBeNull();
  });
  it('crouching lowers the head below a standing head shot', () => {
    const hb = hitboxesAt(o(0, 0, 0), 'crouch');
    expect(raycastHitboxes(o(0, 1.62, 20), o(0, 0, -1), hb, 100)).toBeNull();
    expect(raycastHitboxes(o(0, 0.97, 20), o(0, 0, -1), hb, 100)?.headshot).toBe(true);
  });
  it('melee sweep reaches 2 m but not 3 m', () => {
    const hb = hitboxesAt(o(0, 0, 0), 'stand');
    expect(meleeSweepHits(o(0, 1.65, 2.0), o(0, 0, -1), hb)).not.toBeNull();
    expect(meleeSweepHits(o(0, 1.65, 3.0), o(0, 0, -1), hb)).toBeNull();
  });
});
