// Accuracy check for the two automatic guns: what share of a full magazine lands on a standing,
// body-sized target (the real stand hitboxes) when the trigger is simply held.
//
// Setup: shooter at the origin aiming at the chest (1.1 m), target `range` metres away. The real
// weapon sim (`stepWeapon`) produces every shot (spread, recoil, bloom, movement modifiers) and the
// real hitbox raycast decides hits. Two players:
//   - 'none':    the mouse is held still; recoil climbs freely.
//   - 'pull':    a steady pull-down at the gun's average climb rate, wrong by -30 % .. +30 %
//                (five players), so a rough effort, not a perfect one. The same player also leans
//                against the gun's learnable side pattern (`recoilDriftDeg`, s21/s22) with the
//                same error.
// "Strafing" sets the walk velocity (aimed: walk x ADS speed) so the movement spread modifier
// applies; the shooter is assumed to keep the aim on the target while moving.
// Each cell is the mean over SEEDS player ids (the spread/recoil seed).
// Set ACCURACY_OUT=<file> to write the Markdown table (doc 08).
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  Button,
  MOVEMENT,
  TICK_RATE,
  WEAPONS,
  createPlayerState,
  hitboxesAt,
  raycastHitboxes,
  spawnPlayer,
  stepWeapon,
  weaponStats,
} from '@game/shared';
import type { InputCmd } from '@game/shared';

type Gun = 'ar' | 'smg';
/** 'down' = pulls down only and ignores the side pattern (the untrained player). */
type Player = 'none' | 'pull' | 'down';

const GUNS: Gun[] = ['ar', 'smg'];
const RANGES = [10, 20, 35];
const AIM_Y = 1.1; // chest, as in ttk.test.ts
const EYE_Y = 1.65;
const SEEDS = 24;
/** The rough player's pull-down rate as a multiple of the gun's true average climb rate. */
const PULL_ERRORS = [0.7, 0.85, 1, 1.15, 1.3];

interface Spray {
  hits: number;
  shots: number;
  /** Recoil left on the gun when the magazine ran dry (radians). */
  endRecoil: number;
  ticks: number;
}

/** One full magazine with the trigger held. `pullRadPerSec` = how fast the view is pulled down. */
function spray(
  gun: Gun,
  range: number,
  ads: boolean,
  moving: boolean,
  id: number,
  pullRadPerSec: number,
  /** Share of the learnable side sway the player counters (0 = none). */
  follow = 0,
): Spray {
  const p = spawnPlayer(createPlayerState(id, gun), { x: 0, y: 0, z: 0 }, 0, 0);
  p.pos.y = 0;
  const hb = hitboxesAt({ x: 0, y: 0, z: -range }, 'stand'); // yaw 0 faces -z
  const pitch0 = Math.atan2(AIM_Y - EYE_Y, range);
  const buttons = Button.Fire | (ads ? Button.Ads : 0);
  if (ads) p.weapon.adsT = 1;
  const speed = MOVEMENT.walkSpeed * WEAPONS[gun].moveSpeedMult * (ads ? MOVEMENT.adsSpeedMult : 1);
  const out: Spray = { hits: 0, shots: 0, endRecoil: 0, ticks: 0 };
  const mag = WEAPONS[gun].magSize;
  const st = weaponStats(gun);
  const driftPerShot = (n: number) =>
    st.recoilDriftDeg && st.recoilDriftPeriodShots
      ? ((st.recoilDriftDeg * Math.PI) / 180) *
        Math.cos((2 * Math.PI * n) / st.recoilDriftPeriodShots)
      : 0;
  let drift = 0;
  for (let t = 0; out.shots < mag; t++) {
    // What stepMovement would have set before the weapon step.
    p.vel.x = moving ? speed : 0;
    p.yaw = -follow * drift;
    p.pitch = pitch0 - (pullRadPerSec * t) / TICK_RATE;
    const cmd: InputCmd = {
      seq: t,
      renderTick: t,
      buttons,
      yaw: p.yaw,
      pitch: p.pitch,
      moveX: moving ? 1 : 0,
      moveZ: 0,
    };
    const res = stepWeapon(p, cmd, t);
    p.prevButtons = buttons;
    for (const s of res.shots) {
      drift += driftPerShot(out.shots);
      out.shots++;
      if (raycastHitboxes(s.origin, s.dir, hb, 500)) out.hits++;
    }
    out.endRecoil = p.weapon.recoilPitch;
    out.ticks = t;
  }
  return out;
}

/** Average climb of an uncontrolled magazine, radians per second. */
function climbRate(gun: Gun, ads: boolean): number {
  const s = spray(gun, 10, ads, false, 1, 0);
  return s.endRecoil / (s.ticks / TICK_RATE);
}

/** Mean hit share (0..1) of a full magazine. */
function hitShare(gun: Gun, range: number, ads: boolean, moving: boolean, player: Player): number {
  const rate = climbRate(gun, ads);
  const errs = player === 'none' ? [0] : PULL_ERRORS;
  let hits = 0;
  let shots = 0;
  for (const e of errs) {
    for (let id = 1; id <= SEEDS; id++) {
      const s = spray(gun, range, ads, moving, id, e * rate, player === 'pull' ? e : 0);
      hits += s.hits;
      shots += s.shots;
    }
  }
  return hits / shots;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

describe('AR and SMG accuracy: share of a held magazine on a body-sized target', () => {
  const cell = new Map<string, number>();
  const get = (gun: Gun, range: number, ads: boolean, moving: boolean, player: Player) => {
    const key = `${gun} ${range} ${ads} ${moving} ${player}`;
    if (!cell.has(key)) cell.set(key, hitShare(gun, range, ads, moving, player));
    return cell.get(key)!;
  };

  it('writes the table', () => {
    const lines = [
      '| Weapon | Range | Aim | Pattern learned, standing | Pattern learned, strafing | Pulls down only, standing | No control, standing | No control, strafing |',
      '|---|---|---|---|---|---|---|---|',
    ];
    for (const gun of GUNS)
      for (const ads of [true, false])
        for (const range of RANGES)
          lines.push(
            `| ${WEAPONS[gun].name} | ${range} m | ${ads ? 'ADS' : 'hip'} | ` +
              `${pct(get(gun, range, ads, false, 'pull'))} | ${pct(get(gun, range, ads, true, 'pull'))} | ` +
              `${pct(get(gun, range, ads, false, 'down'))} | ` +
              `${pct(get(gun, range, ads, false, 'none'))} | ${pct(get(gun, range, ads, true, 'none'))} |`,
          );
    if (process.env.ACCURACY_OUT) writeFileSync(process.env.ACCURACY_OUT, lines.join('\n') + '\n');
    expect(lines).toHaveLength(2 + GUNS.length * 2 * RANGES.length);
  });

  it('aimed, with a rough pull-down: nearly the whole magazine lands at the intended ranges', () => {
    // s22: recoil is all pattern (no random side movement), so a player who has learned it lands
    // nearly everything; the AR's heavier climb costs a little more at range.
    for (const gun of GUNS)
      expect(get(gun, 10, true, false, 'pull'), `${gun} 10 m`).toBeGreaterThanOrEqual(0.97);
    expect(get('ar', 20, true, false, 'pull')).toBeGreaterThanOrEqual(0.9);
    expect(get('smg', 20, true, false, 'pull')).toBeGreaterThanOrEqual(0.8);
    expect(get('ar', 35, true, false, 'pull')).toBeGreaterThanOrEqual(0.7);
    expect(get('smg', 35, true, false, 'pull')).toBeGreaterThanOrEqual(0.5);
  });

  it('aimed, with no control: a third or more up close, half the magazine or less from 20 m', () => {
    for (const gun of GUNS) {
      const near = get(gun, 10, true, false, 'none');
      const mid = get(gun, 20, true, false, 'none');
      const far = get(gun, 35, true, false, 'none');
      expect(near, `${gun} 10 m`).toBeGreaterThanOrEqual(0.3);
      expect(near, `${gun} 10 m`).toBeLessThanOrEqual(0.85);
      expect(mid, `${gun} 20 m`).toBeGreaterThanOrEqual(0.1);
      expect(mid, `${gun} 20 m`).toBeLessThanOrEqual(0.5);
      expect(far, `${gun} 35 m`).toBeLessThanOrEqual(0.3);
      // Trying is worth a lot more than not trying.
      expect(get(gun, 20, true, false, 'pull') - mid, `${gun} 20 m gap`).toBeGreaterThanOrEqual(
        0.4,
      );
    }
  });

  it('skill gap: learning the side pattern is worth a lot at range, and there is no random side movement', () => {
    for (const gun of GUNS) {
      expect(WEAPONS[gun].recoilWobbleDeg, gun).toBe(0);
      const learned = get(gun, 35, true, false, 'pull');
      const downOnly = get(gun, 35, true, false, 'down');
      expect(learned - downOnly, `${gun} 35 m`).toBeGreaterThanOrEqual(0.15);
      expect(get(gun, 20, true, false, 'pull'), `${gun} 20 m`).toBeGreaterThan(
        get(gun, 20, true, false, 'down'),
      );
    }
  });

  it('strafing costs at most 3 points of hit share in every cell', () => {
    for (const gun of GUNS)
      for (const ads of [true, false])
        for (const range of RANGES)
          for (const player of ['pull', 'none'] as const) {
            const stand = get(gun, range, ads, false, player);
            const move = get(gun, range, ads, true, player);
            expect(Math.abs(stand - move), `${gun} ${range} m ads=${ads} ${player}`).toBeLessThan(
              0.03,
            );
          }
  });

  it('hipfire works at 10 m and is clearly looser than aiming at 20 m', () => {
    for (const gun of GUNS) {
      expect(get(gun, 10, false, false, 'pull'), `${gun} 10 m`).toBeGreaterThanOrEqual(0.9);
      const hip = get(gun, 20, false, false, 'pull');
      expect(hip, `${gun} 20 m`).toBeGreaterThanOrEqual(0.35);
      expect(hip, `${gun} 20 m`).toBeLessThanOrEqual(get(gun, 20, true, false, 'pull') - 0.2);
    }
  });

  it('weapon identity: the AR holds up better at range, the SMG from the hip', () => {
    // The patterns: the AR climbs more per shot and sways slowly; the SMG zig-zags fast.
    expect(WEAPONS.ar.recoilKickDeg).toBeGreaterThan(WEAPONS.smg.recoilKickDeg);
    expect(WEAPONS.smg.recoilDriftPeriodShots).toBeLessThan(WEAPONS.ar.recoilDriftPeriodShots);
    for (const range of [10, 20])
      expect(get('smg', range, false, false, 'pull'), `${range} m hip`).toBeGreaterThan(
        get('ar', range, false, false, 'pull'),
      );
    // The SMG climbs faster (deg/s) and is looser when aimed.
    expect(climbRate('smg', true)).toBeGreaterThan(climbRate('ar', true));
    expect(WEAPONS.smg.adsSpreadDeg).toBeGreaterThan(WEAPONS.ar.adsSpreadDeg);
  });
});
