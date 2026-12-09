// s17 Revolver through the real server path (Room + Combat + lag-compensated hitscan): one shot kills
// a full-HP player on any part of the body at close and mid range, not through a wall; ADS does
// nothing; and the secondary choice is validated and applied at the next spawn.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  DEG2RAD,
  ProtocolError,
  TOTAL_HP,
  WEAPONS,
  decodeClientMessage,
  initPhysics,
  shotDirection,
  spawnPlayer,
  swapTicksTo,
  viewDir,
} from '@game/shared';
import type { ClassId, SecondaryId } from '@game/shared';
import { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { FakeConn } from '../room/testing';
import { Combat } from './index';

beforeAll(() => initPhysics());

interface Harness {
  room: Room;
  tick: number;
  seq: Map<number, number>;
}

function harness(): Harness {
  const combat = new Combat();
  const room = new Room({
    maxPlayers: 6,
    minPlayersToStart: 2,
    settings: { map: 'test-box', scoreLimit: 20, timeLimitSec: 600 },
    snapshotRate: 30,
    hooks: combat.hooks,
  });
  return { room, tick: 1, seq: new Map() };
}

function addAt(
  h: Harness,
  x: number,
  z: number,
  yawDeg = 0,
  secondary: SecondaryId = 'pistol',
  cls: ClassId = 'ar',
) {
  const conn = new FakeConn();
  const p = h.room.addPlayer(conn, `P${h.room.players.size}`)!;
  p.state.cls = cls;
  p.state.secondary = secondary;
  spawnPlayer(p.state, { x, y: 0, z }, yawDeg * DEG2RAD, 0);
  return { p, conn };
}

function tick(
  h: Harness,
  who?: RoomPlayer,
  input: { buttons?: number; yaw?: number; pitch?: number } = {},
) {
  if (who) {
    const seq = (h.seq.get(who.id) ?? 0) + 1;
    h.seq.set(who.id, seq);
    h.room.onInput(who.id, [
      {
        seq,
        renderTick: h.tick,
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

/** Brings the revolver up (0.6 s draw). */
function drawRevolver(h: Harness, p: RoomPlayer) {
  tick(h, p, { buttons: Button.SelectPistol });
  for (let i = 0; i < swapTicksTo('revolver') + 2; i++) tick(h, p);
  expect(p.state.weapon.active).toBe('pistol');
  expect(p.state.weapon.secondary).toBe('revolver');
}

/**
 * The revolver has a real 1.5 degree hip cone, so a test that wants to hit an exact body part uses a
 * spread seed (shotIndex) whose deviation is tiny: the shot then goes where it is aimed.
 */
function centredShotIndex(playerId: number): number {
  const fwd = viewDir(0, 0);
  for (let i = 0; i < 50000; i++) {
    const d = shotDirection(playerId, i, 0, 0, WEAPONS.revolver.hipSpreadDeg);
    const dev = Math.acos(Math.min(1, d.x * fwd.x + d.y * fwd.y + d.z * fwd.z)) / DEG2RAD;
    if (dev < 0.06) return i; // 2.6 cm at 25 m
  }
  throw new Error('no centred seed');
}

const EYE = 1.65;

/**
 * Shooter at z = +dist/2 looking toward -z, target at z = -dist/2 facing it, on test-box's open
 * middle. Fires one revolver shot at height `y`, `side` metres off the target's centre line.
 */
function shootAt(dist: number, y: number, side = 0) {
  const h = harness();
  const a = addAt(h, 0, dist / 2, 0, 'revolver');
  const b = addAt(h, 0, -dist / 2, 180);
  tick(h);
  drawRevolver(h, a.p);
  a.p.state.weapon.shotIndex = centredShotIndex(a.p.id);
  const pitch = Math.atan2(y - EYE, dist);
  const yaw = Math.atan2(-side, dist); // +yaw turns left (toward -x)
  tick(h, a.p, { buttons: Button.Fire, yaw, pitch });
  return { a, b, dealt: TOTAL_HP - (b.p.state.shield + b.p.state.health) };
}

describe('revolver one-shot (s17)', () => {
  const PARTS: [string, number, number][] = [
    ['head', 1.62, 0],
    ['chest', 1.3, 0],
    ['stomach', 1.0, 0],
    ['arm (edge of the body at the shoulder)', 1.25, 0.26],
    ['leg', 0.5, 0],
    ['foot', 0.1, 0],
  ];
  for (const dist of [5, 25]) {
    for (const [part, y, side] of PARTS) {
      it(`${part} at ${dist} m kills a full-HP player`, () => {
        const { a, b } = shootAt(dist, y, side);
        expect(b.p.state.alive, `${part} ${dist} m`).toBe(false);
        const hc = a.conn.events('hitConfirm');
        expect(hc).toHaveLength(1);
        expect(hc[0]).toMatchObject({ killed: true, damage: TOTAL_HP });
        expect(hc[0]!.headshot).toBe(part === 'head');
        expect(b.conn.events('kill')[0]).toMatchObject({ weapon: 'revolver' });
      });
    }
  }

  it('a body shot through a wall does not kill (D187 x0.5: 80)', () => {
    // Cover wall at x in [-12, -11], z in [-8, -2]; shooter at x -15 looking +x, target at x -8.
    const h = harness();
    const a = addAt(h, -15, -5, -90, 'revolver');
    const b = addAt(h, -8, -5, 90);
    tick(h);
    drawRevolver(h, a.p);
    a.p.state.weapon.shotIndex = centredShotIndex(a.p.id);
    tick(h, a.p, { buttons: Button.Fire, yaw: -90 * DEG2RAD, pitch: Math.atan2(1.0 - EYE, 7) });
    expect(b.p.state.alive).toBe(true);
    const dealt = TOTAL_HP - (b.p.state.shield + b.p.state.health);
    expect(dealt).toBeCloseTo(WEAPONS.revolver.bodyDamage * 0.5, 5);
  });

  it('ADS input does nothing with the revolver', () => {
    const h = harness();
    const a = addAt(h, 0, 5, 0, 'revolver');
    tick(h);
    drawRevolver(h, a.p);
    for (let i = 0; i < 30; i++) tick(h, a.p, { buttons: Button.Ads });
    expect(a.p.state.weapon.adsT).toBe(0);
    // The snapshot never says "aiming" either.
    a.conn.clear();
    for (let i = 0; i < 3; i++) tick(h, a.p, { buttons: Button.Ads });
    const snaps = a.conn.of('snapshot');
    expect(snaps.length).toBeGreaterThan(0);
    for (const s of snaps) {
      const me = s.players.find((p) => p.id === a.p.id)!;
      expect(me.ads).toBe(false);
      expect(me.weapon).toBe('revolver');
      expect(me.own?.secondary).toBe('revolver');
      expect(me.own?.pistolMag).toBe(6);
    }
  });
});

describe('secondary selection (s17, v15)', () => {
  it('a chosen revolver is in the lobby state and spawns with the player', () => {
    const h = harness();
    const a = h.room.addPlayer(new FakeConn(), 'A')!;
    const b = h.room.addPlayer(new FakeConn(), 'B')!;
    expect(a.state.secondary).toBe('pistol'); // default
    h.room.onJson(a.id, { t: 'selectSecondary', secondary: 'revolver' });
    expect(a.state.secondary).toBe('revolver');
    const lobby = h.room.lobbyState();
    expect(lobby.players.find((p) => p.id === a.id)!.secondary).toBe('revolver');
    expect(lobby.players.find((p) => p.id === b.id)!.secondary).toBe('pistol');
    h.room.onJson(a.id, { t: 'startMatch' });
    for (let i = 0; i < 60 * 4; i++) tick(h);
    expect(a.state.alive).toBe(true);
    expect(a.state.weapon.secondary).toBe('revolver');
    expect(a.state.weapon.pistolAmmo).toEqual({ mag: 6, reserve: 18 });
    expect(b.state.weapon.secondary).toBe('pistol');
  });

  it('a change while alive applies at the next spawn, not to the gun in hand', () => {
    const h = harness();
    const a = addAt(h, 0, 5, 0, 'pistol');
    h.room.onJson(a.p.id, { t: 'selectSecondary', secondary: 'revolver' });
    expect(a.p.state.secondary).toBe('revolver');
    expect(a.p.state.weapon.secondary).toBe('pistol');
    spawnPlayer(a.p.state, { x: 0, y: 0, z: 5 }, 0, 0);
    expect(a.p.state.weapon.secondary).toBe('revolver');
  });

  it('invalid values are rejected: by the codec, and by the server if they get past it', () => {
    for (const bad of [
      '{"t":"selectSecondary","secondary":"ar"}',
      '{"t":"selectSecondary","secondary":"rocket"}',
      '{"t":"selectSecondary"}',
      '{"t":"selectSecondary","secondary":1}',
    ])
      expect(() => decodeClientMessage(bad)).toThrow(ProtocolError);
    const h = harness();
    const a = h.room.addPlayer(new FakeConn(), 'A')!;
    h.room.onJson(a.id, { t: 'selectSecondary', secondary: 'sniper' as SecondaryId });
    expect(a.state.secondary).toBe('pistol');
  });
});
