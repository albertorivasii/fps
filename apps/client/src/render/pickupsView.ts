// Map weapon pickups (doc 09): a low pad on the ground at each `map.weaponPickups` point, which stays
// while the item is gone, and the gun itself floating and turning above it while it is there.
// Cheap on every preset: one shared pad geometry, one single-mesh gun, no shadows, no lights.
// Which pickups are present comes from the server (`Snapshot.pickups`) or, offline, from the sandbox.
import * as THREE from 'three';
import type { MapData } from '@game/shared';
import { buildShotgunWorldModel } from './shotgunModel';

/** Pad radius in meters: about the walk-over radius, so the pad shows where to step. */
export const PAD_RADIUS_M = 0.6;
const PAD_HEIGHT_M = 0.04;
/** Height of the floating gun's middle above the pad, and how far it bobs. */
const FLOAT_Y_M = 0.95;
const BOB_M = 0.07;
/** The floating gun is drawn larger than life (arena-shooter style), so it reads from across a map. */
const ITEM_SCALE = 1.7;
const SPIN_RAD_PER_SEC = 1.6;
const GLOW = '#ff8a2a';

interface Spot {
  pad: THREE.Mesh;
  ring: THREE.Mesh;
  item: THREE.Object3D;
  present: boolean;
}

export class PickupsView {
  readonly group = new THREE.Group();
  private spots: Spot[] = [];
  private readonly padGeo = new THREE.CylinderGeometry(
    PAD_RADIUS_M,
    PAD_RADIUS_M * 1.08,
    PAD_HEIGHT_M,
    20,
    1,
  );
  private readonly ringGeo = new THREE.TorusGeometry(PAD_RADIUS_M * 0.8, 0.025, 6, 24);
  private readonly padMat = new THREE.MeshStandardMaterial({
    color: '#2b2d31',
    roughness: 0.6,
    metalness: 0.5,
  });
  /** Bright while the item is on the pad. */
  private readonly ringOn = new THREE.MeshBasicMaterial({ color: GLOW });
  /** Dim while it is gone: the pad still marks the spot. */
  private readonly ringOff = new THREE.MeshBasicMaterial({ color: '#5a3a1e' });
  private readonly gun = buildShotgunWorldModel();

  constructor() {
    this.group.name = 'weapon-pickups';
    // A little self-light, so it reads in dark corners of the map. Neutral: a coloured glow turned the
    // dark barrels the same orange-brown as the wood, and the gun read as a stick.
    const m = this.gun.material as THREE.MeshStandardMaterial;
    m.emissive = new THREE.Color('#ffffff');
    m.emissiveIntensity = 0.03;
  }

  /** Builds the pads for a map. Every item starts hidden until `sync` says it is there. */
  setMap(map: MapData): void {
    this.group.clear();
    this.spots = [];
    for (const p of map.weaponPickups ?? []) {
      const pad = new THREE.Mesh(this.padGeo, this.padMat);
      pad.position.set(p.pos[0], p.pos[1] + PAD_HEIGHT_M / 2, p.pos[2]);
      pad.receiveShadow = true;
      const ring = new THREE.Mesh(this.ringGeo, this.ringOff);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(p.pos[0], p.pos[1] + PAD_HEIGHT_M + 0.012, p.pos[2]);
      // The gun is modelled muzzle toward -z with the grip at the origin: recentre it on its middle
      // and tip the muzzle up a little so it reads as a gun from every side.
      const item = new THREE.Group();
      const g = this.gun.clone();
      g.position.set(0, -0.03 * ITEM_SCALE, 0.15 * ITEM_SCALE);
      g.scale.setScalar(ITEM_SCALE);
      const tilt = new THREE.Group();
      tilt.rotation.x = 0.35;
      tilt.add(g);
      item.add(tilt);
      item.position.set(p.pos[0], p.pos[1] + FLOAT_Y_M, p.pos[2]);
      item.visible = false;
      this.group.add(pad, ring, item);
      this.spots.push({ pad, ring, item, present: false });
    }
  }

  get count(): number {
    return this.spots.length;
  }

  /** `bits`: bit i set = pickup i is on its pad. `timeSec` drives the spin and bob. */
  sync(bits: number, timeSec: number): void {
    this.spots.forEach((s, i) => {
      const present = (bits & (1 << i)) !== 0;
      if (present !== s.present) {
        s.present = present;
        s.item.visible = present;
        s.ring.material = present ? this.ringOn : this.ringOff;
      }
      if (!present) return;
      s.item.rotation.y = timeSec * SPIN_RAD_PER_SEC + i;
      s.item.position.y = s.pad.position.y + FLOAT_Y_M + Math.sin(timeSec * 2.2 + i) * BOB_M;
    });
  }

  /** For tests and debug overlays. */
  isShown(index: number): boolean {
    return this.spots[index]?.present ?? false;
  }

  dispose(): void {
    this.group.clear();
    this.spots = [];
    this.padGeo.dispose();
    this.ringGeo.dispose();
    this.padMat.dispose();
    this.ringOn.dispose();
    this.ringOff.dispose();
    this.gun.geometry.dispose();
    (this.gun.material as THREE.Material).dispose();
  }
}
