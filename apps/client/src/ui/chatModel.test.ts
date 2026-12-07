import { describe, expect, it } from 'vitest';
import { CHAT } from '@game/shared';
import {
  addChatLine,
  buildChatView,
  chatKeyAction,
  clearChat,
  createChatState,
  lineOpacity,
  outgoingChat,
} from './chatModel';
import { DEFAULT_SETTINGS, rebind, sanitizeSettings } from './settings';

const line = (text: string, at: number) => ({
  from: 2,
  name: 'Bo',
  color: '#2d8ae6',
  text,
  at,
});

describe('chat model', () => {
  it('shows the last CHAT.visibleLines lines and keeps at most CHAT.keepLines', () => {
    const s = createChatState();
    for (let i = 0; i < CHAT.keepLines + 10; i++) addChatLine(s, line(`m${i}`, 0));
    expect(s.lines).toHaveLength(CHAT.keepLines);
    const v = buildChatView(s, 0);
    expect(v.lines).toHaveLength(CHAT.visibleLines);
    expect(v.lines.at(-1)!.text).toBe(`m${CHAT.keepLines + 9}`);
    expect(new Set(s.lines.map((l) => l.key)).size).toBe(s.lines.length);
  });

  it('fades lines after CHAT.fadeAfterMs unless the input is open', () => {
    expect(lineOpacity(0)).toBe(1);
    expect(lineOpacity(CHAT.fadeAfterMs)).toBe(1);
    expect(lineOpacity(CHAT.fadeAfterMs + CHAT.fadeOutMs / 2)).toBeCloseTo(0.5);
    expect(lineOpacity(CHAT.fadeAfterMs + CHAT.fadeOutMs)).toBe(0);

    const s = createChatState();
    addChatLine(s, line('old', 0));
    addChatLine(s, line('new', 9000));
    const late = 0 + CHAT.fadeAfterMs + CHAT.fadeOutMs + 1;
    expect(buildChatView(s, late).lines.map((l) => l.text)).toEqual(['new']);
    s.open = true;
    const open = buildChatView(s, late);
    expect(open.open).toBe(true);
    expect(open.lines.map((l) => [l.text, l.opacity])).toEqual([
      ['old', 1],
      ['new', 1],
    ]);
  });

  it('clears everything on a new match / disconnect', () => {
    const s = createChatState();
    addChatLine(s, line('hi', 0));
    s.open = true;
    clearChat(s);
    expect(s.lines).toEqual([]);
    expect(s.open).toBe(false);
    expect(buildChatView(s, 0).lines).toEqual([]);
  });

  it('cleans outgoing text; empty means just close', () => {
    expect(outgoingChat('  hello \n there ')).toBe('hello there');
    expect(outgoingChat('   ')).toBeNull();
    expect(outgoingChat('')).toBeNull();
    expect(outgoingChat('x'.repeat(500))).toHaveLength(CHAT.maxChars);
  });

  it('maps keys: Enter opens (when allowed) and sends, Esc cancels', () => {
    const closed = { open: false, canOpen: true, inOtherField: false };
    expect(chatKeyAction({ code: 'Enter' }, closed)).toBe('open');
    expect(chatKeyAction({ code: 'NumpadEnter' }, closed)).toBe('open');
    expect(chatKeyAction({ code: 'Enter', repeat: true }, closed)).toBeNull();
    expect(chatKeyAction({ code: 'KeyW' }, closed)).toBeNull();
    expect(chatKeyAction({ code: 'Escape' }, closed)).toBeNull();
    expect(chatKeyAction({ code: 'Enter' }, { ...closed, canOpen: false })).toBeNull();
    expect(chatKeyAction({ code: 'Enter' }, { ...closed, inOtherField: true })).toBeNull();

    const open = { open: true, canOpen: true, inOtherField: false };
    expect(chatKeyAction({ code: 'Enter' }, open)).toBe('send');
    expect(chatKeyAction({ code: 'Escape' }, open)).toBe('cancel');
    expect(chatKeyAction({ code: 'KeyW' }, open)).toBeNull();
  });

  it('Enter is reserved: no default binding uses it and it cannot be bound', () => {
    const all = Object.values(DEFAULT_SETTINGS.input.bindings).flat();
    expect(all).not.toContain('Enter');
    const b = rebind(DEFAULT_SETTINGS.input.bindings, 'jump', 'Enter');
    expect(b).toEqual(DEFAULT_SETTINGS.input.bindings);
    const loaded = sanitizeSettings({ input: { bindings: { jump: ['Enter', 'Space'] } } });
    expect(loaded.input.bindings.jump).toEqual(['Space']);
  });
});
