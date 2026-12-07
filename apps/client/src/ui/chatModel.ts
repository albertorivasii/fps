// Text chat (protocol v8), pure logic: the line list, fading, and what a key press means.
// The DOM side is chat.ts. Nothing here survives a disconnect or a new match (no history).
import { CHAT, sanitizeChatText } from '@game/shared';
import type { PlayerId } from '@game/shared';

export interface ChatLine {
  key: number;
  from: PlayerId;
  name: string;
  /** CSS color of the sender's player color, or null (unknown / out of palette). */
  color: string | null;
  text: string;
  /** Client clock (ms) when it arrived. */
  at: number;
}

export interface ChatState {
  lines: ChatLine[];
  /** The input is open (typing). */
  open: boolean;
  nextKey: number;
}

export interface ChatLineView {
  key: number;
  name: string;
  color: string | null;
  text: string;
  /** 0..1. Lines at 0 are left out of the view. */
  opacity: number;
}

export interface ChatView {
  open: boolean;
  lines: ChatLineView[];
}

export function createChatState(): ChatState {
  return { lines: [], open: false, nextKey: 1 };
}

export function addChatLine(s: ChatState, line: Omit<ChatLine, 'key'>): void {
  s.lines.push({ ...line, key: s.nextKey++ });
  if (s.lines.length > CHAT.keepLines) s.lines.splice(0, s.lines.length - CHAT.keepLines);
}

/** New match or disconnect: the chat starts empty. */
export function clearChat(s: ChatState): void {
  s.lines = [];
  s.open = false;
}

/** Opacity of a line `age` ms old while the input is closed: full, then a linear fade to 0. */
export function lineOpacity(ageMs: number): number {
  if (ageMs <= CHAT.fadeAfterMs) return 1;
  return Math.max(0, 1 - (ageMs - CHAT.fadeAfterMs) / CHAT.fadeOutMs);
}

/** The last CHAT.visibleLines lines; all fully shown while typing, otherwise faded by age. */
export function buildChatView(s: ChatState, now: number): ChatView {
  const recent = s.lines.slice(-CHAT.visibleLines);
  const lines = recent
    .map((l) => ({
      key: l.key,
      name: l.name,
      color: l.color,
      text: l.text,
      opacity: s.open ? 1 : lineOpacity(now - l.at),
    }))
    .filter((l) => l.opacity > 0);
  return { open: s.open, lines };
}

/** What to send for the typed text, or null to just close (empty after cleaning). */
export function outgoingChat(raw: string): string | null {
  const t = sanitizeChatText(raw);
  return t === '' ? null : t;
}

export type ChatKeyAction = 'open' | 'send' | 'cancel' | null;

export interface ChatKeyContext {
  /** The chat input is open. */
  open: boolean;
  /** Chat may open now: joined, no Esc menu / settings / key capture in the way. */
  canOpen: boolean;
  /**
   * The key went to another text field or select (the join form, lobby settings), which keeps
   * its own Enter.
   */
  inOtherField: boolean;
}

const isEnter = (code: string) => code === 'Enter' || code === 'NumpadEnter';

/** Keys that the chat reserves (can't be bound to game actions). */
export const CHAT_RESERVED_CODES: readonly string[] = ['Enter', 'NumpadEnter'];

/** Maps a keydown to a chat action. Enter opens / sends, Esc cancels. */
export function chatKeyAction(
  e: { code: string; repeat?: boolean },
  ctx: ChatKeyContext,
): ChatKeyAction {
  if (ctx.open) {
    if (isEnter(e.code)) return 'send';
    if (e.code === 'Escape') return 'cancel';
    return null;
  }
  if (isEnter(e.code) && !e.repeat && ctx.canOpen && !ctx.inOtherField) return 'open';
  return null;
}
