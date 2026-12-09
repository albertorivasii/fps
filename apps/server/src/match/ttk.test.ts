// Q12 balance check: measured time-to-kill per weapon, range, and hit zone, through the real
// sim + Combat (spread, recoil, falloff, fire cadence, reloads), with an input every tick.
//
// Setup: test-box, shooter fully aimed (ADS) and standing still on the open diagonal, target
// standing still with full shield + health. Two aim models:
//   - 'held':    the view stays on the aim point; recoil climbs freely (no recoil control).
//   - 'control': the view pulls down/sideways by exactly the current recoil (perfect control),
//                so only spread and cadence remain.
// TTK = first shot to death. Each cell is TRIALS kills with fresh spread seeds (shotIndex moves on).
// Set TTK_OUT=<file> to write the Markdown table (doc 08 / Q12).
import { writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  FIRE_INTERVAL_TICKS,
  HEALTH,
  TICK_RATE,
  WEAPONS,
  damageAtRange,
  isSecondaryId,
  initPhysics,
} from '@game/shared';
import type { WeaponId } from '@game/shared';
import { Combat } from '../combat';
import { Room } from '../room/room';
import { FakeConn } from '../room/testing';

beforeAll(() => initPhysics());

const WEAPON_LIST: WeaponId[] = ['sniper', 'ar', 'smg', 'pistol', 'revolver'];
const RANGES = [5, 15, 30, 50];
const AIM_Y = { body: 1.1, head: 1.62 } as const; // chest; head center (config/player.ts stand)
const EYE_Y = 1.65;
const TRIALS = 12;
const CAP_TICKS = TICK_RATE * 10;
const TOTAL_HP = HEALTH.maxShield + HEALTH.maxHealth;

type Zone = keyof typeof AIM_Y;
type AimModel = 'held' | 'control';

interface Cell {
  /** Seconds; Infinity = no kill within the cap. */
  times: number[];
  shots: number[];
}

/** Ideal TTK: every shot lands on the zone, fire as fast as allowed, at most one reload. */
export function theoreticalTtk(weapon: WeaponId, distM: number, zone: Zone) {
  const s = WEAPONS[weapon];
  const per = damageAtRange(weapon, distM) * (zone === 'head' ? s.headMultiplier : 1);
  const shots = Math.ceil(TOTAL_HP / per - 1e-9);
  let ticks = (shots - 1) * FIRE_INTERVAL_TICKS[weapon];
  if (shots > s.magSize) ticks += Math.round(s.reloadSec * TICK_RATE);
  return { shots, sec: ticks / TICK_RATE };
}

function measure(weapon: WeaponId, distM: number, zone: Zone, model: AimModel): Cell {
  const combat = new Combat({ onKill: (r, k) => r.match.recordKill(k) });
  const room = new Room({
    maxPlayers: 6,
    minPlayersToStart: 2,
    settings: { map: 'test-box', scoreLimit: 50, timeLimitSec: 1200 },
    snapshotRate: 30,
    hooks: combat.hooks,
    combat,
    random: () => 0,
  });
  const a = room.addPlayer(new FakeConn(), 'Shooter')!;
  const b = room.addPlayer(new FakeConn(), 'Target')!;
  room.onJson(a.id, {
    t: 'selectClass',
    cls:
      weapon === 'pistol' ||
      weapon === 'revolver' ||
      weapon === 'rocket' ||
      weapon === 'flamethrower'
        ? 'ar'
        : weapon,
  });
  if (weapon === 'revolver') room.onJson(a.id, { t: 'selectSecondary', secondary: 'revolver' });
  let t = 0;
  let seq = 0;
  const tick = () => room.runTick(t++);
  tick();
  room.onJson(a.id, { t: 'startMatch' });
  for (let i = 0; i < TICK_RATE * 4; i++) tick();

  // The x = z diagonal of test-box crosses no cover; 50 m fits between (-17.5,-17.5) and (17.9,17.9).
  const u = Math.SQRT1_2;
  const T = { x: -17.5, z: -17.5 };
  const S = { x: T.x + distM * u, z: T.z + distM * u };
  const yaw = Math.atan2(-(T.x - S.x), -(T.z - S.z)); // yaw 0 faces -z, +yaw turns left (D35)
  const pitch = Math.atan2(AIM_Y[zone] - EYE_Y, distM);

  const cell: Cell = { times: [], shots: [] };
  for (let trial = 0; trial < TRIALS; trial++) {
    for (let i = 0; i < TICK_RATE * 3 && !b.state.alive; i++) tick();
    for (const [p, pos, y] of [
      [a, S, yaw],
      [b, T, 0],
    ] as const) {
      p.state.pos = { x: pos.x, y: 0, z: pos.z };
      p.state.vel = { x: 0, y: 0, z: 0 };
      p.state.yaw = y;
      p.state.spawnProtectedUntilTick = 0;
    }
    const w = a.state.weapon;
    w.active = isSecondaryId(weapon) ? 'pistol' : 'primary';
    w.primaryAmmo.mag = WEAPONS[w.primary].magSize;
    w.primaryAmmo.reserve = WEAPONS[w.primary].magSize * WEAPONS[w.primary].spareMags;
    w.pistolAmmo.mag = WEAPONS[w.secondary].magSize;
    w.pistolAmmo.reserve = WEAPONS[w.secondary].magSize * WEAPONS[w.secondary].spareMags;
    w.reloadEndTick = null;
    w.swapEndTick = null;
    w.recoilPitch = 0;
    w.recoilYaw = 0;
    w.adsT = 1;
    w.nextFireTick = 0;
    const view = () =>
      model === 'control'
        ? { yaw: yaw - w.recoilYaw, pitch: pitch - w.recoilPitch }
        : { yaw, pitch };
    const send = (buttons: number) =>
      room.onInput(a.id, [{ seq: ++seq, renderTick: t, buttons, ...view(), moveX: 0, moveZ: 0 }]);
    for (let i = 0; i < 3; i++) {
      send(Button.Ads);
      tick();
    }
    b.state.health = HEALTH.maxHealth;
    b.state.shield = HEALTH.maxShield;

    const semi = WEAPONS[weapon].fireMode !== 'auto';
    const start = t;
    const firstShot = w.shotIndex;
    let sentFire = false;
    let deathTick = -1;
    while (t - start < CAP_TICKS) {
      // Semi/bolt fire on the press edge only, and a press during the cooldown is lost, so
      // click exactly when the weapon is ready (a perfect clicker), releasing in between.
      const fire: boolean = !semi || (!sentFire && t >= w.nextFireTick);
      send(Button.Ads | (fire ? Button.Fire : 0));
      sentFire = fire;
      tick();
      if (!b.state.alive) {
        deathTick = t - 1;
        break;
      }
    }
    cell.times.push(deathTick < 0 ? Infinity : (deathTick - start) / TICK_RATE);
    cell.shots.push(w.shotIndex - firstShot);
  }
  return cell;
}

const median = (xs: number[]) => [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)]!;
const fmt = (x: number) => (Number.isFinite(x) ? `${x.toFixed(2)} s` : 'no kill');

describe('Q12 time-to-kill (measured)', () => {
  it('measures every weapon x range x zone, and stays close to the ideal at short range', () => {
    const checks: (() => void)[] = [];
    const lines = [
      `| Weapon | Range | Zone | Ideal | Measured, recoil controlled (median / worst) | Measured, no recoil control (median / worst) | Shots (controlled) |`,
      `|---|---|---|---|---|---|---|`,
    ];
    for (const weapon of WEAPON_LIST) {
      for (const dist of RANGES) {
        for (const zone of ['body', 'head'] as const) {
          const ideal = theoreticalTtk(weapon, dist, zone);
          const ctl = measure(weapon, dist, zone, 'control');
          const held = measure(weapon, dist, zone, 'held');
          const ctlMed = median(ctl.times);
          const heldMed = median(held.times);
          lines.push(
            `| ${WEAPONS[weapon].name} | ${dist} m | ${zone} | ${ideal.shots} / ${ideal.sec.toFixed(2)} s | ` +
              `${fmt(ctlMed)} / ${fmt(Math.max(...ctl.times))} | ${fmt(heldMed)} / ${fmt(Math.max(...held.times))} | ` +
              `${median(ctl.shots)} |`,
          );
          const label = `${weapon} ${dist} m ${zone}`;
          checks.push(() => {
            // Never faster than the all-headshots ideal (recoil can carry chest shots into the head).
            const floor = theoreticalTtk(weapon, dist, 'head').sec;
            expect(Math.min(...ctl.times, ...held.times), label).toBeGreaterThanOrEqual(
              floor - 1e-9,
            );
            // D101c: with recoil recovering while firing, the AR body kill at 15 m works without
            // any recoil control, while controlled AR body kills stay at the ideal out to 30 m.
            if (weapon === 'ar' && zone === 'body' && dist === 15) {
              expect(heldMed, `${label} (no control)`).toBeLessThan(2);
            }
            if (weapon === 'ar' && zone === 'body' && dist <= 30) {
              expect(ctlMed, label).toBeCloseTo(ideal.sec, 9);
            }
            // At 5 m with recoil controlled, every trial kills, close to the ideal.
            if (dist === 5) {
              expect(ctl.times.every(Number.isFinite), label).toBe(true);
              expect(ctlMed, label).toBeLessThanOrEqual(ideal.sec + 0.5);
            }
          });
        }
      }
    }
    if (process.env.TTK_OUT) writeFileSync(process.env.TTK_OUT, lines.join('\n') + '\n');
    for (const c of checks) c();
    // The sniper is a one-shot body kill at every range (doc 08).
    for (const dist of RANGES) expect(theoreticalTtk('sniper', dist, 'body').shots).toBe(1);
    // D190: AR 4 body (300 ms) to 42 m, then 5; 3 head to 30 m; SMG 4 body / 3 head inside 14 m.
    for (const dist of RANGES) {
      const ar = theoreticalTtk('ar', dist, 'body');
      expect(ar.shots).toBe(dist <= 42 ? 4 : 5);
      expect(ar.sec).toBeCloseTo(dist <= 42 ? 0.3 : 0.4, 9);
    }
    for (const dist of [5, 15, 30]) expect(theoreticalTtk('ar', dist, 'head').shots).toBe(3);
    expect(theoreticalTtk('smg', 5, 'body').shots).toBe(4);
    expect(theoreticalTtk('smg', 5, 'body').sec).toBeCloseTo(0.2, 9);
    expect(theoreticalTtk('smg', 5, 'head').shots).toBe(3);
    // The SMG is faster up close (5 m and 15 m); from 22 m its falloff makes the AR faster.
    for (const dist of [5, 15])
      expect(theoreticalTtk('smg', dist, 'body').sec).toBeLessThan(
        theoreticalTtk('ar', dist, 'body').sec,
      );
    // D190: the AR wins from 21 m; past 42 m they tie on paper (the SMG's spread loses there).
    expect(theoreticalTtk('ar', 30, 'body').sec).toBeLessThan(
      theoreticalTtk('smg', 30, 'body').sec,
    );
    expect(theoreticalTtk('ar', 50, 'body').sec).toBeLessThanOrEqual(
      theoreticalTtk('smg', 50, 'body').sec + 1e-9,
    );
    // s17: the revolver is one shot (body or head) to ~38 m, two beyond.
    for (const dist of [5, 15, 30])
      for (const zone of ['body', 'head'] as const)
        expect(theoreticalTtk('revolver', dist, zone).shots).toBe(1);
    expect(theoreticalTtk('revolver', 50, 'body').shots).toBe(2);
  }, 120_000);
});
