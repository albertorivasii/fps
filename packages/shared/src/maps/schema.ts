// Map JSON schema (doc 10). Contract shared by the map files, the validator, physics, and the renderer.
// There is no implicit ground plane: floors are brushes.
import type { SpecialWeaponId } from '../config/weapons';

export type Vec3 = [number, number, number]; // meters, y is up
export type Lane = 'long' | 'medium' | 'short';
export type Facing = '+x' | '-x' | '+z' | '-z';
export interface MapBrush {
  min: Vec3;
  max: Vec3;
  material: string;
  tags?: string[];
} // solid axis-aligned box; collision + render
export interface MapRamp {
  from: Vec3;
  to: Vec3;
  width: number;
  material: string;
} // from/to = center of low edge / high edge on the walking surface
export interface MapLadder {
  base: Vec3;
  height: number;
  facing: Facing;
} // base = bottom center at the wall face; facing = direction the climber looks (toward the wall)
export interface MapProp {
  model: string;
  pos: Vec3;
  yaw: number;
  collide: 'none' | 'box';
  /** Render-only size multiplier (uniform, or per axis in the prop's local frame). Default 1. */
  scale?: number | Vec3;
}
export interface MapSpawn {
  pos: Vec3;
  yaw: number;
  lane: Lane;
} // pos on the walking surface; yaw in degrees, 0 = facing -z
export interface MapWeaponPickup {
  /**
   * The gun lying here: the Rocket Launcher or (s15) the Flamethrower (config `SPECIAL_WEAPON_IDS`;
   * the Super Shotgun before s13).
   */
  weapon: SpecialWeaponId;
  pos: Vec3;
} // pos on the walking surface. Never collides; the sim's world ignores it (server pickup logic only)
/** A health pack (doc 09, D169). `pos` on the walking surface; never collides (server logic only). */
export interface MapHealthPack {
  pos: Vec3;
}
export interface MapEnvironment {
  hdri: string;
  sun: { dir: Vec3; intensity: number };
  fog: { color: string; near: number; far: number };
}
export interface MapData {
  id: string;
  name: string;
  bounds: { min: Vec3; max: Vec3 };
  environment: MapEnvironment;
  brushes: MapBrush[];
  ramps: MapRamp[];
  ladders: MapLadder[];
  props: MapProp[];
  spawns: MapSpawn[];
  lanes: Record<Lane, string>;
  /**
   * Fixed weapon pickups (doc 09), at most `PICKUPS.maxPerMap`. Their index is their wire id: bit i of
   * `Snapshot.pickups`. Optional: a map without the field has none.
   */
  weaponPickups?: MapWeaponPickup[];
  /**
   * Health packs (D169), at most `HEALTH_PACKS.maxPerMap`. Index i is bit 8 + i of
   * `Snapshot.pickups`. Optional: a map without the field has none.
   */
  healthPacks?: MapHealthPack[];
}
