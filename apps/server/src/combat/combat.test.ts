import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  FIRE_INTERVAL_TICKS,
  DEG2RAD,
  HEALTH,
  MAX_REWIND_MS,
  TOTAL_HP,
  WEAPONS,
  decodeServerMessage,
  initPhysics,
  msToTicks,
  spawnPlayer,
} from '@game/shared';
import type { ClassId, GameEvent, ServerMessage } from '@game/shared';
import { Room } from '../room/room';
import type { PlayerConn, RoomPlayer } from '../room/registry';
import { Combat, MAX_REWIND_TICKS, composeHooks, rewindTick } from './index';
import type { KillReport } from './index';

beforeAll(() => initPhysics());

class FakeConn implements PlayerConn {
  sent: ServerMessage[] = [];
  bufferedAmount = 0;
  send(data: string | Uint8Array) {
    this.sent.push(decodeServerMessage(data));
  }
  close() {}
  events<K extends GameEvent['kind']>(kind: K) {
    return this.sent.filter(
      (m): m is Extract<ServerMessage, { t: 'event' }> & Extract<GameEvent, { kind: K }> =>
        m.t === 'event' && (m as { kind?: string }).kind === kind,
    );
  }
}

interface Harness {
  room: Room;
  combat: Combat;
  kills: KillReport[];
  tick: number;
  seq: Map<number, number>;
}

function harness(): Harness {
  const kills: KillReport[] = [];
  const combat = new Combat({ onKill: (_r, k) => kills.push(k) });
  const room = new Room({
    maxPlayers: 6,
    minPlayersToStart: 2,
    settings: { map: 'test-box', scoreLimit: 20, timeLimitSec: 600 },
    snapshotRate: 30,
    hooks: combat.hooks,
  });
  return { room, combat, kills, tick: 1, seq: new Map() };
}

function addAt(h: Harness, x: number, z: number, yawDeg = 0, cls: ClassId = 'ar') {
  const conn = new FakeConn();
  const p = h.room.addPlayer(conn, `P${h.room.players.size}`)!;
  p.state.cls = cls;
  spawnPlayer(p.state, { x, y: 0, z }, yawDeg * DEG2RAD, 0);
  return { p, conn };
}

/** One tick in which `who` sends one input (others idle). */
function tick(
  h: Harness,
  who?: RoomPlayer,
  input: { buttons?: number; yaw?: number; pitch?: number; renderTick?: number } = {},
) {
  if (who) {
    const seq = (h.seq.get(who.id) ?? 0) + 1;
    h.seq.set(who.id, seq);
    h.room.onInput(who.id, [
      {
        seq,
        renderTick: input.renderTick ?? h.tick,
        buttons: input.buttons ?? 0,
        yaw: input.yaw ?? who.state.yaw,
        pitch: input.pitch ?? who.state.pitch,
        moveX: 0,
        moveZ: 0,
      },
    ]);
  }
  h.room.runTick(h.tick++);
}

/** Pitch that aims from a standing eye (1.65 m) at height `y` over horizontal distance `d`. */
const pitchTo = (y: number, d: number) => Math.atan2(y - 1.65, d);

/** Fully aimed (ADS spread) so tests aren't at the mercy of hipfire spread. */
function aim(p: RoomPlayer) {
  p.state.weapon.adsT = 1;
}

describe('hitscan', () => {
  it('a body shot damages the target, confirms to the shooter, and tells the victim the direction', () => {
    const h = harness();
    const a = addAt(h, 0, 10, 0); // looks toward -z
    const b = addAt(h, 0, 0, 180);
    tick(h);
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(1.0, 10) });
    // AR 34 (D168): all into the shield, health untouched.
    expect(b.p.state.shield).toBe(HEALTH.maxShield - WEAPONS.ar.bodyDamage);
    expect(b.p.state.health).toBe(HEALTH.maxHealth);
    const hc = a.conn.events('hitConfirm');
    expect(hc).toHaveLength(1);
    expect(hc[0]).toMatchObject({
      targetId: b.p.id,
      damage: WEAPONS.ar.bodyDamage,
      headshot: false,
      killed: false,
    });
    const dmg = b.conn.events('damaged');
    expect(dmg).toHaveLength(1);
    // Source is toward +z from the victim: yaw pi (or -pi).
    expect(Math.abs(Math.abs(dmg[0]!.fromDir) - Math.PI)).toBeLessThan(1e-6);
    expect(h.combat.stats(a.p.id)).toMatchObject({
      shotsFired: 1,
      shotsHit: 1,
      damageDealt: WEAPONS.ar.bodyDamage,
      headshots: 0,
    });
  });

  it('a head shot applies the multiplier and counts as a headshot', () => {
    const h = harness();
    const a = addAt(h, 0, 10, 0);
    const b = addAt(h, 0, 0, 180);
    tick(h);
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(1.62, 10) });
    // 34 x 1.5 = 51: the shield's 50 and 1 health.
    expect(b.p.state.shield).toBe(0);
    expect(b.p.state.health).toBeCloseTo(
      TOTAL_HP - WEAPONS.ar.bodyDamage * WEAPONS.ar.headMultiplier,
    );
    expect(a.conn.events('hitConfirm')[0]?.headshot).toBe(true);
    expect(h.combat.stats(a.p.id)?.headshots).toBe(1);
  });

  it('a miss counts as fired, not hit, and sends nothing', () => {
    const h = harness();
    const a = addAt(h, 0, 10, 0);
    const b = addAt(h, 0, 0, 180);
    tick(h);
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, yaw: 0.5 });
    expect(b.p.state.shield).toBe(HEALTH.maxShield);
    expect(a.conn.events('hitConfirm')).toHaveLength(0);
    expect(h.combat.stats(a.p.id)).toMatchObject({ shotsFired: 1, shotsHit: 0 });
  });

  // s14: every wall is penetrable; damage x the weapon's wallMultiplier per wall crossed.
  // Cover wall at x in [-12, -11], z in [-8, -2], 2.5 m tall; shooter at x -15, target at x -8.
  const throughWall = (cls: ClassId, aimY: number) => {
    const h = harness();
    const a = addAt(h, -15, -5, -90, cls); // looks +x
    const b = addAt(h, -8, -5, 90);
    tick(h);
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(aimY, 7) });
    return { dealt: TOTAL_HP - (b.p.state.shield + b.p.state.health), b };
  };

  it('shots go through walls: AR 80% of its damage', () => {
    expect(throughWall('ar', 1.0).dealt).toBeCloseTo(WEAPONS.ar.bodyDamage * 0.8, 5);
  });

  it('the SMG keeps only half through a wall, less than the AR', () => {
    const smg = throughWall('smg', 1.0).dealt;
    expect(smg).toBeCloseTo(WEAPONS.smg.bodyDamage * 0.5, 5);
    expect(smg / WEAPONS.smg.bodyDamage).toBeLessThan(0.8);
  });

  it('a sniper chest shot through a wall still kills', () => {
    const { b } = throughWall('sniper', 1.3);
    expect(b.p.state.alive).toBe(false);
  });

  it('the nearest player takes the shot', () => {
    const h = harness();
    const a = addAt(h, 0, 10, 0);
    const near = addAt(h, 0, 5, 180);
    const far = addAt(h, 0, 0, 180);
    tick(h);
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(1.0, 5) });
    expect(near.p.state.shield).toBeLessThan(HEALTH.maxShield);
    expect(far.p.state.shield).toBe(HEALTH.maxShield);
  });

  it('spawn-protected targets take nothing and no hit marker is sent', () => {
    const h = harness();
    const a = addAt(h, 0, 10, 0);
    const b = addAt(h, 0, 0, 180);
    b.p.state.spawnProtectedUntilTick = 1000;
    tick(h);
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(1.0, 10) });
    expect(b.p.state.shield).toBe(HEALTH.maxShield);
    expect(a.conn.events('hitConfirm')).toHaveLength(0);
    expect(h.combat.stats(a.p.id)?.shotsHit).toBe(0);
  });

  it('falloff reduces damage at range', () => {
    const h = harness();
    const a = addAt(h, 0, 17, 0, 'smg');
    const b = addAt(h, 0, -17, 180);
    tick(h);
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(1.0, 34) });
    // SMG: 100% to 12 m, 60% at 25 m and beyond (D190). 34 m minus the body radius is past 25 m.
    expect(b.p.state.shield).toBeCloseTo(HEALTH.maxShield - 40 * 0.6);
  });
});

describe('kills', () => {
  it('a lethal hit announces the kill, drops the primary, counts stats, and calls onKill', () => {
    const h = harness();
    const a = addAt(h, 0, 10, 0, 'sniper');
    const b = addAt(h, 0, 0, 180, 'smg');
    tick(h);
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(1.3, 10) });
    expect(b.p.state.alive).toBe(false);
    for (const c of [a.conn, b.conn]) {
      expect(c.events('kill')[0]).toMatchObject({
        killerId: a.p.id,
        victimId: b.p.id,
        weapon: 'sniper',
        headshot: false,
      });
    }
    expect(a.conn.events('hitConfirm')[0]).toMatchObject({ killed: true, damage: TOTAL_HP });
    expect(h.kills).toEqual([
      { killerId: a.p.id, victimId: b.p.id, weapon: 'sniper', headshot: false, tick: h.tick - 1 },
    ]);
    expect(h.combat.stats(a.p.id)?.kills).toBe(1);
    expect(h.combat.stats(b.p.id)?.deaths).toBe(1);
    const drops = h.combat.drops();
    expect(drops).toHaveLength(1);
    expect(drops[0]).toMatchObject({ cls: 'smg' });
    expect(drops[0]!.pos.y).toBeCloseTo(0, 1);
  });

  it('a kill by a head hit is announced as a headshot to everyone (killfeed, D147)', () => {
    const h = harness();
    const a = addAt(h, 0, 10, 0, 'sniper');
    const b = addAt(h, 0, 0, 180, 'smg');
    tick(h);
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(1.62, 10) });
    expect(b.p.state.alive).toBe(false);
    for (const c of [a.conn, b.conn])
      expect(c.events('kill')[0]).toMatchObject({ weapon: 'sniper', headshot: true });
    expect(h.kills[0]).toMatchObject({ headshot: true });
  });

  it('sniper: one shot kills from the bottom of the chest up; stomach, hips and legs take two (s12)', () => {
    /** A sniper 10 m from a full-HP target (crouched or not) fires once at height `y`. */
    function snipe(y: number, crouch = false) {
      const h = harness();
      const s = addAt(h, 0, 10, 0, 'sniper');
      const v = addAt(h, 0, 0, 180, 'smg');
      if (crouch) v.p.state.stance = 'crouch';
      tick(h);
      aim(s.p);
      tick(h, s.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(y, 10) });
      return { h, s, v };
    }
    // Aim heights are at the target's centre; the ray meets the capsule's front ~0.3 m early, so the
    // impact is a little higher than `y`, and the 0.3° ADS spread moves it up to 5 cm at 10 m. The
    // exact line is pinned in hitbox.test.ts; these keep a margin.
    for (const [y, crouch] of [
      [1.3, false], // chest
      [1.62, false], // head
      [0.75, true], // crouched chest
      [0.97, true], // crouched head
    ] as const) {
      const { v } = snipe(y, crouch);
      expect(v.p.state.alive, `${y} ${crouch}`).toBe(false);
    }
    for (const [y, crouch] of [
      [1.0, false], // stomach, below the chest
      [0.95, false], // hips, above the waist
      [0.5, false], // legs
      [0.5, true], // crouched stomach
      [0.3, true], // crouched legs
    ] as const) {
      const { v, s } = snipe(y, crouch);
      expect(v.p.state.alive, `${y} ${crouch}`).toBe(true);
      expect(s.conn.events('hitConfirm')[0]).toMatchObject({
        damage: 125,
        killed: false,
        headshot: false,
      });
    }
    // Two lower-body shots kill.
    const { h, s, v } = snipe(0.5);
    for (let i = 0; i < FIRE_INTERVAL_TICKS.sniper + 2; i++)
      tick(h, s.p, { buttons: Button.Ads, pitch: pitchTo(0.5, 10) });
    tick(h, s.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(0.5, 10) });
    expect(v.p.state.alive).toBe(false);
  });

  it('AR and SMG body damage is the same high or low (no body zones)', () => {
    for (const cls of ['ar', 'smg'] as const)
      for (const y of [1.3, 1.0, 0.5]) {
        const h = harness();
        const a = addAt(h, 0, 10, 0, cls);
        addAt(h, 0, 0, 180, 'smg');
        tick(h);
        aim(a.p);
        tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(y, 10) });
        expect(a.conn.events('hitConfirm')[0], `${cls} ${y}`).toMatchObject({
          damage: WEAPONS[cls].bodyDamage,
          headshot: false,
        });
      }
  });

  it('dead players stop being targets (no double kill)', () => {
    const h = harness();
    const a = addAt(h, 0, 10, 0, 'sniper');
    const c = addAt(h, 1, 10, 0, 'sniper');
    const b = addAt(h, 0, 0, 180);
    tick(h);
    aim(a.p);
    aim(c.p);
    h.room.onInput(a.p.id, [
      {
        seq: 1,
        renderTick: h.tick,
        buttons: Button.Fire | Button.Ads,
        yaw: 0,
        pitch: pitchTo(1.3, 10),
        moveX: 0,
        moveZ: 0,
      },
    ]);
    const yawC = Math.atan2(1, 10); // from (1,10) toward (0,0): turn left
    h.room.onInput(c.p.id, [
      {
        seq: 1,
        renderTick: h.tick,
        buttons: Button.Fire | Button.Ads,
        yaw: yawC,
        pitch: pitchTo(1.3, 10),
        moveX: 0,
        moveZ: 0,
      },
    ]);
    h.room.runTick(h.tick++);
    expect(h.kills).toHaveLength(1);
    expect(b.p.state.alive).toBe(false);
  });
});

describe('melee', () => {
  it('hits for exactly 100 within 2 m, with a cooldown', () => {
    const h = harness();
    const a = addAt(h, 0, 1.5, 0);
    const b = addAt(h, 0, 0, 180);
    tick(h);
    tick(h, a.p, { buttons: Button.Melee });
    expect(b.p.state.shield).toBe(0);
    expect(b.p.state.health).toBe(TOTAL_HP - 100); // what the shield doesn't absorb carries over
    expect(a.conn.events('hitConfirm')[0]).toMatchObject({ damage: 100, headshot: false });
    expect(h.combat.stats(a.p.id)?.shotsFired).toBe(0); // melee isn't a shot
    tick(h, a.p, { buttons: 0 });
    tick(h, a.p, { buttons: Button.Melee }); // still cooling down
    expect(b.p.state.health).toBe(TOTAL_HP - 100);
  });

  it('two melee hits kill a full-HP player', () => {
    const h = harness();
    const a = addAt(h, 0, 1.5, 0);
    const b = addAt(h, 0, 0, 180);
    tick(h);
    tick(h, a.p, { buttons: Button.Melee });
    for (let i = 0; i < 60; i++) tick(h, a.p, { buttons: 0 });
    tick(h, a.p, { buttons: Button.Melee });
    expect(b.p.state.alive).toBe(false);
    expect(h.kills[0]).toMatchObject({ weapon: 'melee', headshot: false });
  });

  it('misses at 3 m', () => {
    const h = harness();
    const a = addAt(h, 0, 3, 0);
    const b = addAt(h, 0, 0, 180);
    tick(h);
    tick(h, a.p, { buttons: Button.Melee });
    expect(b.p.state.shield).toBe(HEALTH.maxShield);
  });
});

describe('lag compensation', () => {
  it('clamps rewinds to 200 ms', () => {
    expect(MAX_REWIND_TICKS).toBe(msToTicks(MAX_REWIND_MS));
    expect(rewindTick(100, 100)).toBe(100);
    expect(rewindTick(95, 100)).toBe(95);
    expect(rewindTick(10, 100)).toBe(100 - MAX_REWIND_TICKS);
    expect(rewindTick(200, 100)).toBe(100); // future renderTick: judged now
  });

  /** Target stands at x=0 until `moveTick`, then teleports to x=3. Shooter aims at x=0. */
  function scenario(moveTick: number, fireTick: number, renderTick: number) {
    const h = harness();
    const a = addAt(h, 0, 10, 0);
    const b = addAt(h, 0, 0, 180);
    while (h.tick < fireTick) {
      if (h.tick === moveTick) b.p.state.pos.x = 3;
      tick(h);
    }
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(1.0, 10), renderTick });
    return b.p.state.shield < HEALTH.maxShield;
  }

  it('hits where the shooter saw the target', () => {
    expect(scenario(50, 60, 45)).toBe(true); // saw it at x=0 at tick 45 (within 200 ms → clamped to 48)
    expect(scenario(50, 60, 59)).toBe(false); // saw it already moved
  });

  it('never rewinds past 200 ms', () => {
    // Moved at tick 41; the shooter claims tick 30, but the rewind clamps to tick 48 where it had moved.
    expect(scenario(41, 60, 30)).toBe(false);
  });
});

describe('afterTick', () => {
  it('regenerates shields after the delay', () => {
    const h = harness();
    const a = addAt(h, 0, 0);
    a.p.state.shield = 0;
    a.p.state.lastDamageTick = 0;
    for (let i = 0; i < 240 + 60; i++) tick(h);
    // One second of regen after the delay.
    expect(a.p.state.shield).toBeGreaterThan(HEALTH.shieldRegenPerSec * 0.8);
    expect(a.p.state.shield).toBeLessThanOrEqual(HEALTH.maxShield);
  });

  it('composeHooks runs every hook and merges drops', () => {
    const calls: string[] = [];
    const hooks = composeHooks(
      {
        afterTick: () => calls.push('a'),
        drops: () => [{ id: 1, cls: 'ar', pos: { x: 0, y: 0, z: 0 } }],
      },
      {
        afterTick: () => calls.push('b'),
        drops: () => [{ id: 2, cls: 'smg', pos: { x: 0, y: 0, z: 0 } }],
      },
    );
    hooks.afterTick!(null as never, 1);
    expect(calls).toEqual(['a', 'b']);
    expect(hooks.drops!(null as never).map((d) => d.id)).toEqual([1, 2]);
  });

  it('lifecycle: resetStats, forget, clearDrops', () => {
    const h = harness();
    const a = addAt(h, 0, 10, 0, 'sniper');
    const b = addAt(h, 0, 0, 180);
    tick(h);
    aim(a.p);
    tick(h, a.p, { buttons: Button.Fire | Button.Ads, pitch: pitchTo(1.3, 10) });
    expect(h.combat.drops()).toHaveLength(1);
    h.combat.clearDrops();
    expect(h.combat.drops()).toHaveLength(0);
    h.combat.resetStats();
    expect(h.combat.stats(a.p.id)).toBeUndefined();
    h.combat.forget(b.p.id);
  });
});
