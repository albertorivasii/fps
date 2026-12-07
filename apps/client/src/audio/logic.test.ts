import { describe, expect, it } from 'vitest';
import { WEAPON_IDS, WEAPONS } from '@game/shared';
import {
  FOOTSTEP,
  FootstepTracker,
  ReloadEdges,
  SLIDE_AUDIO,
  VoiceLimiter,
  attenuation,
  busGain,
  reloadCues,
  remoteMover,
  stepProfile,
} from './logic';
import type { MoverState } from './logic';

const mover = (o: Partial<MoverState> = {}): MoverState => ({
  speed: 5.5,
  grounded: true,
  crouching: false,
  sprinting: false,
  ads: false,
  vy: 0,
  ...o,
});

/** Steps emitted over `sec` seconds at 60 fps. */
function countSteps(m: MoverState, sec: number): number {
  const t = new FootstepTracker();
  let n = 0;
  for (let i = 0; i < Math.round(sec * 60); i++) if (t.update(1 / 60, m).step) n++;
  return n;
}

describe('footsteps', () => {
  it('loudness and range by stance: sprint ~20 m, run ~12 m, crouch quiet, walking ADS silent', () => {
    expect(stepProfile(mover({ sprinting: true, speed: 7.5 }))?.rangeM).toBe(20);
    expect(stepProfile(mover())?.rangeM).toBe(12);
    const crouch = stepProfile(mover({ crouching: true, speed: 2.75 }))!;
    expect(crouch.gain).toBeLessThan(0.2);
    expect(crouch.rangeM).toBeLessThan(8);
    expect(stepProfile(mover({ ads: true, speed: 3.3 }))).toBeNull();
    expect(stepProfile(mover({ sprinting: true }))!.gain).toBeGreaterThan(
      stepProfile(mover())!.gain,
    );
  });

  it('makes no steps standing, airborne or on a ladder', () => {
    expect(stepProfile(mover({ speed: 0.5 }))).toBeNull();
    expect(stepProfile(mover({ grounded: false }))).toBeNull();
    expect(stepProfile(mover({ onLadder: true }))).toBeNull();
    expect(countSteps(mover({ speed: 0 }), 3)).toBe(0);
  });

  it('cadence follows horizontal speed', () => {
    const run = countSteps(mover({ speed: 5.5 }), 10);
    const sprint = countSteps(mover({ speed: 7.5, sprinting: true }), 10);
    const crouch = countSteps(mover({ speed: 2.75, crouching: true }), 10);
    // About speed / stride steps per second.
    expect(run).toBeGreaterThanOrEqual(Math.floor((5.5 * 10) / FOOTSTEP.run.strideM) - 1);
    expect(run).toBeLessThanOrEqual(Math.ceil((5.5 * 10) / FOOTSTEP.run.strideM) + 1);
    expect(sprint).toBeGreaterThan(run);
    expect(crouch).toBeLessThan(run);
    // A slower walk steps less often.
    expect(countSteps(mover({ speed: 3 }), 10)).toBeLessThan(run);
  });

  it('thumps on a real landing but not on a step down', () => {
    const t = new FootstepTracker();
    t.update(1 / 60, mover({ grounded: false, vy: -9 }));
    const e = t.update(1 / 60, mover());
    expect(e.land).toBeGreaterThan(0);
    expect(e.step).toBeNull();
    const small = new FootstepTracker();
    small.update(1 / 60, mover({ grounded: false, vy: -2 }));
    expect(small.update(1 / 60, mover({ speed: 0 })).land).toBeNull();
  });

  it('remote grounded comes from vertical speed; ladders count as grounded (but silent)', () => {
    const base = { crouching: false, sprinting: true, ads: false, onLadder: false };
    expect(remoteMover({ ...base, vel: { x: 7.5, y: 0, z: 0 } })).toMatchObject({
      speed: 7.5,
      grounded: true,
    });
    expect(remoteMover({ ...base, vel: { x: 3, y: 5, z: 4 } })).toMatchObject({
      speed: 5,
      grounded: false,
    });
  });
});

describe('slides', () => {
  it('a slide scrapes once when it starts and makes no footsteps', () => {
    const t = new FootstepTracker();
    const sprint = mover({ sprinting: true, speed: 7.5 });
    const slide = mover({ crouching: true, sliding: true, speed: 8.5 });
    t.update(1 / 60, sprint);
    expect(t.update(1 / 60, slide).slide).toBe(true);
    let scrapes = 0;
    let steps = 0;
    for (let i = 0; i < 50; i++) {
      const e = t.update(1 / 60, slide);
      if (e.slide) scrapes++;
      if (e.step) steps++;
    }
    expect(scrapes).toBe(0);
    expect(steps).toBe(0);
    // Ends, then a new slide scrapes again.
    t.update(1 / 60, mover({ crouching: true, speed: 2.5 }));
    expect(t.update(1 / 60, slide).slide).toBe(true);
    // Not in the air.
    const air = new FootstepTracker();
    expect(air.update(1 / 60, { ...slide, grounded: false }).slide).toBe(false);
  });

  it('remote slides are inferred: crouched, grounded and fast', () => {
    const base = { crouching: true, sprinting: false, ads: false, onLadder: false };
    const fast = SLIDE_AUDIO.remoteMinSpeed + 1;
    expect(remoteMover({ ...base, vel: { x: fast, y: 0, z: 0 } }).sliding).toBe(true);
    // Crouch-walking (even with a fast gun) is not a slide.
    expect(remoteMover({ ...base, vel: { x: 2.9, y: 0, z: 0 } }).sliding).toBe(false);
    expect(remoteMover({ ...base, crouching: false, vel: { x: fast, y: 0, z: 0 } }).sliding).toBe(
      false,
    );
    expect(remoteMover({ ...base, vel: { x: fast, y: 4, z: 0 } }).sliding).toBe(false);
  });
});

describe('reload cues', () => {
  it('every gun has clicks spread inside its reload time, in order', () => {
    for (const w of WEAPON_IDS) {
      const r = WEAPONS[w].reloadSec;
      const cues = reloadCues(w, r);
      expect(cues.length).toBeGreaterThanOrEqual(3);
      for (let i = 0; i < cues.length; i++) {
        expect(cues[i]!.at).toBeGreaterThanOrEqual(0);
        expect(cues[i]!.at).toBeLessThan(r);
        if (i > 0) expect(cues[i]!.at).toBeGreaterThan(cues[i - 1]!.at);
      }
    }
  });
});

describe('ReloadEdges', () => {
  const p = (id: number, reloading: boolean, alive = true) => ({
    id,
    alive,
    reloading,
    weapon: 'ar' as const,
  });

  it('reports rising and falling edges, not a reload already running when first seen', () => {
    const e = new ReloadEdges();
    expect(e.update([p(1, true), p(2, false)])).toEqual({ started: [], stopped: [] });
    expect(e.update([p(1, true), p(2, true)]).started.map((x) => x.id)).toEqual([2]);
    expect(e.update([p(1, false), p(2, true)])).toEqual({ started: [], stopped: [1] });
    expect(e.update([p(1, false), p(2, true)])).toEqual({ started: [], stopped: [] });
  });

  it('death or leaving ends a reload', () => {
    const e = new ReloadEdges();
    e.update([p(1, false), p(2, false)]);
    e.update([p(1, true), p(2, true)]);
    expect(e.update([p(1, true, false)]).stopped.sort()).toEqual([1, 2]);
  });
});

describe('attenuation', () => {
  it('linear reaches silence at the range; inverse falls off with distance', () => {
    expect(attenuation({ model: 'linear', maxM: 12 }, 0.5)).toBe(1);
    expect(attenuation({ model: 'linear', maxM: 12 }, 6.5)).toBeCloseTo(0.5);
    expect(attenuation({ model: 'linear', maxM: 12 }, 12)).toBe(0);
    expect(attenuation({ model: 'inverse', refM: 5 }, 2)).toBe(1);
    expect(attenuation({ model: 'inverse', refM: 5 }, 10)).toBeCloseTo(0.5);
    expect(attenuation({ model: 'inverse', refM: 5 }, 1000)).toBe(0);
  });
});

describe('VoiceLimiter', () => {
  it('uses free voices, then steals the quietest, and drops a sound quieter than all', () => {
    const l = new VoiceLimiter(2);
    expect(l.acquire(0, 1, 0.5)).toBe(0);
    expect(l.acquire(0, 1, 0.2)).toBe(1);
    expect(l.busy(0.5)).toBe(2);
    expect(l.acquire(0.1, 1, 0.1)).toBe(-1); // quieter than everything playing
    expect(l.acquire(0.1, 1, 0.3)).toBe(1); // steals the 0.2 voice
    expect(l.acquire(2, 1, 0.01)).toBe(0); // both ended: free again
  });

  it('on a tie steals the oldest; release frees a voice', () => {
    const l = new VoiceLimiter(2);
    l.acquire(0, 5, 0.5);
    l.acquire(1, 5, 0.5);
    expect(l.acquire(2, 5, 0.5)).toBe(0);
    l.release(1);
    expect(l.acquire(2, 5, 0)).toBe(1);
  });

  it('never exceeds its size under a flood', () => {
    const l = new VoiceLimiter(16);
    for (let i = 0; i < 200; i++) l.acquire(i * 0.001, 1, Math.random());
    expect(l.busy(0.2)).toBeLessThanOrEqual(16);
  });
});

describe('busGain', () => {
  it('multiplies the sliders and clamps', () => {
    expect(busGain(0, 100)).toBe(0);
    expect(busGain(100, 0)).toBe(0);
    expect(busGain(100, 100)).toBeGreaterThan(busGain(70, 70));
    expect(busGain(200, Number.NaN)).toBe(0);
  });
});
