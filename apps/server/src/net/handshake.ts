// Join handshake rules (doc 04 Join, doc 05 Security). Pure: the caller supplies room state.
import { PROTOCOL_VERSION } from '@game/shared';
import type { JoinMsg, JoinRejectReason } from '@game/shared';
import { normalizeNickname, uniqueNickname } from './nickname';
import type { JoinRateLimiter } from './rateLimit';

export interface JoinContext {
  ip: string;
  limiter: JoinRateLimiter;
  checkInvite: (guess: string) => boolean;
  playerCount: number;
  maxPlayers: number;
  takenNicknames: Iterable<string>;
}

export type JoinDecision =
  | { ok: true; nickname: string }
  | {
      ok: false;
      reason: JoinRejectReason;
      /** True when this attempt started a ban. */ banned?: boolean;
    };

/**
 * Order matters:
 * 1. rate_limited first, so a banned IP learns nothing else (not even whether its code was right).
 * 2. version before the code, so a stale tab gets "refresh the page" instead of a failure strike.
 * 3. bad_code (counts toward the ban), then bad_nickname, then full.
 */
export function evaluateJoin(msg: JoinMsg, ctx: JoinContext): JoinDecision {
  if (ctx.limiter.isBlocked(ctx.ip)) return { ok: false, reason: 'rate_limited' };
  if (msg.protocolVersion !== PROTOCOL_VERSION) return { ok: false, reason: 'version' };
  if (!ctx.checkInvite(msg.inviteCode)) {
    const banned = ctx.limiter.recordFailure(ctx.ip);
    return { ok: false, reason: 'bad_code', banned };
  }
  const name = normalizeNickname(msg.nickname);
  if (name === null) return { ok: false, reason: 'bad_nickname' };
  if (ctx.playerCount >= ctx.maxPlayers) return { ok: false, reason: 'full' };
  return { ok: true, nickname: uniqueNickname(name, ctx.takenNicknames) };
}
