import { describe, expect, it } from 'vitest';
import { Button } from '@game/shared';
import { DEFAULT_BINDINGS, indexBindings } from './bindings';
import { InputState } from './inputState';

describe('throwable bindings (v11)', () => {
  it('G throws a grenade and F a knife by default, on keys nothing else uses', () => {
    expect(DEFAULT_BINDINGS.throwGrenade).toEqual(['KeyG']);
    expect(DEFAULT_BINDINGS.throwKnife).toEqual(['KeyF']);
    const index = indexBindings(DEFAULT_BINDINGS);
    expect(index.get('KeyG')).toEqual(['throwGrenade']);
    expect(index.get('KeyF')).toEqual(['throwKnife']);
  });

  it('sends the ThrowGrenade / ThrowKnife button bits, even for a tap shorter than a tick', () => {
    const s = new InputState();
    s.press('KeyG');
    s.release('KeyG');
    expect(s.sample(0, 0).buttons & Button.ThrowGrenade).toBe(Button.ThrowGrenade);
    expect(s.sample(1, 0).buttons & Button.ThrowGrenade).toBe(0);
    s.press('KeyF');
    expect(s.sample(2, 0).buttons & Button.ThrowKnife).toBe(Button.ThrowKnife);
  });
});
