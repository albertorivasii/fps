// Rapier world built from map data. Same code on client and server.
// TODO(track C): build colliders from brushes, ramps (oriented boxes), and ladder volumes;
// create the kinematic character controller (step-up 0.4 m, slopes); expose raycasts for
// hitscan, mantle checks, and spawn line-of-sight.
import RAPIER from '@dimforge/rapier3d-compat';
import type { MapData } from '../maps/schema';

let initPromise: Promise<void> | null = null;

/** Loads the Rapier WASM. Await once at startup (client and server) before creating worlds. */
export function initPhysics(): Promise<void> {
  initPromise ??= RAPIER.init();
  return initPromise;
}

export interface PhysicsWorld {
  map: MapData;
  /** The Rapier world. Null until track C builds it. */
  rapier: RAPIER.World | null;
}

/** TODO(track C): build the Rapier world. Currently returns an empty shell holding the map. */
export function createPhysicsWorld(map: MapData): PhysicsWorld {
  return { map, rapier: null };
}

/** The sim world handle. */
export type SimWorld = PhysicsWorld;

/** Loads Rapier (once) and builds the world for `map`. */
export async function createWorld(map: MapData): Promise<PhysicsWorld> {
  await initPhysics();
  return createPhysicsWorld(map);
}

export { RAPIER };
