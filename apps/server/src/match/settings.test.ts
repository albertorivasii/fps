import { describe, expect, it } from 'vitest';
import { validateSettings } from './settings';

describe('validateSettings', () => {
  const ok = { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 };
  it('accepts doc 06 ranges', () => {
    expect(validateSettings(ok)).toEqual(ok);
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
