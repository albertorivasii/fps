// Every window listed in the map docs can be vaulted through from both sides (s12, doc 07 Mantle).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Button } from '../protocol/buttons';
import { createWorld, disposePhysicsWorld, raycastWorld } from '../sim/physics';
import type { PhysicsWorld } from '../sim/physics';
import { VAULT_TICKS, isVaulting } from '../sim/movement';
import { stepPlayer } from '../sim/player';
import { createPlayerState, spawnPlayer } from '../sim/state';
import { maps } from './index';
import type { MapId } from './index';

/**
 * A window: the sill brush's footprint. `axis` is the direction you cross it in ('x': the wall runs
 * along z). The test stands 0.25 m off each face, in front of the opening's centre.
 */
interface Window {
  name: string;
  min: [number, number];
  max: [number, number];
  axis: 'x' | 'z';
  /** Only vaultable from the - or + side (an obstacle right behind the other face). */
  oneWay?: '-' | '+';
}

const WINDOWS: Record<Exclude<MapId, 'test-box'>, Window[]> = {
  'desert-outpost': [
    { name: 'mudbrick, north wall', min: [-5, -6], max: [-3.8, -5.6], axis: 'z' },
    { name: 'mudbrick, south wall', min: [3.5, 5.6], max: [4.7, 6], axis: 'z' },
    {
      name: 'mudbrick, east wall (in over the crate)',
      min: [5.6, 3],
      max: [6, 4.2],
      axis: 'x',
      oneWay: '+',
    },
    { name: 'pump house, west wall', min: [12, -1], max: [12.4, 0.2], axis: 'x' },
    { name: 'south shed, west wall', min: [12, 19], max: [12.4, 20.2], axis: 'x' },
  ],
  'downtown-crossroads': [
    { name: 'north shop, north wall', min: [-14.6, -10.4], max: [-12.6, -10], axis: 'z' },
    { name: 'north shop, street side', min: [-10.4, -25.6], max: [-10, -23.6], axis: 'x' },
    { name: 'laundromat, street side', min: [10, -22], max: [10.4, -20], axis: 'x' },
    { name: 'loading dock, street side', min: [10, 20], max: [10.4, 22], axis: 'x' },
  ],
  drydock: [
    { name: 'office back window (yard wall)', min: [11, 11.2], max: [11.5, 12.2], axis: 'x' },
    { name: 'office north wall', min: [16.6, 10], max: [17.5, 10.3], axis: 'z' },
  ],
};

/** Yaw that looks along +axis / -axis (yaw 0 looks toward -z, +yaw turns left). */
const yawFor = (axis: 'x' | 'z', dir: 1 | -1): number =>
  axis === 'x' ? (dir > 0 ? -Math.PI / 2 : Math.PI / 2) : dir > 0 ? Math.PI : 0;

function floorY(w: PhysicsWorld, x: number, z: number): number {
  const hit = raycastWorld(w, { x, y: 3, z }, { x: 0, y: -1, z: 0 }, 6);
  if (!hit) throw new Error(`no floor at ${x}, ${z}`);
  return hit.point.y;
}

/** Stands 0.25 m off one face looking through the window, presses jump; returns the end position. */
function vault(w: PhysicsWorld, win: Window, dir: 1 | -1) {
  const i = win.axis === 'x' ? 0 : 1;
  const j = 1 - i;
  const centre = (win.min[j] + win.max[j]) / 2;
  const face = dir > 0 ? win.min[i] : win.max[i];
  const along = face - dir * (0.35 + 0.25);
  const [x, z] = i === 0 ? [along, centre] : [centre, along];
  const yaw = yawFor(win.axis, dir);
  const p = spawnPlayer(createPlayerState(1, 'ar'), { x, y: floorY(w, x, z), z }, 0, 0);
  const cmd = (buttons: number) => ({
    seq: 0,
    renderTick: 0,
    buttons,
    yaw,
    pitch: 0,
    moveX: 0,
    moveZ: 127,
  });
  let tick = 0;
  for (let k = 0; k < 12; k++) stepPlayer(p, cmd(0), w, tick++); // walk up to the sill
  stepPlayer(p, cmd(Button.Jump), w, tick++);
  const started = isVaulting(p);
  for (let k = 0; k < VAULT_TICKS + 2; k++) stepPlayer(p, cmd(0), w, tick++);
  const pos = i === 0 ? p.pos.x : p.pos.z;
  const farFace = dir > 0 ? win.max[i] : win.min[i];
  return { started, crossed: (pos - farFace) * dir > 0.35, grounded: p.grounded };
}

const worlds = new Map<string, PhysicsWorld>();
beforeAll(async () => {
  for (const id of Object.keys(WINDOWS)) worlds.set(id, await createWorld(maps[id as MapId]));
});
afterAll(() => {
  for (const w of worlds.values()) disposePhysicsWorld(w);
});

describe.each(Object.entries(WINDOWS))('%s windows', (id, list) => {
  it('has windows', () => expect(list.length).toBeGreaterThanOrEqual(2));
  it.each(list.flatMap((win) => [[win.name, '-', win] as const, [win.name, '+', win] as const]))(
    '%s: from the %s side',
    (_name, side, win) => {
      const dir = side === '-' ? 1 : -1;
      const r = vault(worlds.get(id)!, win, dir);
      if (win.oneWay && win.oneWay !== side) {
        expect(r.started).toBe(false);
        return;
      }
      expect(r.started).toBe(true);
      expect(r.crossed).toBe(true);
      expect(r.grounded).toBe(true);
    },
  );
});
