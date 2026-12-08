// Team Deathmatch friendly fire (s16): off for every damage source (bullets, pellets, melee, flame,
// afterburn, knives, grenade and rocket splash), self-damage still applies, enemies still get hurt,
// and teammates don't block bullets or projectiles. Real Room + Combat + the TDM mode, 2v2.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  GRENADE,
  PHASES,
  ROCKET,
  TOTAL_HP,
  fullSpecialAmmo,
  giveSpecialAmmo,
  initPhysics,
  secToTicks,
} from '@game/shared';
import type { GameModeId, InputCmd, PlayerState } from '@game/shared';
import { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { FakeConn } from '../room/testing';
import { Combat } from './index';

beforeAll(() => initPhysics());

const EYE_Y = 1.65;
const hp = (s: PlayerState) => s.health + s.shield;

function setup(mode: GameModeId = 'tdm') {
  const combat = new Combat({ onKill: (r, k) => r.match.recordKill(k) });
  const room = new Room({
    maxPlayers: 6,
    minPlayersToStart: 2,
    settings: { mode, map: 'test-box', scoreLimit: 40, timeLimitSec: 600 },
    snapshotRate: 30,
    hooks: combat.hooks,
    combat,
    random: () => 0,
  });
  const conns = [0, 1, 2, 3].map(() => new FakeConn());
  // Auto-assigned: A red, B blue, C red, D blue.
  const [a, b, c, d] = conns.map((cn, i) => room.addPlayer(cn, 'ABCD'[i]!)!) as [
    RoomPlayer,
    RoomPlayer,
    RoomPlayer,
    RoomPlayer,
  ];
  let t = 0;
  const run = (n: number) => {
    for (let i = 0; i < n; i++) room.runTick(t++);
  };
  run(1);
  room.onJson(a.id, { t: 'startMatch' });
  run(secToTicks(PHASES.countdownSec) + 2);
  expect(room.phase).toBe('playing');
  const place = (p: RoomPlayer, x: number, z: number, yaw = 0) => {
    p.state.pos = { x, y: 0, z };
    p.state.vel = { x: 0, y: 0, z: 0 };
    p.state.yaw = yaw;
    p.state.spawnProtectedUntilTick = 0;
  };
  let seq = 0;
  const press = (p: RoomPlayer, buttons: number, yaw = 0, pitch = 0) => {
    const cmd: InputCmd = { seq: ++seq, renderTick: t, buttons, yaw, pitch, moveX: 0, moveZ: 0 };
    room.onInput(p.id, [cmd]);
  };
  // D (blue) stays out of the way in a far corner.
  place(d, -15, -15);
  for (const cn of conns) cn.clear();
  return { room, combat, a, b, c, d, conns, run, place, press };
}

describe('TDM friendly fire is off', () => {
  it('assigns A, C to Red and B, D to Blue', () => {
    const { a, b, c, d } = setup();
    expect([a.team, b.team, c.team, d.team]).toEqual(['red', 'blue', 'red', 'blue']);
  });

  it('bullets pass through a teammate (no damage, no events) and hit the enemy behind', () => {
    const { a, b, c, conns, run, place, press } = setup();
    place(a, 3, 12);
    place(c, 3, 8); // teammate in the line of fire
    place(b, 3, 4); // enemy behind
    run(2);
    a.state.weapon.adsT = 1;
    press(a, Button.Fire | Button.Ads, 0, Math.atan2(1.0 - EYE_Y, 8));
    run(1);
    expect(hp(c.state)).toBe(TOTAL_HP);
    expect(hp(b.state)).toBeLessThan(TOTAL_HP);
    const hc = conns[0]!.events('hitConfirm');
    expect(hc.map((e) => e.targetId)).toEqual([b.id]);
    expect(conns[2]!.events('damaged')).toHaveLength(0);
  });

  it('a teammate alone in the line of fire takes nothing and gives no hit marker', () => {
    const { a, c, conns, run, place, press } = setup();
    place(a, 3, 12);
    place(c, 3, 6);
    run(2);
    a.state.weapon.adsT = 1;
    press(a, Button.Fire | Button.Ads, 0, Math.atan2(1.0 - EYE_Y, 6));
    run(1);
    expect(hp(c.state)).toBe(TOTAL_HP);
    expect(conns[0]!.events('hitConfirm')).toHaveLength(0);
  });

  it('melee does nothing to a teammate but still hits an enemy', () => {
    const { a, b, c, run, place, press } = setup();
    place(a, 3, 10);
    place(c, 3, 8.5);
    run(2);
    press(a, Button.Melee);
    run(1);
    expect(hp(c.state)).toBe(TOTAL_HP);
    place(c, -15, 15);
    place(b, 3, 8.5);
    press(a, 0); // release (melee acts on the press edge)
    run(60);
    press(a, Button.Melee);
    run(1);
    expect(hp(b.state)).toBe(TOTAL_HP - 100);
  });

  it('the flamethrower neither burns nor ignites a teammate; an enemy behind still burns', () => {
    const { a, b, c, run, place, press } = setup();
    place(a, 3, 10);
    place(c, 3, 7);
    place(b, 3, 5);
    run(2);
    giveSpecialAmmo(a.state, fullSpecialAmmo('flamethrower'), 0);
    a.state.weapon.swapEndTick = null;
    for (let i = 0; i < 10; i++) {
      press(a, Button.Fire);
      run(1);
    }
    expect(hp(c.state)).toBe(TOTAL_HP);
    expect(c.state.burn).toBeNull();
    expect(hp(b.state)).toBeLessThan(TOTAL_HP);
    expect(b.state.burn).toMatchObject({ ownerId: a.id });
  });

  it('a throwing knife flies through a teammate and kills the enemy behind', () => {
    const { a, b, c, conns, run, place, press } = setup();
    place(a, 3, 12);
    place(c, 3, 9);
    place(b, 3, 5);
    run(2);
    press(a, Button.ThrowKnife);
    run(20);
    expect(c.state.alive).toBe(true);
    expect(hp(c.state)).toBe(TOTAL_HP);
    expect(b.state.alive).toBe(false);
    expect(conns[1]!.events('kill')[0]).toMatchObject({ killerId: a.id, weapon: 'knife' });
  });

  it('own grenade at your feet: you die, the teammate beside you is untouched, the enemy is hurt', () => {
    const { room, a, b, c, run, place, press } = setup();
    place(a, 3, 10);
    place(c, 4, 10);
    place(b, 3, 6);
    run(2);
    press(a, Button.ThrowGrenade, 0, -Math.PI / 2 + 0.01);
    run(secToTicks(GRENADE.fuseSec + 0.3));
    expect(a.state.alive).toBe(false); // self-damage still applies
    expect(hp(c.state)).toBe(TOTAL_HP);
    expect(c.state.alive).toBe(true);
    expect(hp(b.state)).toBeLessThan(TOTAL_HP);
    // The self-kill costs Red a point.
    expect(room.match.mode.teamScores?.(room.match.ctx())).toEqual({ red: -1, blue: 0 });
  });

  it('rocket splash: half self-damage, nothing to the teammate, full splash to the enemy', () => {
    const { a, b, c, conns, run, place, press } = setup();
    place(a, 3, 10);
    place(c, 4, 10);
    place(b, 3, 7);
    run(2);
    giveSpecialAmmo(a.state, fullSpecialAmmo(), 0);
    a.state.weapon.swapEndTick = null;
    press(a, Button.Fire, 0, -Math.PI / 2 + 0.01);
    run(10);
    expect(TOTAL_HP - hp(a.state)).toBe(ROCKET.maxDamage * ROCKET.selfDamageMult);
    expect(hp(c.state)).toBe(TOTAL_HP);
    expect(hp(b.state)).toBeLessThan(TOTAL_HP);
    expect(conns[0]!.events('hitConfirm').map((e) => e.targetId)).toEqual([b.id]);
  });
});

describe('FFA is unchanged', () => {
  it('players who would be "teammates" in TDM still hurt each other', () => {
    const { a, c, conns, run, place, press } = setup('ffa');
    place(a, 3, 12);
    place(c, 3, 6);
    run(2);
    a.state.weapon.adsT = 1;
    press(a, Button.Fire | Button.Ads, 0, Math.atan2(1.0 - EYE_Y, 6));
    run(1);
    expect(hp(c.state)).toBeLessThan(TOTAL_HP);
    expect(conns[0]!.events('hitConfirm')).toHaveLength(1);
  });

  it('the lobby carries no teams in FFA', () => {
    const { room } = setup('ffa');
    expect(room.lobbyState().players.every((p) => p.team === undefined)).toBe(true);
  });
});
