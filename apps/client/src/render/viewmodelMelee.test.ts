import { describe, expect, it } from 'vitest';
import { meleeSwingCurve } from './viewmodel';

describe('melee bash curve (D147)', () => {
  it('is 0 before and after the swing, peaks at 1 early, then returns', () => {
    expect(meleeSwingCurve(0)).toBe(0);
    expect(meleeSwingCurve(0.09)).toBeCloseTo(1);
    expect(meleeSwingCurve(0.05)).toBeGreaterThan(0.3);
    expect(meleeSwingCurve(0.2)).toBeGreaterThan(0);
    expect(meleeSwingCurve(0.2)).toBeLessThan(1);
    expect(meleeSwingCurve(0.35)).toBe(0);
    expect(meleeSwingCurve(Infinity)).toBe(0);
  });
});
