import { describe, expect, it } from 'vitest';
import { WEAPON_IDS } from '@game/shared';
import { LOOP_IDS, SOUND_IDS } from './logic';
import { GUN_RECIPES, synthAll, synthGun, synthLoops } from './synth';

const SR = 22050;
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
/** Energy in the first `sec` seconds as a share of the total. */
const earlyShare = (x: Float32Array, sec: number) => {
  const n = Math.round(sec * SR);
  let a = 0;
  let b = 0;
  for (let i = 0; i < x.length; i++) {
    const e = x[i]! * x[i]!;
    b += e;
    if (i < n) a += e;
  }
  return a / b;
};

describe('synth', () => {
  const all = synthAll(SR);

  it('renders every sound: finite, audible, never clipping, silent at the end', () => {
    for (const id of SOUND_IDS) {
      const x = all[id];
      expect(x.length, id).toBeGreaterThan(SR * 0.05);
      expect(x.every(Number.isFinite), id).toBe(true);
      expect(peak(x), id).toBeGreaterThan(0.5);
      expect(peak(x), id).toBeLessThanOrEqual(1);
      expect(Math.abs(x[x.length - 1]!), id).toBeLessThan(1e-3);
    }
  });

  it('is deterministic', () => {
    expect(synthGun('ar', SR, 21)).toEqual(all.shot_ar);
  });

  it('guns differ: sniper and shotgun ring longest, the SMG is the shortest', () => {
    const dur = (w: (typeof WEAPON_IDS)[number]) => GUN_RECIPES[w].dur;
    expect(dur('sniper')).toBeGreaterThan(dur('ar'));
    expect(dur('shotgun')).toBeGreaterThan(dur('ar'));
    expect(dur('smg')).toBeLessThan(dur('ar'));
    // The SMG's energy is front-loaded more than the sniper's long tail.
    expect(earlyShare(all.shot_smg, 0.05)).toBeGreaterThan(earlyShare(all.shot_sniper, 0.05));
    // No two guns render the same samples.
    for (const a of WEAPON_IDS)
      for (const b of WEAPON_IDS)
        if (a < b) expect(rms(all[`shot_${a}`])).not.toBe(rms(all[`shot_${b}`]));
  });

  it('the revolver (s17) is a heavier, longer boom than the pistol', () => {
    expect(GUN_RECIPES.revolver.dur).toBeGreaterThan(GUN_RECIPES.pistol.dur * 2);
    expect(GUN_RECIPES.revolver.thump.f1).toBeLessThan(GUN_RECIPES.pistol.thump.f1);
    expect(rms(all.shot_revolver)).toBeGreaterThan(rms(all.shot_pistol) * 0.5);
    expect(all.shot_revolver.length).toBeGreaterThan(all.shot_pistol.length);
  });

  it('footstep variants differ', () => {
    expect(all.step0).not.toEqual(all.step1);
    expect(all.step2).not.toEqual(all.step3);
  });

  it('throwables (v11): the explosion rings longest, the throw is short', () => {
    expect(all.explosion.length).toBeGreaterThan(all.stick.length);
    expect(all.explosion.length).toBeGreaterThan(all.knifeHit.length * 4);
    expect(all.throw.length).toBeLessThan(all.whoosh.length);
    expect(rms(all.explosion)).toBeGreaterThan(rms(all.knifeHit) * 0.5);
  });

  it('stays small (pre-rendered once at startup)', () => {
    const total = SOUND_IDS.reduce((n, id) => n + all[id].length, 0);
    // Seconds of mono audio (6.4 before the v11 throwables added about 1.8 s, the explosion most;
    // the v12 rocket launch adds 1.2 s, the s15 flamethrower ignition 0.6 s; its 1.6 s roar loop
    // is counted below; the s17 revolver adds 0.85 s, the s18 jetpack ignition 0.2 s; its 1 s thrust loop is counted below too).
    expect(total / SR).toBeLessThan(11.65);
    const loops = synthLoops(SR);
    expect(LOOP_IDS.reduce((n, id) => n + loops[id].length, 0) / SR).toBeLessThan(2.7);
  });
});
