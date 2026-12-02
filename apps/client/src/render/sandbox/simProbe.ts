// Detects whether track C's shared sim is implemented yet, so the offline sandbox can use it the
// moment it lands and fall back to the client-only stand-ins until then.
import {
  Button,
  createPlayerState,
  spawnPlayer,
  stepMovement,
  stepWeapon,
  TICK_DT,
  v3,
} from '@game/shared';
import type { InputCmd, MapData, PhysicsWorld } from '@game/shared';

export interface SimSupport {
  movement: boolean;
  weapons: boolean;
}

const probeInput = (seq: number, buttons: number, moveZ: number): InputCmd => ({
  seq,
  renderTick: seq,
  buttons,
  yaw: 0,
  pitch: 0,
  moveX: 0,
  moveZ,
});

/** Runs a few ticks of the shared sim on a throwaway player. Never throws. */
export function probeSharedSim(map: MapData, world: PhysicsWorld): SimSupport {
  const sp = map.spawns[0];
  const pos = sp ? v3(sp.pos[0], sp.pos[1], sp.pos[2]) : v3();
  let movement = false;
  let weapons = false;
  try {
    const s = spawnPlayer(createPlayerState(0, 'ar'), pos, 0, 0);
    for (let i = 0; i < 15; i++) stepMovement(s, probeInput(i, 0, 127), world, TICK_DT);
    movement =
      Math.hypot(s.pos.x - pos.x, s.pos.y - pos.y, s.pos.z - pos.z) > 1e-3 ||
      Math.hypot(s.vel.x, s.vel.y, s.vel.z) > 1e-3;
  } catch (err) {
    console.warn('[sandbox] shared stepMovement threw; using fallback', err);
  }
  try {
    const s = spawnPlayer(createPlayerState(0, 'ar'), pos, 0, 0);
    for (let i = 0; i < 15; i++) stepWeapon(s, probeInput(i, Button.Ads, 0), i);
    weapons = s.weapon.adsT > 0;
  } catch (err) {
    console.warn('[sandbox] shared stepWeapon threw; using fallback', err);
  }
  return { movement, weapons };
}
