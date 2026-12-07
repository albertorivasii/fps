// Window vaults (s12): jump facing a thin sill under a gap to vault through to the far side.
import { beforeAll, describe, expect, it } from 'vitest';
import { MANTLE } from '../config';
import { maps } from '../maps';
import type { MapBrush, MapData, Vec3 } from '../maps/schema';
import { Button } from '../protocol/buttons';
import { createWorld, disposePhysicsWorld, initPhysics } from './physics';
import type { PhysicsWorld } from './physics';
import { stepPlayer } from './player';
import { MANTLE_TICKS, VAULT_TICKS, isVaulting } from './movement';
import { createPlayerState, spawnPlayer } from './state';
import type { InputCmd, PlayerState } from './types';

const FWD = 127;
/** Yaw looking toward -z / +z. */
const NZ = 0;
const PZ = Math.PI;

const box = (min: Vec3, max: Vec3): MapBrush => ({ min, max, material: 'c' });
const FLOOR = box([-30, -1, -30], [30, 0, 30]);

interface WindowSpec {
  sill?: number;
  opening?: number;
  width?: number;
  depth?: number;
}
/** A 3 m wall across x with its near (+z) face at z = -1 and a window centred on x = 0. */
function windowBrushes({ sill = 1.0, opening = 1.0, width = 1.0, depth = 0.3 }: WindowSpec = {}) {
  const z0 = -1 - depth;
  const hw = width / 2;
  return [
    box([-4, 0, z0], [-hw, 3, -1]),
    box([hw, 0, z0], [4, 3, -1]),
    box([-hw, 0, z0], [hw, sill, -1]),
    box([-hw, sill + opening, z0], [hw, 3, -1]),
  ];
}
function mapOf(brushes: MapBrush[]): MapData {
  return { ...maps['test-box'], id: 'window', brushes, ramps: [], ladders: [] };
}

interface Sim {
  p: PlayerState;
  w: PhysicsWorld;
  tick: number;
}
const input = (p: PlayerState, buttons = 0, moveZ = 0): InputCmd => ({
  seq: 0,
  renderTick: 0,
  buttons,
  yaw: p.yaw,
  pitch: p.pitch,
  moveX: 0,
  moveZ,
});
function run(sim: Sim, ticks: number, buttons = 0, moveZ = 0, each?: () => void): void {
  for (let i = 0; i < ticks; i++) {
    stepPlayer(sim.p, input(sim.p, buttons, moveZ), sim.w, sim.tick++);
    each?.();
  }
}
function sim(w: PhysicsWorld, x: number, z: number, yaw: number): Sim {
  return { p: spawnPlayer(createPlayerState(1, 'ar'), { x, y: 0, z }, yaw, 0), w, tick: 0 };
}
/** Walks into whatever is ahead, presses jump once, and returns true if a vault started. */
function walkAndJump(s: Sim): boolean {
  run(s, 40, 0, FWD);
  run(s, 1, Button.Jump, FWD);
  return isVaulting(s.p);
}

beforeAll(async () => {
  await initPhysics();
});

describe('window vault', () => {
  it('vaults through a 1 m sill / 1 m opening from the front, crouched, in 0.45 s', async () => {
    const w = await createWorld(mapOf([FLOOR, ...windowBrushes()]));
    const s = sim(w, 0, 0, NZ);
    expect(walkAndJump(s)).toBe(true);
    expect(s.p.stance).toBe('crouch');
    expect(s.p.mantle!.endTick - s.p.mantle!.startTick).toBe(VAULT_TICKS);
    expect(VAULT_TICKS).toBe(Math.round(MANTLE.vaultDurationSec * 60));
    let fired = 0;
    let maxY = 0;
    for (let i = 0; i < VAULT_TICKS; i++) {
      const r = stepPlayer(s.p, input(s.p, Button.Fire, FWD), w, s.tick++);
      if (s.p.mantle) fired += r.shots.length;
      maxY = Math.max(maxY, s.p.pos.y);
    }
    expect(fired).toBe(0);
    expect(s.p.mantle).toBeNull();
    expect(maxY).toBeGreaterThan(1.0);
    expect(maxY).toBeLessThan(1.1);
    expect(s.p.pos.z).toBeLessThan(-1.3 - 0.35); // clear of the far face
    expect(s.p.pos.y).toBeCloseTo(0.02, 2);
    expect(s.p.stance).toBe('stand'); // room to stand on landing
    run(s, 10);
    expect(s.p.grounded).toBe(true);
    expect(s.p.pos.z).toBeLessThan(-1.65);
    disposePhysicsWorld(w);
  });

  it('vaults back through from the other side', async () => {
    const w = await createWorld(mapOf([FLOOR, ...windowBrushes()]));
    const s = sim(w, 0, -4, PZ);
    expect(walkAndJump(s)).toBe(true);
    run(s, VAULT_TICKS + 5);
    expect(s.p.pos.z).toBeGreaterThan(-1 + 0.35);
    expect(s.p.pos.y).toBeLessThan(0.05);
    disposePhysicsWorld(w);
  });

  it('lines up with the gap when the player is off-centre', async () => {
    const w = await createWorld(mapOf([FLOOR, ...windowBrushes({ width: 0.9 })]));
    const s = sim(w, 0.3, 0, NZ);
    expect(walkAndJump(s)).toBe(true);
    run(s, VAULT_TICKS + 5);
    expect(s.p.pos.z).toBeLessThan(-1.6);
    expect(Math.abs(s.p.pos.x)).toBeLessThan(0.45 - 0.35 + 0.02);
    disposePhysicsWorld(w);
  });

  it.each([
    ['a 0.7 m opening', { opening: 0.7 }],
    ['a 0.65 m wide window', { width: 0.65 }],
    ['a 0.8 m deep wall', { depth: 0.8 }],
  ])('refuses %s', async (_name, spec) => {
    const w = await createWorld(mapOf([FLOOR, ...windowBrushes(spec)]));
    const s = sim(w, 0, 0, NZ);
    expect(walkAndJump(s)).toBe(false);
    expect(s.p.mantle).toBeNull();
    run(s, 60, 0, FWD);
    expect(s.p.pos.z).toBeGreaterThan(-1); // still on the near side
    disposePhysicsWorld(w);
  });

  it('accepts the configured limits: 0.8 m opening, 0.6 m deep wall', async () => {
    const w = await createWorld(
      mapOf([FLOOR, ...windowBrushes({ opening: MANTLE.windowMinOpening + 0.01, depth: 0.6 })]),
    );
    expect(walkAndJump(sim(w, 0, 0, NZ))).toBe(true);
    disposePhysicsWorld(w);
  });

  it('refuses when there is no floor on the far side (or it is too far down)', async () => {
    const near = box([-30, -1, -1], [30, 0, 30]);
    const pit = box([-30, -6, -30], [30, -5, -1]); // 6 m below the sill
    const w = await createWorld(mapOf([near, pit, ...windowBrushes()]));
    const s = sim(w, 0, 0, NZ);
    expect(walkAndJump(s)).toBe(false);
    disposePhysicsWorld(w);
    const none = await createWorld(mapOf([near, ...windowBrushes()]));
    expect(walkAndJump(sim(none, 0, 0, NZ))).toBe(false);
    disposePhysicsWorld(none);
  });

  it('drops onto a lower floor within reach', async () => {
    const near = box([-30, -1, -1], [30, 0, 30]);
    const low = box([-30, -2, -30], [30, -1, -1]); // 1 m lower: 2 m below the sill
    const w = await createWorld(mapOf([near, low, ...windowBrushes()]));
    const s = sim(w, 0, 0, NZ);
    expect(walkAndJump(s)).toBe(true);
    run(s, VAULT_TICKS + 5);
    expect(s.p.pos.y).toBeCloseTo(-0.98, 1);
    expect(s.p.grounded).toBe(true);
    disposePhysicsWorld(w);
  });

  it('lands crouched under a low ceiling and stays crouched until there is room', async () => {
    const ceiling = box([-4, 1.5, -6], [4, 1.7, -1.3]);
    const w = await createWorld(
      mapOf([FLOOR, ceiling, ...windowBrushes({ sill: 0.6, opening: 0.8 })]),
    );
    const s = sim(w, 0, 0, NZ);
    expect(walkAndJump(s)).toBe(true);
    run(s, VAULT_TICKS + 2);
    expect(s.p.mantle).toBeNull();
    expect(s.p.pos.z).toBeLessThan(-1.6);
    expect(s.p.stance).toBe('crouch');
    run(s, 120, 0, FWD); // crawl out from under it
    expect(s.p.stance).toBe('stand');
    disposePhysicsWorld(w);
  });

  it('a plain ledge or a window tall enough to stand in is still a normal mantle', async () => {
    const ledge = await createWorld(mapOf([FLOOR, box([-2, 0, -4], [2, 1.2, -1])]));
    const a = sim(ledge, 0, 0, NZ);
    expect(walkAndJump(a)).toBe(false);
    expect(a.p.mantle).not.toBeNull();
    expect(a.p.mantle!.endTick - a.p.mantle!.startTick).toBe(MANTLE_TICKS);
    expect(a.p.stance).toBe('stand');
    disposePhysicsWorld(ledge);
    // Sill 0.6, opening 2.0: there's room to stand on the sill, so you climb onto it.
    const door = await createWorld(mapOf([FLOOR, ...windowBrushes({ sill: 0.6, opening: 2.2 })]));
    const b = sim(door, 0, 0, NZ);
    expect(walkAndJump(b)).toBe(false);
    expect(b.p.mantle).not.toBeNull();
    disposePhysicsWorld(door);
  });

  it('a 1.6 m wall with nothing above stays a ledge mantle onto its top', async () => {
    const w = await createWorld(mapOf([FLOOR, box([-4, 0, -1.3], [4, 1.5, -1])]));
    const s = sim(w, 0, 0, NZ);
    expect(walkAndJump(s)).toBe(false);
    run(s, MANTLE_TICKS + 2);
    expect(s.p.pos.y).toBeGreaterThan(1.49);
    disposePhysicsWorld(w);
  });
});
