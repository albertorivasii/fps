// Text chat helpers (protocol v8). Pure; used by the server before relaying and by the client
// before sending.
import { CHAT } from '../config/chat';

// C0/C1 control characters, plus bidi overrides/isolates and line/paragraph separators, which
// could reorder or break other players' chat lines.
// eslint-disable-next-line no-control-regex
const STRIP = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * Cleans a chat message: control characters become spaces, runs of whitespace collapse, the ends
 * are trimmed and the text is cut to CHAT.maxChars code points (never splitting a surrogate pair).
 * Returns '' when nothing is left (the message is then dropped).
 */
export function sanitizeChatText(raw: string, maxChars: number = CHAT.maxChars): string {
  const flat = raw.replace(STRIP, ' ').replace(/\s+/g, ' ').trim();
  const cps = Array.from(flat);
  return cps.length <= maxChars ? flat : cps.slice(0, maxChars).join('').trimEnd();
}
