import { describe, expect, it } from 'vitest';
import { FLAME } from '@game/shared';
import { FLAME_KINDS, FlameEffects, FlameParticles, flameColor, jetColor } from './flames';
import type { FlameEmitter } from './flames';

const DT = 1 / 60;
const stream = (o: Partial<FlameEmitter> = {}): FlameEmitter => ({
  key: 'stream:1',
  kind: 'stream',
  origin: { x: 0, y: 1.5, z: 0 },
  dir: { x: 0, y: 0, z: -1 },
  ...o,
});

describe('flame particles', () => {
  it('never use more than FLAME.maxParticles per stream emitter', () => {
    expect(FLAME_KINDS.stream.capacity).toBe(FLAME.maxParticles);
    expect(FLAME.maxParticles).toBeLessThanOrEqual(64);
    const p = new FlameParticles('stream');
    for (let i = 0; i < 300; i++) p.step(DT, stream());
    expect(p.alive).toBeGreaterThan(FLAME.maxParticles * 0.6);
    expect(p.alive).toBeLessThanOrEqual(FLAME.maxParticles);
  });

  it('a stream reaches about the damage range, along its direction, and no further', () => {
    const p = new FlameParticles('stream');
    let far = 0;
    for (let i = 0; i < 300; i++) {
      p.step(DT, stream());
      for (let k = 0; k < FLAME.maxParticles; k++)
        if (p.age[k]! < p.spec.life) far = Math.max(far, -p.pos[k * 3 + 2]!);
    }
    expect(far).toBeGreaterThan(FLAME.rangeM * 0.7);
    expect(far).toBeLessThan(FLAME.rangeM * 1.25);
  });

  it('a wall in the way (maxDist) stops the stream there', () => {
    const p = new FlameParticles('stream');
    for (let i = 0; i < 300; i++) {
      p.step(DT, stream({ maxDist: 2 }));
      for (let k = 0; k < FLAME.maxParticles; k++)
        if (p.age[k]! < p.spec.life) expect(p.travelled[k]!).toBeLessThanOrEqual(2);
    }
  });

  it('burn out within one lifetime after the source stops', () => {
    const p = new FlameParticles('stream');
    for (let i = 0; i < 60; i++) p.step(DT, stream());
    const steps = Math.ceil(p.spec.life / DT) + 1;
    for (let i = 0; i < steps; i++) p.step(DT, null);
    expect(p.alive).toBe(0);
  });

  it('burning flames rise', () => {
    const p = new FlameParticles('burn');
    const src = stream({ kind: 'burn', key: 'burn:1', dir: { x: 0, y: 1, z: 0 } });
    for (let i = 0; i < 60; i++) p.step(DT, src);
    let sum = 0;
    let n = 0;
    for (let k = 0; k < p.spec.capacity; k++)
      if (p.age[k]! < p.spec.life) {
        sum += p.vel[k * 3 + 1]!;
        n++;
      }
    expect(n).toBeGreaterThan(0);
    expect(sum / n).toBeGreaterThan(0);
  });

  it('a jetpack plume (s17) is small and short: down along its direction, gone 0.2 s after it stops', () => {
    expect(FLAME_KINDS.jet.capacity).toBeLessThanOrEqual(16);
    const p = new FlameParticles('jet');
    const src = stream({ kind: 'jet', key: 'jet:1', dir: { x: 0, y: -1, z: 0 } });
    for (let i = 0; i < 30; i++) p.step(DT, src);
    expect(p.alive).toBeGreaterThan(0);
    for (let k = 0; k < p.spec.capacity; k++)
      if (p.age[k]! < p.spec.life) {
        expect(p.vel[k * 3 + 1]!).toBeLessThan(0);
        expect(p.pos[k * 3 + 1]!).toBeGreaterThan(1.5 - 1.6); // never more than ~1.5 m long
      }
    for (let i = 0; i < 13; i++) p.step(DT, null);
    expect(p.alive).toBe(0);
    const c0 = jetColor(0);
    const c1 = jetColor(1);
    expect(c0[2]).toBeGreaterThan(c0[1] * 0.9); // a blue-white core
    expect(c1[0] + c1[1] + c1[2]).toBeLessThan(0.01);
  });

  it('colour goes from a bright core to dark at the end of life', () => {
    const a = flameColor(0);
    const b = flameColor(1);
    expect(a[0] + a[1] + a[2]).toBeGreaterThan(1.5);
    expect(b[0] + b[1] + b[2]).toBeLessThan(0.01);
  });
});

describe('flame effects pool', () => {
  it('one Points object (one draw call) per emitter, reused after it burns out', () => {
    const fx = new FlameEffects({ lights: false });
    fx.update(DT, [stream(), stream({ key: 'stream:2' })]);
    expect(fx.active).toBe(2);
    expect(fx.group.children.length).toBe(2);
    for (let i = 0; i < 60; i++) fx.update(DT, []);
    expect(fx.active).toBe(0);
    fx.update(DT, [stream({ key: 'stream:3' })]);
    expect(fx.group.children.length).toBe(2); // pooled, not rebuilt
    fx.dispose();
  });

  it('lights only when asked (above the Low preset), dark when nothing burns', () => {
    expect(new FlameEffects({ lights: false }).group.children.length).toBe(0);
    const fx = new FlameEffects({ lights: true });
    const lights = fx.group.children.filter((c) => (c as { isLight?: boolean }).isLight);
    expect(lights.length).toBe(2);
    fx.update(DT, [stream()]);
    expect(lights.some((l) => (l as unknown as { intensity: number }).intensity > 0)).toBe(true);
    fx.update(DT, []);
    expect(lights.every((l) => (l as unknown as { intensity: number }).intensity === 0)).toBe(true);
    fx.dispose();
  });
});
