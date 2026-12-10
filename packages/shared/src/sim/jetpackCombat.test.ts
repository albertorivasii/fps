// s19: every gun can aim and fire while jetpacking (thrust held), with or without Sprint held.
import { beforeAll, describe, expect, it } from 'vitest';
import { WEAPONS } from '../config';
import { maps } from '../maps';
import type { MapBrush, MapData } from '../maps/schema';
import { Button } from '../protocol/buttons';
import { createWorld, initPhysics } from './physics';
import type { PhysicsWorld } from './physics';
import { stepPlayer } from './player';
import { createPlayerState, heldWeapon, spawnPlayer } from './state';
import type { ClassId } from '../config/weapons';
import type { PlayerState } from './types';

const floor: MapBrush = { min: [-30, -1, -30], max: [30, 0, 30], material: 'c' };
const walls: MapBrush[] = [
  { min: [-20, 0, -20], max: [20, 10, -19.5], material: 'c' },
  { min: [-20, 0, 19.5], max: [20, 10, 20], material: 'c' },
  { min: [-20, 0, -20], max: [-19.5, 10, 20], material: 'c' },
  { min: [19.5, 0, -20], max: [20, 10, 20], material: 'c' },
];
const map: MapData = {
  ...maps['test-box'],
  id: 'custom',
  brushes: [floor, ...walls],
  ramps: [],
  ladders: [],
};

let w: PhysicsWorld;
beforeAll(async () => {
  await initPhysics();
  w = await createWorld(map);
});

const J = Button.Jump;
const ADS = Button.Ads;
const FIRE = Button.Fire;
const SPRINT = Button.Sprint;

/** Jump, then (a fresh press near the apex) hold thrust while aiming and firing. */
function flyAndShoot(
  cls: ClassId,
  extra: number,
  moveZ: number,
  aim = ADS,
  secondary: 'pistol' | 'revolver' | null = null,
) {
  const p: PlayerState = spawnPlayer(
    createPlayerState(1, cls, secondary ?? undefined),
    { x: 0, y: 0, z: 0 },
    0,
    0,
  );
  let tick = 0;
  const step = (buttons: number) =>
    stepPlayer(
      p,
      { seq: tick, renderTick: tick, buttons, yaw: 0, pitch: 0, moveX: 0, moveZ },
      w,
      tick++,
    );
  for (let i = 0; i < 10; i++) step(0);
  if (secondary) {
    step(Button.SelectPistol);
    for (let i = 0; i < 60; i++) step(0);
  }
  step(J | extra);
  for (let i = 0; i < 15; i++) step(extra);
  let shots = 0;
  let jetTicksWhileShooting = 0;
  let maxAds = 0;
  // Thrust held for 0.6 s: aim straight away, pull the trigger every other tick (semi guns).
  for (let i = 0; i < 36; i++) {
    const r = step(J | aim | extra | (i % 2 === 0 ? FIRE : 0));
    maxAds = Math.max(maxAds, p.weapon.adsT);
    if (r.shots.length > 0 && p.jetTicks > 0 && !p.grounded) {
      shots += r.shots.length;
      jetTicksWhileShooting++;
    }
  }
  return { shots, jetTicksWhileShooting, maxAds, held: heldWeapon(p) };
}

describe('aim and fire while jetpacking (s19)', () => {
  const classes: ClassId[] = ['ar', 'smg', 'sniper', 'shotgun'];
  for (const cls of classes)
    for (const [label, extra, moveZ] of [
      ['hovering', 0, 0],
      ['flying forward, Sprint held', SPRINT, 127],
    ] as const)
      it(`${cls}: aims fully and fires while thrusting (${label})`, () => {
        const r = flyAndShoot(cls, extra, moveZ);
        expect(r.maxAds).toBeCloseTo(1, 6);
        expect(r.shots).toBeGreaterThan(0);
      });

  for (const cls of classes)
    it(`${cls}: hip-fires while thrusting with Sprint held`, () => {
      const r = flyAndShoot(cls, SPRINT, 127, 0);
      expect(r.shots).toBeGreaterThan(0);
    });

  it('the pistol aims and fires while thrusting', () => {
    const r = flyAndShoot('ar', SPRINT, 127, ADS, 'pistol');
    expect(r.held).toBe('pistol');
    expect(r.maxAds).toBeCloseTo(1, 6);
    expect(r.shots).toBeGreaterThan(0);
  });

  it('the revolver (no ADS by design, D205) fires while thrusting', () => {
    const r = flyAndShoot('ar', SPRINT, 127, ADS, 'revolver');
    expect(WEAPONS.revolver.noAds).toBe(true);
    expect(r.held).toBe('revolver');
    expect(r.shots).toBeGreaterThan(0);
  });
});
