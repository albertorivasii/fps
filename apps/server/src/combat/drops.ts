// Weapon drops and pickups (doc 09, D24). Server-authoritative; clients see drops via snapshots.
// A drop is a class primary (the Super Shotgun is one since s13), or the special gun (Rocket
// Launcher or, s15, Flamethrower) dropped by a player who died carrying one.
import {
  DROPS,
  reserveCapRounds,
  WEAPONS,
  hasButton,
  raycastWorld,
  secToTicks,
  Button,
  SWAP_TICKS,
  giveSpecialAmmo,
  isSpecialWeaponId,
} from '@game/shared';
import type {
  AmmoState,
  ClassId,
  DropId,
  DropWeaponId,
  PhysicsWorld,
  PlayerState,
  SecondaryId,
  SnapshotDrop,
  V3,
} from '@game/shared';

export const DROP_DESPAWN_TICKS = secToTicks(DROPS.despawnSec);

export interface Drop {
  id: DropId;
  cls: DropWeaponId;
  pos: V3;
  /** Primary ammo carried by the drop. */
  ammo: AmmoState;
  /**
   * Secondary ammo carried by the drop, counted in pistol rounds (1 pistol mag = 1 mag of any
   * secondary, s17), takeable by anyone.
   */
  pistolRounds: number;
  createdTick: number;
}

/** Reserve cap: 3 mags, or the gun's spare mags when it spawns with more (Super Shotgun: 4). */
const reserveCap = (cls: ClassId | SecondaryId): number => reserveCapRounds(cls);

/** Drop position snapped to the ground below `pos` (doc 09). */
export function groundBelow(world: PhysicsWorld, pos: V3): V3 {
  const from = { x: pos.x, y: pos.y + 0.5, z: pos.z };
  const hit = raycastWorld(world, from, { x: 0, y: -1, z: 0 }, 60);
  return { x: pos.x, y: hit ? hit.point.y : pos.y, z: pos.z };
}

/** Moves up to `max` rounds out of `from` (reserve first, then the mag). Returns the amount moved. */
function takeRounds(from: AmmoState, max: number): number {
  const n = Math.max(0, Math.min(max, from.mag + from.reserve));
  const fromReserve = Math.min(n, from.reserve);
  from.reserve -= fromReserve;
  from.mag -= n - fromReserve;
  return n;
}

/**
 * Moves the drop's secondary mag into `p`'s secondary reserve, up to the cap. `d.pistolRounds` counts
 * pistol rounds; for another secondary (s17 revolver) they convert by magazine size, so one drop is
 * one mag of whichever secondary the taker carries.
 */
function takeSecondaryMag(d: Drop, p: PlayerState): void {
  const w = p.weapon;
  const sec = w.secondary;
  const room = reserveCap(sec) - w.pistolAmmo.reserve;
  if (d.pistolRounds <= 0 || room <= 0) return;
  const perRound = WEAPONS.pistol.magSize / WEAPONS[sec].magSize; // pistol rounds per round of `sec`
  const n = Math.min(Math.floor(d.pistolRounds / perRound + 1e-9), room);
  if (n <= 0) return;
  w.pistolAmmo.reserve += n;
  d.pistolRounds = Math.max(0, d.pistolRounds - Math.ceil(n * perRound - 1e-9));
}

type ClassDrop = Drop & { cls: ClassId };
const isClassDrop = (d: Drop): d is ClassDrop => !isSpecialWeaponId(d.cls);

export interface PickupEvents {
  /** Player swapped primaries with a drop (hold E). */
  swapped: { playerId: number; from: ClassId; to: ClassId }[];
}

export class DropManager {
  private drops: Drop[] = [];
  private nextId = 1;
  /** Per player: drop being held E on, and for how many ticks. */
  private readonly holds = new Map<number, { dropId: DropId; ticks: number }>();

  list(): readonly Drop[] {
    return this.drops;
  }

  clear(): void {
    this.drops = [];
    this.holds.clear();
  }

  forget(playerId: number): void {
    this.holds.delete(playerId);
  }

  snapshot(): SnapshotDrop[] {
    return this.drops.map((d) => ({ id: d.id, cls: d.cls, pos: { ...d.pos } }));
  }

  private allocId(): DropId {
    const used = new Set(this.drops.map((d) => d.id));
    for (let i = 0; i < 0xffff; i++) {
      const id = this.nextId;
      this.nextId = id >= 0xffff ? 1 : id + 1;
      if (!used.has(id)) return id;
    }
    throw new Error('no free drop id');
  }

  /** Adds a drop, evicting the oldest past the cap of 12. */
  add(cls: DropWeaponId, pos: V3, ammo: AmmoState, pistolRounds: number, tick: number): Drop {
    const d: Drop = {
      id: this.allocId(),
      cls,
      pos,
      ammo: { ...ammo },
      pistolRounds,
      createdTick: tick,
    };
    this.drops.push(d);
    while (this.drops.length > DROPS.maxDrops) this.drops.shift();
    return d;
  }

  /**
   * The dead player's primary drops where they died, with the ammo it had (at least 1 mag), plus
   * 1 pistol mag (doc 09). A special gun (Rocket Launcher, Flamethrower) with rounds or fuel left
   * drops next to it as its own drop, with exactly what it had (no pistol mag, no minimum).
   */
  dropOnDeath(world: PhysicsWorld, victim: PlayerState, tick: number): Drop {
    const w = victim.weapon;
    const cls = w.primary;
    const ammo = { ...w.primaryAmmo };
    if (ammo.mag + ammo.reserve === 0) {
      ammo.mag = WEAPONS[cls].magSize * DROPS.minMagsWhenEmpty;
    }
    const pistol = WEAPONS.pistol.magSize * DROPS.pistolMagsPerDrop;
    const pos = groundBelow(world, victim.pos);
    const special = w.specialAmmo;
    if (special && special.mag + special.reserve > 0)
      this.add(special.weapon, { ...pos }, { mag: special.mag, reserve: special.reserve }, 0, tick);
    return this.add(cls, pos, ammo, pistol, tick);
  }

  /** Despawns drops older than 30 s. */
  expire(tick: number): void {
    this.drops = this.drops.filter((d) => tick - d.createdTick < DROP_DESPAWN_TICKS);
  }

  private inRange(p: PlayerState, d: Drop): boolean {
    return (
      Math.hypot(p.pos.x - d.pos.x, p.pos.z - d.pos.z) <= DROPS.pickupRadiusM &&
      Math.abs(p.pos.y - d.pos.y) <= 1.2
    );
  }

  /**
   * One tick of pickups for every living player (doc 09 table):
   * - walking over a same-class drop takes its ammo up to the reserve cap; it disappears when emptied;
   * - walking over any drop takes its pistol mag up to the cap;
   * - holding E (Interact) for 18 ticks on a different-class drop swaps primaries for this life;
   * - walking over a special drop (Rocket Launcher, Flamethrower) takes it with the rounds it has
   *   (or tops up the same gun already carried, up to full; a different special gun carried is
   *   replaced, s15); it goes into the special slot, so the primary is kept.
   * `buttons` is the player's latest input buttons (`state.prevButtons` after stepPlayer).
   */
  update(players: Iterable<PlayerState>, tick: number): PickupEvents {
    const ev: PickupEvents = { swapped: [] };
    for (const p of players) {
      if (!p.alive) {
        this.holds.delete(p.id);
        continue;
      }
      const w = p.weapon;
      let swapCandidate: ClassDrop | null = null;
      for (const d of this.drops) {
        if (!this.inRange(p, d)) continue;
        // Secondary mag: anyone. The drop holds it as pistol rounds; a revolver carrier (s17) gets
        // the same share of a revolver mag (12 pistol rounds = 6 revolver rounds).
        takeSecondaryMag(d, p);
        if (!isClassDrop(d)) {
          if (isSpecialWeaponId(d.cls))
            takeRounds(d.ammo, giveSpecialAmmo(p, { weapon: d.cls, ...d.ammo }, tick));
        } else if (d.cls === w.primary) {
          const room = reserveCap(w.primary) - w.primaryAmmo.reserve;
          if (room > 0) w.primaryAmmo.reserve += takeRounds(d.ammo, room);
        } else if (!swapCandidate) {
          swapCandidate = d;
        }
      }
      this.drops = this.drops.filter((d) => d.ammo.mag + d.ammo.reserve > 0);

      // Hold E to swap.
      const holding = hasButton(p.prevButtons, Button.Interact) && swapCandidate !== null;
      if (!holding || !swapCandidate) {
        this.holds.delete(p.id);
        continue;
      }
      const h = this.holds.get(p.id);
      const ticks = h && h.dropId === swapCandidate.id ? h.ticks + 1 : 1;
      if (ticks < DROPS.interactHoldTicks) {
        this.holds.set(p.id, { dropId: swapCandidate.id, ticks });
        continue;
      }
      this.holds.delete(p.id);
      const target = swapCandidate;
      const fromCls = w.primary;
      const mine = { ...w.primaryAmmo };
      // Take the drop's gun and ammo; leave ours in its place.
      this.drops = this.drops.filter((d) => d !== target);
      if (mine.mag + mine.reserve > 0) this.add(fromCls, { ...target.pos }, mine, 0, tick);
      w.primary = target.cls;
      w.primaryAmmo = { ...target.ammo };
      w.active = 'primary';
      w.reloadEndTick = null;
      w.swapEndTick = tick + SWAP_TICKS;
      w.burstCount = 0;
      ev.swapped.push({ playerId: p.id, from: fromCls, to: target.cls });
    }
    return ev;
  }
}
