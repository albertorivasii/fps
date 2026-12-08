// Track D: server combat. Plugs into the room only through RoomHooks (no edits to the tick loop).
// - onWeaponStep: lag-compensated hitscan and melee, damage, hitConfirm/damaged/kill events, stats.
// - afterTick: projectiles (grenade and rocket blasts, knife hits), afterburn, batched flame events,
//   shield regen, pickups, health packs, drop despawn, then record lag-comp history.
// - flame (s15): the Flamethrower's cone burns every tick its trigger is held (`result.flaming`).
// - drops: snapshot entries. pickups: which map weapon pickups and health packs are on their pad.
// - projectiles: the live thrown grenades and knives (v11) and rockets (v12).
// Match rules (scoring, respawn timers, phases) belong to track E, reached through `onKill`.
// Team Deathmatch (s16): `room.match.isFriendly` turns friendly fire off for every source. Hitscan,
// pellets, melee and flame skip teammates (bullets pass through them); projectiles fly through them;
// splash and afterburn never damage them. Self-damage still applies.
import {
  bodyZoneMultiplier,
  FLAME,
  KNIFE,
  damageAtRange,
  applyDamage,
  eyePos,
  viewDir,
  MELEE,
  regenShield,
  TICK_DT,
  weaponStats,
} from '@game/shared';
import type {
  KillWeapon,
  WeaponId,
  PlayerId,
  PlayerState,
  ShotFired,
  SnapshotDrop,
  SnapshotProjectile,
  V3,
  WeaponStepResult,
  InputCmd,
} from '@game/shared';
import type { Room, RoomHooks } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { DropManager } from './drops';
import { WeaponPickups } from './pickups';
import { HealthPacks } from './healthPacks';
import { ProjectileManager } from './projectiles';
import type { ProjectileEvent } from './projectiles';
import { HitboxHistory, rewindTick } from './history';
import { resolveHitscan, resolveMelee, yawToward } from './hitscan';
import type { ShotHit, Target } from './hitscan';
import { StatsBook } from './stats';
import { FlameEvents, afterburnDue, flameDamageAt, flameHits, ignite } from './flame';
import type { PendingFlame } from './flame';
import type { CombatStats } from './stats';

export { DropManager } from './drops';
export { WeaponPickups, pickupRespawnTicks } from './pickups';
export { HealthPacks, HEALTH_PACK_RESPAWN_TICKS } from './healthPacks';
export {
  ProjectileManager,
  blastDamage,
  blastHits,
  rocketBlastHits,
  rocketSplashDamage,
  ROCKET_MAX_FLIGHT_TICKS,
  GRENADE_FUSE_TICKS,
  GRENADE_MAX_FLIGHT_TICKS,
  KNIFE_STUCK_TICKS,
} from './projectiles';
export type { Projectile, ProjectileEvent, BlastHit } from './projectiles';
export {
  flameHits,
  flameDamageAt,
  ignite,
  afterburnDue,
  FlameEvents,
  AFTERBURN_TICKS,
  AFTERBURN_INTERVAL_TICKS,
  FLAME_EVENT_BATCH_TICKS,
} from './flame';
export type { FlameHit, PendingFlame } from './flame';
export { HitboxHistory, rewindTick, MAX_REWIND_TICKS, HISTORY_TICKS } from './history';
export { resolveHitscan, resolveMelee, yawToward, MAX_SHOT_DISTANCE } from './hitscan';
export type { CombatStats } from './stats';
export { composeHooks } from './hooks';

/** True if the weapon's bullets go through walls (s14: every hitscan gun sets `wallMultiplier`). */
function penetrates(weapon: WeaponId): boolean {
  return weaponStats(weapon).wallMultiplier !== undefined;
}

/** Damage factor after passing through `walls` walls: the weapon's `wallMultiplier` per wall. */
export function wallFactor(weapon: WeaponId, walls: number | undefined): number {
  const m = weaponStats(weapon).wallMultiplier;
  if (!walls || m === undefined) return 1;
  return m ** walls;
}

export interface KillReport {
  killerId: PlayerId;
  victimId: PlayerId;
  weapon: KillWeapon;
  headshot: boolean;
  tick: number;
}

export interface CombatOptions {
  /** Called after a kill was applied and announced (track E: room.match.recordKill). */
  onKill?(room: Room, kill: KillReport): void;
}

export class Combat {
  readonly history = new HitboxHistory();
  readonly dropManager = new DropManager();
  readonly pickups = new WeaponPickups();
  readonly healthPacks = new HealthPacks();
  readonly projectiles = new ProjectileManager();
  private readonly book = new StatsBook();
  /** Flamethrower damage waiting for its batched hitConfirm / damaged events (s15). */
  private readonly flameEvents = new FlameEvents();
  readonly hooks: Required<RoomHooks>;

  constructor(private readonly opts: CombatOptions = {}) {
    this.hooks = {
      onWeaponStep: (room, player, result, input, tick) =>
        this.onWeaponStep(room, player, result, input, tick),
      afterTick: (room, tick) => this.afterTick(room, tick),
      drops: () => this.drops(),
      pickups: (room, tick) => this.pickupBits(room, tick),
      projectiles: () => this.projectileSnapshot(),
    };
  }

  // Lifecycle (structurally matches track E's RoomOptions.combat).
  stats(id: PlayerId): CombatStats | undefined {
    return this.book.get(id);
  }
  resetStats(): void {
    this.book.reset();
  }
  forget(id: PlayerId): void {
    this.history.forget(id);
    this.dropManager.forget(id);
    this.projectiles.forget(id);
    this.flameEvents.forget(id);
  }
  /**
   * Match start and end: no drops, no thrown projectiles, and every map weapon pickup back on its
   * pad.
   */
  clearDrops(): void {
    this.dropManager.clear();
    this.projectiles.clear();
    this.flameEvents.clear();
    this.pickups.reset();
    this.healthPacks.reset();
  }

  /** Snapshot bitmask: weapon pickups in bits 0..7, health packs in bits 8..15 (v10). */
  pickupBits(room: Room, tick: number): number {
    if (this.pickups.mapOf() !== room.map) this.pickups.reset(room.map);
    if (this.healthPacks.mapOf() !== room.map) this.healthPacks.reset(room.map);
    return this.pickups.bits(tick) | this.healthPacks.bits(tick);
  }

  drops(): SnapshotDrop[] {
    return this.dropManager.snapshot();
  }

  /** Snapshot entries for thrown projectiles (v11). Call once per broadcast (drops ended ones). */
  projectileSnapshot(): SnapshotProjectile[] {
    return this.projectiles.snapshot();
  }

  /** Living targets other than `shooter` and its teammates, with hitboxes rewound to `atTick`. */
  private targets(room: Room, shooter: PlayerId, atTick: number, now: number): Target[] {
    const out: Target[] = [];
    for (const p of room.players.values()) {
      if (p.id === shooter || room.match.isFriendly(shooter, p.id)) continue;
      const hb = this.history.hitboxesAt(p.state, atTick, now);
      if (hb) out.push({ id: p.id, hb });
    }
    return out;
  }

  onWeaponStep(
    room: Room,
    player: RoomPlayer,
    result: WeaponStepResult,
    input: InputCmd,
    tick: number,
  ): void {
    if (result.thrown) this.projectiles.spawn(player.state, result.thrown, tick);
    if (result.shots.length === 0 && !result.melee && !result.flaming) return;
    const at = rewindTick(input.renderTick, tick);
    const s = player.state;

    if (result.flaming && s.alive) this.flame(room, s, at, tick);

    if (result.melee) {
      const origin = eyePos(s);
      const hit = resolveMelee(
        room.world,
        origin,
        viewDir(s.yaw, s.pitch),
        this.targets(room, s.id, at, tick),
      );
      if (hit) this.hit(room, s, hit, MELEE.damage, 'melee', tick, origin);
    }

    for (const shot of result.shots) {
      // A flamethrower "shot" only burns a unit of fuel; the flame itself is `result.flaming`. It
      // doesn't count toward shots fired / accuracy.
      if (weaponStats(shot.weapon).flame) continue;
      // A pellet blast counts as one shot fired (and one hit if any pellet lands).
      this.book.row(s.id).shotsFired += 1;
      if (!s.alive) continue;
      if (weaponStats(shot.weapon).projectile) {
        // Rocket Launcher: the rocket flies on the server (afterTick); the shot entry only tells
        // other clients to play the launch (no tracer, no hit distance).
        this.projectiles.spawnRocket(s, shot, tick);
        room.recordShot(s.id, shot, null);
        continue;
      }
      if (shot.pellets) {
        this.blast(room, s, shot, shot.pellets, at, tick);
        continue;
      }
      const hit = resolveHitscan(
        room.world,
        shot.origin,
        shot.dir,
        this.targets(room, s.id, at, tick),
        undefined,
        penetrates(shot.weapon),
      );
      if (hit) this.shotHit(room, s, shot, hit, tick);
      room.recordShot(s.id, shot, hit ? hit.dist : null);
    }
  }

  private shotHit(
    room: Room,
    shooter: PlayerState,
    shot: ShotFired,
    hit: ShotHit,
    tick: number,
  ): void {
    const dealt = this.hit(
      room,
      shooter,
      hit,
      damageAtRange(shot.weapon, hit.dist) *
        bodyZoneMultiplier(shot.weapon, hit) *
        wallFactor(shot.weapon, hit.walls),
      shot.weapon,
      tick,
      shot.origin,
    );
    if (dealt > 0) {
      const row = this.book.row(shooter.id);
      row.shotsHit += 1;
      if (hit.headshot) row.headshots += 1;
    }
  }

  /**
   * A pellet blast (Super Shotgun): every pellet is its own lag-compensated ray with its own
   * falloff, but the damage is summed per victim and applied once, so one blast gives each victim
   * one `damaged`, the shooter one `hitConfirm` per victim, and at most one `kill` each. Pellets get
   * no headshot bonus, so the blast is never reported as a headshot. Victims are resolved nearest
   * first; pellets are not re-traced after a kill within the same blast.
   */
  private blast(
    room: Room,
    shooter: PlayerState,
    shot: ShotFired,
    pellets: readonly V3[],
    at: number,
    tick: number,
  ): void {
    const targets = this.targets(room, shooter.id, at, tick);
    const perVictim = new Map<PlayerId, { base: number; dist: number }>();
    for (const dir of pellets) {
      const hit = resolveHitscan(
        room.world,
        shot.origin,
        dir,
        targets,
        undefined,
        penetrates(shot.weapon),
      );
      if (!hit) continue;
      const v = perVictim.get(hit.targetId);
      const dmg = damageAtRange(shot.weapon, hit.dist) * wallFactor(shot.weapon, hit.walls);
      if (v) {
        v.base += dmg;
        v.dist = Math.min(v.dist, hit.dist);
      } else perVictim.set(hit.targetId, { base: dmg, dist: hit.dist });
    }
    const victims = [...perVictim].sort((a, b) => a[1].dist - b[1].dist);
    let dealtAny = false;
    for (const [targetId, v] of victims) {
      const dealt = this.hit(
        room,
        shooter,
        { targetId, headshot: false, dist: v.dist },
        v.base,
        shot.weapon,
        tick,
        shot.origin,
      );
      if (dealt > 0) dealtAny = true;
    }
    if (dealtAny) this.book.row(shooter.id).shotsHit += 1;
    room.recordShot(shooter.id, shot, victims[0]?.[1].dist ?? null);
  }

  /**
   * One tick of a Flamethrower's flame (s15): every other player in the cone (lag-compensated like
   * a shot, blocked by the map) takes `FLAME.damagePerTick` with range falloff and is set on fire.
   * The events are batched per victim (`FlameEvents`).
   */
  private flame(room: Room, s: PlayerState, at: number, tick: number): void {
    const origin = eyePos(s);
    const dir = viewDir(s.yaw, s.pitch);
    for (const h of flameHits(room.world, origin, dir, this.targets(room, s.id, at, tick))) {
      const victim = room.players.get(h.id)?.state;
      if (!victim) continue;
      const dealt = this.hit(
        room,
        s,
        { targetId: h.id, headshot: false, dist: h.dist },
        flameDamageAt(h.dist),
        'flamethrower',
        tick,
        origin,
        true,
      );
      if (dealt > 0 && victim.alive) ignite(victim, s.id, tick);
    }
  }

  /** Afterburn damage due this tick, credited to whoever set the player on fire (s15). */
  private afterburn(room: Room, states: readonly PlayerState[], tick: number): void {
    for (const s of states) {
      const ownerId = afterburnDue(s, tick);
      if (ownerId === null) continue;
      const owner = room.players.get(ownerId)?.state;
      if (!owner) {
        s.burn = null; // the one who lit it left
        continue;
      }
      this.hit(
        room,
        owner,
        { targetId: s.id, headshot: false, dist: 0 },
        FLAME.afterburnDamage,
        'flamethrower',
        tick,
        owner.pos,
        true,
      );
    }
  }

  /** Announces batched flame damage: one hitConfirm to the attacker, one damaged to the victim. */
  private sendFlameEvents(room: Room, p: PendingFlame, killed: boolean): void {
    const victim = room.players.get(p.victimId)?.state;
    if (p.attackerId !== p.victimId)
      room.sendEvent(p.attackerId, {
        kind: 'hitConfirm',
        targetId: p.victimId,
        damage: Math.round(p.damage),
        headshot: false,
        killed,
      });
    if (victim)
      room.sendEvent(p.victimId, { kind: 'damaged', fromDir: yawToward(victim.pos, p.from) });
  }

  /**
   * Applies one hit and sends its events. Returns HP removed. `batch` (flamethrower): the
   * hitConfirm / damaged events are summed per victim and sent later (`FlameEvents`), or right away
   * with the kill.
   */
  private hit(
    room: Room,
    attacker: PlayerState,
    hit: ShotHit,
    base: number,
    weapon: KillWeapon,
    tick: number,
    from: { x: number; y: number; z: number },
    batch = false,
  ): number {
    const victimPlayer = room.players.get(hit.targetId);
    if (!victimPlayer) return 0;
    // TDM friendly fire off (s16): no damage, no events, no stats. Self-damage is not friendly.
    if (room.match.isFriendly(attacker.id, victimPlayer.id)) return 0;
    const victim = victimPlayer.state;
    const r = applyDamage(victim, { base, weapon, tick }, hit.headshot);
    if (r.dealt <= 0) return 0;

    // Your own grenade: no hit marker, no damage or kill credit; the death still counts.
    const self = attacker.id === victim.id;
    if (!self) this.book.row(attacker.id).damageDealt += r.dealt;
    if (batch) {
      this.flameEvents.add(attacker.id, victim.id, r.dealt, from, tick);
      if (r.killed) {
        const p = this.flameEvents.take(attacker.id, victim.id);
        if (p) this.sendFlameEvents(room, p, true);
      }
    } else {
      if (!self)
        room.sendEvent(attacker.id, {
          kind: 'hitConfirm',
          targetId: victim.id,
          damage: Math.round(r.dealt),
          headshot: hit.headshot,
          killed: r.killed,
        });
      room.sendEvent(victim.id, { kind: 'damaged', fromDir: yawToward(victim.pos, from) });
    }

    if (r.killed) {
      if (!self) this.book.row(attacker.id).kills += 1;
      this.book.row(victim.id).deaths += 1;
      this.dropManager.dropOnDeath(room.world, victim, tick);
      const kill: KillReport = {
        killerId: attacker.id,
        victimId: victim.id,
        weapon,
        headshot: hit.headshot,
        tick,
      };
      room.broadcastEvent({
        kind: 'kill',
        killerId: kill.killerId,
        victimId: kill.victimId,
        weapon: kill.weapon,
        headshot: kill.headshot,
      });
      this.opts.onKill?.(room, kill);
    }
    return r.dealt;
  }

  /**
   * Applies a grenade or rocket blast or a knife hit through the normal damage path (shields
   * first). A rocket that hurts anyone but its shooter counts as one shot hit.
   */
  private projectileEvent(room: Room, ev: ProjectileEvent, tick: number): void {
    const owner = room.players.get(ev.ownerId)?.state;
    if (!owner) return;
    if (ev.type === 'explode') {
      let hitOther = false;
      for (const h of ev.hits) {
        const dealt = this.hit(
          room,
          owner,
          { targetId: h.id, headshot: false, dist: h.dist },
          h.damage,
          ev.weapon,
          tick,
          ev.pos,
        );
        if (dealt > 0 && h.id !== owner.id) hitOther = true;
      }
      if (hitOther && ev.weapon === 'rocket') this.book.row(owner.id).shotsHit += 1;
    } else if (ev.type === 'knifeHit') {
      this.hit(
        room,
        owner,
        { targetId: ev.victimId, headshot: false, dist: ev.dist },
        KNIFE.damage,
        'knife',
        tick,
        ev.pos,
      );
    }
  }

  afterTick(room: Room, tick: number): void {
    const states: PlayerState[] = [];
    for (const p of room.players.values()) states.push(p.state);
    const friendly = (a: PlayerId, b: PlayerId) => room.match.isFriendly(a, b);
    for (const ev of this.projectiles.update(room.world, states, tick, room.map, friendly))
      this.projectileEvent(room, ev, tick);
    this.afterburn(room, states, tick);
    for (const p of this.flameEvents.due(tick)) this.sendFlameEvents(room, p, false);
    for (const s of states) regenShield(s, tick, TICK_DT);
    this.dropManager.update(states, tick);
    this.pickups.update(room.map, states, tick);
    this.healthPacks.update(room.map, states, tick);
    this.dropManager.expire(tick);
    this.history.record(states, tick);
  }
}
