import { describe, expect, it } from 'vitest';
import { SETTINGS } from '@game/shared';
import { validateSettings } from './settings';

describe('validateSettings', () => {
  const ok = { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 };
  it('accepts doc 06 ranges', () => {
    expect(validateSettings(ok)).toEqual({ mode: 'ffa', ...ok });
    expect(validateSettings({ ...ok, scoreLimit: 5, timeLimitSec: 180 })).not.toBeNull();
    expect(validateSettings({ ...ok, scoreLimit: 50, timeLimitSec: 1200 })).not.toBeNull();
  });
  it('rejects out-of-range, off-step, and unregistered maps', () => {
    for (const bad of [
      { ...ok, scoreLimit: 0 },
      { ...ok, scoreLimit: 55 },
      { ...ok, scoreLimit: 22 },
      { ...ok, scoreLimit: 20.5 },
      { ...ok, timeLimitSec: 120 },
      { ...ok, timeLimitSec: 1260 },
      { ...ok, timeLimitSec: 610 },
      { ...ok, map: 'moon' },
      { ...ok, map: '__proto__' },
    ]) {
      expect(validateSettings(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('validateSettings: mode (v14)', () => {
  const ok = { map: 'drydock', scoreLimit: 40, timeLimitSec: 600 };
  it('keeps the mode; absent = ffa', () => {
    expect(validateSettings({ ...ok, mode: 'tdm' })).toEqual({ mode: 'tdm', ...ok });
    expect(validateSettings({ ...ok, mode: 'ffa' })?.mode).toBe('ffa');
    expect(validateSettings(ok)?.mode).toBe('ffa');
  });
  it('rejects unknown modes', () => {
    expect(validateSettings({ ...ok, mode: 'ctf' as never })).toBeNull();
  });
  it('checks the score limit against the mode range (TDM: team kills)', () => {
    const r = SETTINGS.teamScoreLimit;
    expect(validateSettings({ ...ok, mode: 'tdm', scoreLimit: r.min })).not.toBeNull();
    expect(validateSettings({ ...ok, mode: 'tdm', scoreLimit: r.max })).not.toBeNull();
    expect(validateSettings({ ...ok, mode: 'tdm', scoreLimit: r.max + r.step })).toBeNull();
    expect(validateSettings({ ...ok, mode: 'tdm', scoreLimit: r.min - r.step })).toBeNull();
    expect(validateSettings({ ...ok, mode: 'tdm', scoreLimit: 45 })).toBeNull(); // off-step
    // 100 team kills is fine in TDM but not as an FFA limit.
    expect(validateSettings({ ...ok, mode: 'tdm', scoreLimit: 100 })).not.toBeNull();
    expect(validateSettings({ ...ok, mode: 'ffa', scoreLimit: 100 })).toBeNull();
  });
});
