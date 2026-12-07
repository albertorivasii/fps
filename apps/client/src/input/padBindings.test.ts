import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS } from './bindings';
import type { Action } from './bindings';
import { PadButton } from './gamepadConfig';
import {
  BINDABLE_PAD_BUTTONS,
  DEFAULT_PAD_BINDINGS,
  PAD_ACTIONS,
  canSharePadButton,
  clearPadBinding,
  clonePadBindings,
  indexPadBindings,
  padBindingsConsistent,
  padButtonLabel,
  padButtonsLabel,
  rebindPad,
  sanitizePadBindings,
} from './padBindings';

describe('DEFAULT_PAD_BINDINGS', () => {
  it('is the doc 07 CoD-like layout', () => {
    expect(DEFAULT_PAD_BINDINGS).toMatchObject({
      fire: [PadButton.RT],
      ads: [PadButton.LT],
      jump: [PadButton.A],
      crouch: [PadButton.B],
      sprint: [PadButton.L3],
      reload: [PadButton.X],
      interact: [PadButton.X],
      melee: [PadButton.RB],
      switchWeapon: [PadButton.Y],
      selectSpecial: [PadButton.Up],
      scoreboard: [PadButton.Back],
    });
    expect(padBindingsConsistent(DEFAULT_PAD_BINDINGS)).toBe(true);
  });

  it('covers every action except the stick ones (so new actions show up in settings)', () => {
    const all = Object.keys(DEFAULT_BINDINGS) as Action[];
    const sticks = ['forward', 'back', 'left', 'right'];
    expect([...PAD_ACTIONS].sort()).toEqual(all.filter((a) => !sticks.includes(a)).sort());
  });

  it('never binds Start', () => {
    expect(BINDABLE_PAD_BUTTONS).not.toContain(PadButton.Start);
    expect(BINDABLE_PAD_BUTTONS).toHaveLength(15);
    for (const a of PAD_ACTIONS) expect(DEFAULT_PAD_BINDINGS[a]).not.toContain(PadButton.Start);
  });
});

describe('indexPadBindings', () => {
  it('resolves a button to its actions', () => {
    const idx = indexPadBindings(DEFAULT_PAD_BINDINGS);
    expect(idx.get(PadButton.A)).toEqual(['jump']);
    expect(idx.get(PadButton.X)?.sort()).toEqual(['interact', 'reload']);
    expect(idx.get(PadButton.Start)).toBeUndefined();
    expect(idx.get(PadButton.Down)).toBeUndefined();
  });
});

describe('rebindPad', () => {
  it('swaps with the action that had the button', () => {
    const b = rebindPad(DEFAULT_PAD_BINDINGS, 'jump', PadButton.B);
    expect(b.jump).toEqual([PadButton.B]);
    expect(b.crouch).toEqual([PadButton.A]);
    expect(padBindingsConsistent(b)).toBe(true);
    // The input is untouched.
    expect(DEFAULT_PAD_BINDINGS.jump).toEqual([PadButton.A]);
  });

  it('binds a free button without touching others', () => {
    const b = rebindPad(DEFAULT_PAD_BINDINGS, 'selectPistol', PadButton.Left);
    expect(b.selectPistol).toEqual([PadButton.Left]);
    for (const a of PAD_ACTIONS)
      if (a !== 'selectPistol') expect(b[a]).toEqual(DEFAULT_PAD_BINDINGS[a]);
  });

  it('an unbound action taking a used button leaves the other unbound', () => {
    const b = rebindPad(DEFAULT_PAD_BINDINGS, 'selectPrimary', PadButton.Y);
    expect(b.selectPrimary).toEqual([PadButton.Y]);
    expect(b.switchWeapon).toEqual([]);
  });

  it('lets reload and interact share a button', () => {
    expect(canSharePadButton('reload', 'interact')).toBe(true);
    expect(canSharePadButton('reload', 'fire')).toBe(false);
    const b = rebindPad(
      rebindPad(DEFAULT_PAD_BINDINGS, 'interact', PadButton.LB),
      'reload',
      PadButton.LB,
    );
    expect(b.interact).toEqual([PadButton.LB]);
    expect(b.reload).toEqual([PadButton.LB]);
    expect(padBindingsConsistent(b)).toBe(true);
  });

  it('moving one of the X pair onto a used button leaves the displaced action unbound', () => {
    // Y's old owner can't take X: interact still has it and may share only with reload.
    const b = rebindPad(DEFAULT_PAD_BINDINGS, 'reload', PadButton.Y);
    expect(b.reload).toEqual([PadButton.Y]);
    expect(b.interact).toEqual([PadButton.X]);
    expect(b.switchWeapon).toEqual([]);
    expect(padBindingsConsistent(b)).toBe(true);
  });

  it('taking X moves the reload/interact pair to the old button together', () => {
    const b = rebindPad(DEFAULT_PAD_BINDINGS, 'fire', PadButton.X);
    expect(b.fire).toEqual([PadButton.X]);
    expect(b.reload).toEqual([PadButton.RT]);
    expect(b.interact).toEqual([PadButton.RT]);
    expect(padBindingsConsistent(b)).toBe(true);
  });

  it('refuses Start and unknown buttons', () => {
    expect(rebindPad(DEFAULT_PAD_BINDINGS, 'fire', PadButton.Start)).toEqual(DEFAULT_PAD_BINDINGS);
    expect(rebindPad(DEFAULT_PAD_BINDINGS, 'fire', 16)).toEqual(DEFAULT_PAD_BINDINGS);
    expect(rebindPad(DEFAULT_PAD_BINDINGS, 'fire', -1)).toEqual(DEFAULT_PAD_BINDINGS);
  });

  it('rebinding to the same button is a no-op', () => {
    expect(rebindPad(DEFAULT_PAD_BINDINGS, 'jump', PadButton.A)).toEqual(DEFAULT_PAD_BINDINGS);
  });

  it('clearPadBinding unbinds one action', () => {
    const b = clearPadBinding(DEFAULT_PAD_BINDINGS, 'melee');
    expect(b.melee).toEqual([]);
    expect(DEFAULT_PAD_BINDINGS.melee).toEqual([PadButton.RB]);
  });
});

describe('sanitizePadBindings', () => {
  it('defaults for missing or junk data', () => {
    for (const raw of [undefined, null, 'x', 3, [], { jump: 'A' }])
      expect(sanitizePadBindings(raw)).toEqual(DEFAULT_PAD_BINDINGS);
  });

  it('keeps a valid saved layout', () => {
    const saved = rebindPad(DEFAULT_PAD_BINDINGS, 'jump', PadButton.B);
    expect(sanitizePadBindings(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });

  it('drops bad entries per action, dedupes and caps the list', () => {
    const s = sanitizePadBindings({
      melee: [PadButton.R3, PadButton.R3],
      fire: [PadButton.Start],
      ads: [1.5],
      selectPistol: [PadButton.Left, PadButton.Down, PadButton.LB, PadButton.Right],
    });
    expect(s.melee).toEqual([PadButton.R3]);
    expect(s.fire).toEqual(DEFAULT_PAD_BINDINGS.fire);
    expect(s.ads).toEqual(DEFAULT_PAD_BINDINGS.ads);
    expect(s.selectPistol).toEqual([PadButton.Left, PadButton.Down, PadButton.LB]);
  });

  it('a missing action gets its default only if that button is free', () => {
    // An old save (no `melee` yet) where the player put jump on RB: melee stays unbound.
    const saved = clonePadBindings(rebindPad(DEFAULT_PAD_BINDINGS, 'jump', PadButton.RB));
    const raw = JSON.parse(JSON.stringify(saved)) as Record<string, unknown>;
    delete raw.melee;
    const s = sanitizePadBindings(raw);
    expect(s.jump).toEqual([PadButton.RB]);
    expect(s.melee).toEqual([]);
    expect(padBindingsConsistent(s)).toBe(true);
  });

  it('a conflicting hand-edited save falls back to the defaults', () => {
    const raw = { ...clonePadBindings(DEFAULT_PAD_BINDINGS), fire: [PadButton.A] };
    expect(sanitizePadBindings(raw)).toEqual(DEFAULT_PAD_BINDINGS);
  });
});

describe('labels', () => {
  it('names buttons Xbox-first with PlayStation in parentheses', () => {
    expect(padButtonLabel(PadButton.A)).toBe('A (Cross)');
    expect(padButtonLabel(PadButton.Y)).toBe('Y (Triangle)');
    expect(padButtonLabel(PadButton.RT)).toBe('RT (R2)');
    expect(padButtonLabel(PadButton.Up)).toBe('D-pad up');
    expect(padButtonLabel(42)).toBe('Button 42');
    expect(padButtonsLabel([PadButton.B, PadButton.X])).toBe('B (Circle), X (Square)');
    expect(padButtonsLabel([])).toBe('—');
  });
});
