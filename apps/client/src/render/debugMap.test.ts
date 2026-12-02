import { describe, expect, it } from 'vitest';
import { maps } from '@game/shared';
import { inLane, laneAt, parseLaneExpr, topHeightAt } from './debugMap';

describe('parseLaneExpr', () => {
  it('parses the doc 10 forms', () => {
    expect(parseLaneExpr('x<-10')).toMatchObject({
      axis: 'x',
      min: -Infinity,
      max: -10,
      maxInclusive: false,
    });
    expect(parseLaneExpr('-10<=x<=10')).toMatchObject({
      axis: 'x',
      min: -10,
      max: 10,
      minInclusive: true,
      maxInclusive: true,
    });
    expect(parseLaneExpr('x > 10')).toMatchObject({
      axis: 'x',
      min: 10,
      max: Infinity,
      minInclusive: false,
    });
    expect(parseLaneExpr('z>=2.5')).toMatchObject({ axis: 'z', min: 2.5, minInclusive: true });
    expect(parseLaneExpr('5<x')).toMatchObject({ axis: 'x', min: 5, max: Infinity });
    expect(parseLaneExpr('10>=x>=-10')).toMatchObject({
      min: -10,
      max: 10,
      minInclusive: true,
      maxInclusive: true,
    });
  });

  it('rejects other forms', () => {
    expect(parseLaneExpr('x<y')).toBeNull();
    expect(parseLaneExpr('1<x>2')).toBeNull();
    expect(parseLaneExpr('')).toBeNull();
  });

  it('respects inclusive edges', () => {
    const r = parseLaneExpr('-7<=x<=7')!;
    expect(inLane(r, 7, 0)).toBe(true);
    expect(inLane(parseLaneExpr('x>7')!, 7, 0)).toBe(false);
  });
});

describe('lane and height lookups', () => {
  const map = maps['test-box'];
  it('finds lanes from the map expressions', () => {
    expect(laneAt(map, -15, 0)).toBe('long');
    expect(laneAt(map, 0, 0)).toBe('medium');
    expect(laneAt(map, 15, 0)).toBe('short');
  });
  it('finds the top surface height', () => {
    expect(topHeightAt(map, 10, 0)).toBeCloseTo(3.5); // platform
    expect(topHeightAt(map, 0, 0)).toBeCloseTo(0); // floor
    expect(topHeightAt(map, 100, 100)).toBeNull();
  });
});
