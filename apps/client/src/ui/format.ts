// Display strings (pure).
import type { ClassId, JoinRejectReason, KillWeapon, SecondaryId } from '@game/shared';

export const CLASS_LABEL: Record<ClassId, string> = {
  sniper: 'Sniper',
  ar: 'Assault Rifle',
  smg: 'SMG',
  shotgun: 'Super Shotgun',
};
/** s17: the secondary picker's labels. */
export const SECONDARY_LABEL: Record<SecondaryId, string> = {
  pistol: 'Pistol',
  revolver: 'Revolver',
};
export const WEAPON_LABEL: Record<KillWeapon, string> = {
  sniper: 'Sniper',
  ar: 'AR',
  smg: 'SMG',
  pistol: 'Pistol',
  shotgun: 'Shotgun',
  rocket: 'Rocket',
  flamethrower: 'Flamethrower',
  revolver: 'Revolver',
  melee: 'Melee',
  grenade: 'Grenade',
  knife: 'Knife',
};

/** Doc 06 join errors. */
export const JOIN_ERROR: Record<JoinRejectReason, string> = {
  bad_code: 'Wrong invite code.',
  full: 'The server is full (6/6).',
  bad_nickname: 'Nicknames are 1–16 letters, numbers, spaces, _ or -.',
  version: 'The game was updated. Refresh the page.',
  rate_limited: 'Too many wrong codes. Try again in a few minutes.',
};

/** 125 -> "2:05". Negative clamps to 0. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** K/D = kills / max(deaths, 1), 2 decimals (doc 06). */
export const formatKd = (kills: number, deaths: number): string =>
  (kills / Math.max(deaths, 1)).toFixed(2);

/** 0.4567 -> "46%". */
export const formatPercent = (x: number): string => `${Math.round(x * 100)}%`;
