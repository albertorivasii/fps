import { describe, expect, it } from 'vitest';
import type { InputCmd } from '@game/shared';
import { INPUT_QUEUE_MAX, InputQueue, sanitizeInput } from './inputQueue';

const cmd = (seq: number, over: Partial<InputCmd> = {}): InputCmd => ({
  seq,
  renderTick: 0,
  buttons: 0,
  yaw: 0,
  pitch: 0,
  moveX: 0,
  moveZ: 0,
  ...over,
});

describe('InputQueue', () => {
  it('dedupes the redundant last-3 batches and keeps seq order', () => {
    const q = new InputQueue();
    q.push([cmd(1)]);
    q.push([cmd(1), cmd(2)]);
    q.push([cmd(1), cmd(2), cmd(3)]);
    q.push([cmd(3), cmd(5), cmd(4)]);
    expect(q.size).toBe(5);
    expect(q.take(10).map((c) => c.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  it('consumes at most n per take and tracks lastProcessedSeq', () => {
    const q = new InputQueue();
    expect(q.lastProcessedSeq).toBe(0);
    q.push([cmd(10), cmd(11), cmd(12)]);
    expect(q.take(2).map((c) => c.seq)).toEqual([10, 11]);
    expect(q.lastProcessedSeq).toBe(11);
    q.push([cmd(10), cmd(11), cmd(12), cmd(13)]); // late repeats are ignored
    expect(q.take(2).map((c) => c.seq)).toEqual([12, 13]);
    expect(q.take(2)).toEqual([]);
    expect(q.lastProcessedSeq).toBe(13);
  });

  it('accepts seq 0 as the first input', () => {
    const q = new InputQueue();
    q.push([cmd(0)]);
    expect(q.take(1).map((c) => c.seq)).toEqual([0]);
  });

  it('drops (and acknowledges) the oldest when flooded', () => {
    const q = new InputQueue();
    const flood = Array.from({ length: INPUT_QUEUE_MAX + 10 }, (_, i) => cmd(i + 1));
    q.push(flood);
    expect(q.size).toBe(INPUT_QUEUE_MAX);
    expect(q.lastProcessedSeq).toBe(10);
    expect(q.take(1)[0]?.seq).toBe(11);
  });
});

describe('sanitizeInput', () => {
  it('clamps pitch to +/-89 deg, wraps yaw, masks unknown buttons', () => {
    const s = sanitizeInput(cmd(1, { pitch: 3, yaw: 3 * Math.PI, buttons: 0xffff }));
    expect(s.pitch).toBeCloseTo((89 * Math.PI) / 180);
    expect(s.yaw).toBeCloseTo(-Math.PI);
    expect(s.buttons).toBe((1 << 12) - 1); // 12 defined buttons since v6 (SelectSpecial)
    expect(sanitizeInput(cmd(1, { pitch: -9 })).pitch).toBeCloseTo((-89 * Math.PI) / 180);
    expect(sanitizeInput(cmd(1, { yaw: NaN, pitch: Infinity })).yaw).toBe(0);
  });
});
