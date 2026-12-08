// Flamethrower (s15, doc 08): the flame cone, its damage falloff, afterburn and event batching.
// Server-only. The cone is tested against lag-compensated hitboxes like a shot; the map blocks it
// (no wall penetration): a target needs a clear line from the eye to its body centre or head.
import { DEG2RAD, FLAME, lineOfSight, secToTicks } from '@game/shared';
import type { PhysicsWorld, PlayerId, PlayerState, V3 } from '@game/shared';
import type { Target } from './hitscan';

export const AFTERBURN_TICKS = secToTicks(FLAME.afterburnSec);
export const AFTERBURN_INTERVAL_TICKS = secToTicks(FLAME.afterburnIntervalSec);
export const FLAME_EVENT_BATCH_TICKS = Math.max(1, secToTicks(FLAME.eventBatchSec));
const COS_HALF = Math.cos(FLAME.coneHalfAngleDeg * DEG2RAD);
/** Points sampled along each target's body core (feet-end of the body capsule up to the head). */
const CORE_SAMPLES = 6;

export interface FlameHit {
  id: PlayerId;
  /** Distance from the eye to the target's nearest body point in the cone (m). */
  dist: number;
}

/** Flame damage per tick at `dist`: full at the muzzle, linear to `falloffMinMult` at `rangeM`. */
export function flameDamageAt(dist: number): number {
  const t = Math.min(1, Math.max(0, dist / FLAME.rangeM));
  return FLAME.damagePerTick * (1 + (FLAME.falloffMinMult - 1) * t);
}

/**
 * Players the flame from `origin` along unit `dir` touches this tick: some point of their body core
 * (from the bottom of the body capsule to the head centre, padded by the body radius) lies within
 * `FLAME.rangeM` and within `FLAME.coneHalfAngleDeg` of the aim, and the map leaves a clear line from
 * `origin` to their body centre or their head. Nearest first.
 */
export function flameHits(
  world: PhysicsWorld,
  origin: V3,
  dir: V3,
  targets: readonly Target[],
): FlameHit[] {
  const out: FlameHit[] = [];
  for (const t of targets) {
    const hb = t.hb;
    const r = hb.bodyRadius;
    let best = Infinity;
    for (let i = 0; i < CORE_SAMPLES; i++) {
      const k = i / (CORE_SAMPLES - 1);
      const px = hb.bodyA.x + (hb.headCenter.x - hb.bodyA.x) * k - origin.x;
      const py = hb.bodyA.y + (hb.headCenter.y - hb.bodyA.y) * k - origin.y;
      const pz = hb.bodyA.z + (hb.headCenter.z - hb.bodyA.z) * k - origin.z;
      const d = Math.hypot(px, py, pz);
      if (d - r > FLAME.rangeM) continue;
      if (d > r) {
        // Inside the cone once the body's radius is allowed for (angle to the axis minus its half-width).
        const cos = (px * dir.x + py * dir.y + pz * dir.z) / d;
        const angle = Math.acos(Math.min(1, Math.max(-1, cos)));
        const pad = Math.asin(Math.min(1, r / d));
        if (Math.cos(Math.max(0, angle - pad)) < COS_HALF) continue;
      }
      best = Math.min(best, Math.max(0, d - r));
    }
    if (best === Infinity) continue;
    const mid = {
      x: (hb.bodyA.x + hb.bodyB.x) / 2,
      y: (hb.bodyA.y + hb.bodyB.y) / 2,
      z: (hb.bodyA.z + hb.bodyB.z) / 2,
    };
    if (!lineOfSight(world, origin, mid) && !lineOfSight(world, origin, hb.headCenter)) continue;
    out.push({ id: t.id, dist: best });
  }
  return out.sort((a, b) => a.dist - b.dist);
}

/**
 * Sets `victim` on fire by `ownerId` at `tick`, or refreshes the fire: it burns `FLAME.afterburnSec`
 * from now, the last attacker owns it, and the damage cadence carries on (refresh, never stack).
 */
export function ignite(victim: PlayerState, ownerId: PlayerId, tick: number): void {
  const untilTick = tick + AFTERBURN_TICKS;
  if (victim.burn) {
    victim.burn.ownerId = ownerId;
    victim.burn.untilTick = untilTick;
  } else victim.burn = { ownerId, nextTick: tick + AFTERBURN_INTERVAL_TICKS, untilTick };
}

/**
 * One tick of afterburn for `s`: returns the owner to credit if the fire deals its damage on this
 * tick (`FLAME.afterburnDamage`), else null. Clears the fire once it is out or the player is dead.
 */
export function afterburnDue(s: PlayerState, tick: number): PlayerId | null {
  const b = s.burn;
  if (!b) return null;
  if (!s.alive || tick > b.untilTick) {
    s.burn = null;
    return null;
  }
  if (tick < b.nextTick) return null;
  b.nextTick += AFTERBURN_INTERVAL_TICKS;
  return b.ownerId;
}

/** Flame damage dealt to one victim, not yet announced. */
export interface PendingFlame {
  attackerId: PlayerId;
  victimId: PlayerId;
  damage: number;
  from: V3;
  firstTick: number;
}

/**
 * Batches flamethrower hitConfirm / damaged events (60 damage ticks a second would be 60 events):
 * damage per attacker and victim is summed and announced at most every FLAME.eventBatchSec, or at
 * once when it kills.
 */
export class FlameEvents {
  private readonly pending = new Map<number, PendingFlame>();

  private static key(attackerId: PlayerId, victimId: PlayerId): number {
    return attackerId * 256 + victimId;
  }

  add(attackerId: PlayerId, victimId: PlayerId, damage: number, from: V3, tick: number): void {
    const k = FlameEvents.key(attackerId, victimId);
    const p = this.pending.get(k);
    if (p) {
      p.damage += damage;
      p.from = { ...from };
    } else
      this.pending.set(k, { attackerId, victimId, damage, from: { ...from }, firstTick: tick });
  }

  /** Removes and returns the pending entry of one attacker and victim. */
  take(attackerId: PlayerId, victimId: PlayerId): PendingFlame | undefined {
    const k = FlameEvents.key(attackerId, victimId);
    const p = this.pending.get(k);
    this.pending.delete(k);
    return p;
  }

  /** Removes and returns every entry that has waited a full batch at `tick`. */
  due(tick: number): PendingFlame[] {
    const out: PendingFlame[] = [];
    for (const [k, p] of this.pending)
      if (tick - p.firstTick >= FLAME_EVENT_BATCH_TICKS - 1) {
        out.push(p);
        this.pending.delete(k);
      }
    return out;
  }

  forget(id: PlayerId): void {
    for (const [k, p] of this.pending)
      if (p.attackerId === id || p.victimId === id) this.pending.delete(k);
  }

  clear(): void {
    this.pending.clear();
  }
}
