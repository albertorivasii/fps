// Track D: server combat. Plugs into the room only through RoomHooks (no edits to the tick loop).
// - onWeaponStep: lag-compensated hitscan and melee, damage, hitConfirm/damaged/kill events, stats.
// - afterTick: shield regen, pickups, drop despawn, then record lag-comp history.
// - drops: snapshot entries.
// Match rules (scoring, respawn timers, phases) belong to track E, reached through `onKill`.
import {
  damageAtRange,
  applyDamage,
  eyePos,
  viewDir,
  MELEE,
  regenShield,
  TICK_DT,
} from '@game/shared';
import type {
  KillWeapon,
  PlayerId,
  PlayerState,
  ShotFired,
  SnapshotDrop,
  WeaponStepResult,
  InputCmd,
} from '@game/shared';
import type { Room, RoomHooks } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { DropManager } from './drops';
import { HitboxHistory, rewindTick } from './history';
import { resolveHitscan, resolveMelee, yawToward } from './hitscan';
import type { ShotHit, Target } from './hitscan';
import { StatsBook } from './stats';
import type { CombatStats } from './stats';

export { DropManager } from './drops';
export { HitboxHistory, rewindTick, MAX_REWIND_TICKS, HISTORY_TICKS } from './history';
export { resolveHitscan, resolveMelee, yawToward, MAX_SHOT_DISTANCE } from './hitscan';
export type { CombatStats } from './stats';
export { composeHooks } from './hooks';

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
  private readonly book = new StatsBook();
  readonly hooks: Required<RoomHooks>;

  constructor(private readonly opts: CombatOptions = {}) {
    this.hooks = {
      onWeaponStep: (room, player, result, input, tick) =>
        this.onWeaponStep(room, player, result, input, tick),
      afterTick: (room, tick) => this.afterTick(room, tick),
      drops: () => this.drops(),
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
  }
  clearDrops(): void {
    this.dropManager.clear();
  }

  drops(): SnapshotDrop[] {
    return this.dropManager.snapshot();
  }

  /** Living targets other than `shooter`, with hitboxes rewound to `atTick`. */
  private targets(room: Room, shooter: PlayerId, atTick: number, now: number): Target[] {
    const out: Target[] = [];
    for (const p of room.players.values()) {
      if (p.id === shooter) continue;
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
    if (result.shots.length === 0 && !result.melee) return;
    const at = rewindTick(input.renderTick, tick);
    const s = player.state;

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
      this.book.row(s.id).shotsFired += 1;
      if (!s.alive) continue;
      const hit = resolveHitscan(
        room.world,
        shot.origin,
        shot.dir,
        this.targets(room, s.id, at, tick),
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
      damageAtRange(shot.weapon, hit.dist),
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

  /** Applies one hit and sends its events. Returns HP removed. */
  private hit(
    room: Room,
    attacker: PlayerState,
    hit: ShotHit,
    base: number,
    weapon: KillWeapon,
    tick: number,
    from: { x: number; y: number; z: number },
  ): number {
    const victimPlayer = room.players.get(hit.targetId);
    if (!victimPlayer) return 0;
    const victim = victimPlayer.state;
    const r = applyDamage(victim, { base, weapon, tick }, hit.headshot);
    if (r.dealt <= 0) return 0;

    this.book.row(attacker.id).damageDealt += r.dealt;
    room.sendEvent(attacker.id, {
      kind: 'hitConfirm',
      targetId: victim.id,
      damage: Math.round(r.dealt),
      headshot: hit.headshot,
      killed: r.killed,
    });
    room.sendEvent(victim.id, { kind: 'damaged', fromDir: yawToward(victim.pos, from) });

    if (r.killed) {
      this.book.row(attacker.id).kills += 1;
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

  afterTick(room: Room, tick: number): void {
    const states: PlayerState[] = [];
    for (const p of room.players.values()) states.push(p.state);
    for (const s of states) regenShield(s, tick, TICK_DT);
    this.dropManager.update(states, tick);
    this.dropManager.expire(tick);
    this.history.record(states, tick);
  }
}
