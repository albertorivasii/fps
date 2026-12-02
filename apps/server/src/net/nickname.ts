// Nickname rules (doc 04 Join, doc 05 Security): [A-Za-z0-9 _-]{1,16}, duplicates get "#2", "#3"...
import { NICKNAME } from '@game/shared';

/** Trims surrounding spaces and collapses inner runs. Returns null if the result is invalid. */
export function normalizeNickname(raw: string): string | null {
  const name = raw.trim().replace(/ {2,}/g, ' ');
  if (name.length < NICKNAME.minLength || name.length > NICKNAME.maxLength) return null;
  if (!NICKNAME.pattern.test(name)) return null;
  return name;
}

/**
 * Returns `name`, or `name#2`, `name#3`... so it differs (case-insensitively) from every name in
 * `taken`. The suffix may take the result past 16 characters; it's server-generated, so that's fine.
 */
export function uniqueNickname(name: string, taken: Iterable<string>): string {
  const lower = new Set([...taken].map((n) => n.toLowerCase()));
  if (!lower.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name}#${i}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
}
