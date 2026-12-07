// Damage numbers next to the hit marker (doc 11). Pure logic, no DOM: hitConfirm events in, a short
// list of display-ready numbers out. view.ts renders them into a small pool of elements.
import type { PlayerId } from '@game/shared';

/** A number fades out (and floats up) over this long after its last hit. */
export const DAMAGE_NUMBER_MS = 700;
/** Hits on the same target within this window add up into one number. */
export const DAMAGE_MERGE_MS = 500;
/** How far a number floats up over its fade, in px. */
export const DAMAGE_RISE_PX = 20;
/** At most this many numbers at once (the oldest is dropped); also the DOM pool size. */
export const DAMAGE_NUMBERS_MAX = 4;
/** Older numbers (other targets) stack this far above the newest one, in px. */
export const DAMAGE_NUMBER_STACK_PX = 18;
/** Each hit briefly scales the number up by this much, easing back over DAMAGE_POP_MS. */
export const DAMAGE_POP_SCALE = 0.25;
export const DAMAGE_POP_MS = 120;

export type DamageKind = 'body' | 'head' | 'kill';

/** Colour priority when hits merge: a kill beats a headshot beats a body hit. */
const RANK: Record<DamageKind, number> = { body: 0, head: 1, kill: 2 };

export interface DamageNumber {
  key: number;
  targetId: PlayerId;
  /** Running total of the merged hits (unrounded; rounded only for display). */
  total: number;
  kind: DamageKind;
  /** Time of the last merged hit (ms); the fade restarts from here. */
  at: number;
}

export interface DamageHit {
  targetId: PlayerId;
  damage: number;
  headshot: boolean;
  killed: boolean;
}

export interface DamageNumberView {
  key: number;
  /** Whole number, e.g. "102". */
  text: string;
  kind: DamageKind;
  opacity: number;
  /** Upward offset in px (0 at the hit, DAMAGE_RISE_PX at the end of the fade). */
  risePx: number;
  scale: number;
}

let nextKey = 0;

export const hitKind = (h: Pick<DamageHit, 'headshot' | 'killed'>): DamageKind =>
  h.killed ? 'kill' : h.headshot ? 'head' : 'body';

/**
 * Adds one hitConfirm. A hit on a target whose number was last hit less than DAMAGE_MERGE_MS ago
 * adds to that number (colour = the highest of kill > head > body seen) and restarts its fade;
 * otherwise a new number starts. Mutates and returns `list`.
 */
export function addDamageHit(list: DamageNumber[], hit: DamageHit, now: number): DamageNumber[] {
  const dmg = Number.isFinite(hit.damage) ? Math.max(0, hit.damage) : 0;
  const kind = hitKind(hit);
  const open = list.find((n) => n.targetId === hit.targetId && now - n.at < DAMAGE_MERGE_MS);
  if (open) {
    open.total += dmg;
    if (RANK[kind] > RANK[open.kind]) open.kind = kind;
    open.at = now;
    // Keep the active number last, so it draws on top and is the one dropped last.
    list.splice(list.indexOf(open), 1);
    list.push(open);
  } else {
    list.push({ key: ++nextKey, targetId: hit.targetId, total: dmg, kind, at: now });
    if (list.length > DAMAGE_NUMBERS_MAX) list.splice(0, list.length - DAMAGE_NUMBERS_MAX);
  }
  return list;
}

/** Drops faded-out numbers. Mutates and returns `list`. */
export function pruneDamageNumbers(list: DamageNumber[], now: number): DamageNumber[] {
  for (let i = list.length - 1; i >= 0; i--)
    if (now - list[i]!.at >= DAMAGE_NUMBER_MS) list.splice(i, 1);
  return list;
}

/**
 * Display values at `now`. Opacity holds near full for the first part of the fade and then drops
 * (1 - t^2), the number rises linearly. Empty when the "Damage numbers" setting is off.
 */
export function damageNumberViews(
  list: readonly DamageNumber[],
  now: number,
  enabled: boolean,
): DamageNumberView[] {
  if (!enabled) return [];
  const out: DamageNumberView[] = [];
  for (const n of list) {
    const age = Math.max(0, now - n.at);
    if (age >= DAMAGE_NUMBER_MS) continue;
    const t = age / DAMAGE_NUMBER_MS;
    out.push({
      key: n.key,
      text: String(Math.round(n.total)),
      kind: n.kind,
      opacity: 1 - t * t,
      risePx: DAMAGE_RISE_PX * t,
      scale: 1 + DAMAGE_POP_SCALE * Math.max(0, 1 - age / DAMAGE_POP_MS),
    });
  }
  return out;
}
