// Post-processing (D129) needs WebGL to run, so these tests pin its configuration: which presets use it,
// and that every environment's grading stays in sane ranges.
import { describe, expect, it } from 'vitest';
import { ENV_LOOKS } from './environment';
import { DEFAULT_POST_LOOK, usesPost } from './post';
import { PRESETS } from './presets';

describe('post-processing', () => {
  it('is off on Low (straight to the canvas) and on for Medium and High', () => {
    expect(usesPost(PRESETS.low)).toBe(false);
    expect(usesPost(PRESETS.medium)).toBe(true);
    expect(PRESETS.medium.post).toEqual({ smaa: true, bloom: false, ssao: true });
    expect(PRESETS.high.post).toEqual({ smaa: true, bloom: true, ssao: true });
  });

  it('keeps every look subtle: grading near neutral, AO and bloom moderate', () => {
    for (const [id, env] of Object.entries(ENV_LOOKS)) {
      const look = { ...DEFAULT_POST_LOOK, ...env.post };
      expect(look.exposure, id).toBeGreaterThan(0.7);
      expect(look.exposure, id).toBeLessThan(1.4);
      expect(look.contrast, id).toBeGreaterThanOrEqual(1);
      expect(look.contrast, id).toBeLessThan(1.25);
      expect(look.saturation, id).toBeGreaterThan(0.8);
      expect(look.saturation, id).toBeLessThan(1.2);
      expect(look.vignette, id).toBeLessThanOrEqual(0.35);
      expect(look.ao, id).toBeLessThanOrEqual(1);
      expect(look.bloom, id).toBeLessThanOrEqual(0.3);
      // AO fades out before fog takes over, so distant fogged walls don't get dark halos.
      expect(look.aoFadeNear, id).toBeLessThan(look.aoFadeFar);
    }
  });
});
