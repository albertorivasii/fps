// Invite code check (D7). Constant time in the length of the guess and the secret: both sides are
// hashed first, so timingSafeEqual always compares 32 bytes and length leaks nothing.
import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();

export function createInviteChecker(secret: string): (guess: string) => boolean {
  const want = digest(secret);
  return (guess: string) => timingSafeEqual(digest(guess), want);
}
