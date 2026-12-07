// Text chat (protocol v8): sanitise, rate-limit, relay to everyone in the room (sender included).
// No history is kept: a line exists only in the frames that carry it.
import { CHAT, sanitizeChatText } from '@game/shared';
import type { ChatRelayMsg, PlayerId } from '@game/shared';

/** Sliding-window limit: at most CHAT.burst messages per player in any CHAT.windowMs. */
export class ChatLimiter {
  private readonly sent = new Map<PlayerId, number[]>();

  constructor(
    private readonly burst: number = CHAT.burst,
    private readonly windowMs: number = CHAT.windowMs,
  ) {}

  /** True (and counts it) if `id` may send a message at `nowMs`. */
  allow(id: PlayerId, nowMs: number): boolean {
    const times = (this.sent.get(id) ?? []).filter((t) => nowMs - t < this.windowMs);
    const ok = times.length < this.burst;
    if (ok) times.push(nowMs);
    this.sent.set(id, times);
    return ok;
  }

  forget(id: PlayerId): void {
    this.sent.delete(id);
  }
}

/**
 * Builds the relayed message for `text` from `from`, or null if it must be dropped (empty after
 * sanitising, or over the rate limit). Drops are silent: the socket stays open.
 */
export function prepareChat(
  limiter: ChatLimiter,
  from: PlayerId,
  text: string,
  nowMs: number,
): ChatRelayMsg | null {
  const clean = sanitizeChatText(text);
  if (clean === '') return null;
  if (!limiter.allow(from, nowMs)) return null;
  return { t: 'chat', from, text: clean };
}
