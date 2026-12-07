// Text chat tuning (protocol v8). The runtime source of truth. If you change a number here, update
// doc 04 / doc 11 in the same commit. The server keeps no chat history: it only relays.

export const CHAT = {
  /** Longest message after sanitising, in characters (code points). Longer text is cut. */
  maxChars: 120,
  /** Rate limit per player: at most `burst` messages in any `windowMs`. Excess is dropped silently. */
  burst: 5,
  windowMs: 5000,
  /** Client: lines shown in the chat box. */
  visibleLines: 8,
  /** Client: a line fades out this long after it arrived (while the input is closed). */
  fadeAfterMs: 8000,
  /** Client: how long the fade-out itself takes. */
  fadeOutMs: 1000,
  /** Client: lines kept in memory (cleared on match start and disconnect). */
  keepLines: 50,
} as const;
