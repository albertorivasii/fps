import { describe, expect, it } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { PROTOCOL_VERSION } from '@game/shared';
import type { JoinMsg } from '@game/shared';
import { clientIp, isPrivateIp, normalizeIp } from './clientIp';
import { evaluateJoin } from './handshake';
import type { JoinContext } from './handshake';
import { createInviteChecker } from './inviteCode';
import { normalizeNickname, uniqueNickname } from './nickname';
import { JOIN_BAN_MS, JOIN_FAILURE_LIMIT, JoinRateLimiter, MessageRateLimiter } from './rateLimit';

describe('invite code', () => {
  const check = createInviteChecker('open sesame');
  it('accepts only the exact code', () => {
    expect(check('open sesame')).toBe(true);
    for (const g of ['', 'open sesam', 'open sesame ', 'OPEN SESAME', 'x'.repeat(5000)]) {
      expect(check(g)).toBe(false);
    }
  });
});

describe('nickname', () => {
  it('accepts [A-Za-z0-9 _-]{1,16}, trimmed', () => {
    expect(normalizeNickname('Ace_1')).toBe('Ace_1');
    expect(normalizeNickname('  Big   Al-9 ')).toBe('Big Al-9');
    expect(normalizeNickname('a'.repeat(16))).toBe('a'.repeat(16));
  });
  it('rejects empty, too long, and bad characters', () => {
    for (const n of ['', '   ', 'a'.repeat(17), '<b>', 'héllo', 'a#2', 'tab\there', '💀']) {
      expect(normalizeNickname(n), n).toBeNull();
    }
  });
  it('suffixes duplicates case-insensitively', () => {
    expect(uniqueNickname('Ace', ['Bo'])).toBe('Ace');
    expect(uniqueNickname('Ace', ['ace'])).toBe('Ace#2');
    expect(uniqueNickname('Ace', ['Ace', 'Ace#2'])).toBe('Ace#3');
  });
});

describe('JoinRateLimiter', () => {
  it('bans an IP for 1 min after 10 failures in a minute', () => {
    expect(JOIN_FAILURE_LIMIT).toBe(10);
    expect(JOIN_BAN_MS).toBe(60_000);
    let t = 0;
    const rl = new JoinRateLimiter(() => t);
    for (let i = 0; i < JOIN_FAILURE_LIMIT - 1; i++)
      expect(rl.recordFailure('1.1.1.1')).toBe(false);
    expect(rl.isBlocked('1.1.1.1')).toBe(false);
    expect(rl.recordFailure('1.1.1.1')).toBe(true);
    expect(rl.isBlocked('1.1.1.1')).toBe(true);
    expect(rl.isBlocked('2.2.2.2')).toBe(false);
    t = JOIN_BAN_MS - 1;
    expect(rl.isBlocked('1.1.1.1')).toBe(true);
    t = JOIN_BAN_MS;
    expect(rl.isBlocked('1.1.1.1')).toBe(false);
  });
  it('forgets failures older than a minute', () => {
    let t = 0;
    const rl = new JoinRateLimiter(() => t);
    for (let i = 0; i < JOIN_FAILURE_LIMIT - 1; i++) rl.recordFailure('ip');
    t = 60_000;
    expect(rl.recordFailure('ip')).toBe(false);
    rl.prune();
    expect(rl.trackedIps).toBe(1);
    t = 200_000;
    rl.prune();
    expect(rl.trackedIps).toBe(0);
  });
});

describe('MessageRateLimiter', () => {
  it('allows 200 msgs/s steady but trips on a burst above it', () => {
    let t = 0;
    const rl = new MessageRateLimiter(() => t);
    // 3 s at 120 msg/s (60 Hz inputs + JSON + pings with headroom).
    for (let i = 0; i < 360; i++) {
      t = i * (1000 / 120);
      expect(rl.hit()).toBe(true);
    }
    let ok = true;
    for (let i = 0; i < 250 && ok; i++) ok = rl.hit();
    expect(ok).toBe(false);
  });
});

describe('clientIp', () => {
  const req = (remote: string, xff?: string) =>
    ({
      socket: { remoteAddress: remote },
      headers: xff ? { 'x-forwarded-for': xff } : {},
    }) as unknown as IncomingMessage;

  it('normalizes IPv4-mapped IPv6', () => {
    expect(normalizeIp('::ffff:10.0.0.2')).toBe('10.0.0.2');
    expect(isPrivateIp('::ffff:172.18.0.3')).toBe(true);
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('::1')).toBe(true);
  });
  it('auto: trusts the right-most X-Forwarded-For hop only from a private peer', () => {
    expect(clientIp(req('172.18.0.2', 'spoof, 203.0.113.9'), 'auto')).toBe('203.0.113.9');
    expect(clientIp(req('198.51.100.7', '1.2.3.4'), 'auto')).toBe('198.51.100.7');
    expect(clientIp(req('172.18.0.2'), 'auto')).toBe('172.18.0.2');
  });
  it('true / false override', () => {
    expect(clientIp(req('198.51.100.7', '1.2.3.4'), 'true')).toBe('1.2.3.4');
    expect(clientIp(req('172.18.0.2', '1.2.3.4'), 'false')).toBe('172.18.0.2');
  });
});

describe('evaluateJoin', () => {
  const join = (over: Partial<JoinMsg> = {}): JoinMsg => ({
    t: 'join',
    protocolVersion: PROTOCOL_VERSION,
    nickname: 'Ace',
    inviteCode: 'code',
    ...over,
  });
  const ctx = (over: Partial<JoinContext> = {}): JoinContext => ({
    ip: '1.1.1.1',
    limiter: new JoinRateLimiter(() => 0),
    checkInvite: (g) => g === 'code',
    playerCount: 0,
    maxPlayers: 6,
    takenNicknames: [],
    ...over,
  });

  it('accepts a good join and dedupes the nickname', () => {
    expect(evaluateJoin(join(), ctx())).toEqual({ ok: true, nickname: 'Ace' });
    expect(evaluateJoin(join(), ctx({ takenNicknames: ['Ace'] }))).toEqual({
      ok: true,
      nickname: 'Ace#2',
    });
  });
  it('rejects with each reason', () => {
    expect(evaluateJoin(join({ protocolVersion: 99 }), ctx())).toMatchObject({ reason: 'version' });
    expect(evaluateJoin(join({ inviteCode: 'nope' }), ctx())).toMatchObject({ reason: 'bad_code' });
    expect(evaluateJoin(join({ nickname: '<script>' }), ctx())).toMatchObject({
      reason: 'bad_nickname',
    });
    expect(evaluateJoin(join(), ctx({ playerCount: 6 }))).toMatchObject({ reason: 'full' });
  });
  it('bans after JOIN_FAILURE_LIMIT bad codes and then hides even a correct code', () => {
    const c = ctx();
    for (let i = 0; i < JOIN_FAILURE_LIMIT - 1; i++)
      expect(evaluateJoin(join({ inviteCode: 'x' }), c)).toMatchObject({ banned: false });
    expect(evaluateJoin(join({ inviteCode: 'x' }), c)).toMatchObject({
      reason: 'bad_code',
      banned: true,
    });
    expect(evaluateJoin(join(), c)).toMatchObject({ reason: 'rate_limited' });
  });
  it('does not count version or nickname failures toward the ban', () => {
    const c = ctx();
    for (let i = 0; i < 10; i++) {
      evaluateJoin(join({ protocolVersion: 0 }), c);
      evaluateJoin(join({ nickname: '' }), c);
    }
    expect(evaluateJoin(join(), c)).toMatchObject({ ok: true });
  });
});
