// Map weapon pickups and health packs (doc 09): a low pad on the ground at each `map.weaponPickups` /
// `map.healthPacks` point, which stays while the item is gone, and the item itself (the gun, or a
// white med kit with a red cross) floating and turning above it while it is there.
// Cheap on every preset: one shared pad geometry, one single-mesh gun, no shadows, no lights.
// Which pickups are present comes from the server (`Snapshot.pickups`) or, offline, from the sandbox.
import * as THREE from 'three';
import { HEALTH_PACK_BIT0 } from '@game/shared';
import type { MapData, SpecialWeaponId } from '@game/shared';
import { buildRocketWorldModel } from './rocketModel';
import { buildFlamethrowerWorldModel } from './flamethrowerModel';

/** Pad radius in meters: about the walk-over radius, so the pad shows where to step. */
export const PAD_RADIUS_M = 0.6;
const PAD_HEIGHT_M = 0.04;
/** Height of the floating gun's middle above the pad, and how far it bobs. */
const FLOAT_Y_M = 0.95;
const BOB_M = 0.07;
/**
 * The floating gun (the Rocket Launcher since s13, or the Flamethrower since s15) is drawn larger than
 * life (arena-shooter style), so it reads from across a map.
 */
const ITEM_SCALE = 1.4;
/** Recentres each gun (grip at its origin, muzzle -z) on its middle, in gun-space meters. */
const GUN_CENTRE: Record<SpecialWeaponId, readonly [number, number, number]> = {
  rocket: [0, -0.055, 0.16],
  flamethrower: [0, 0, 0.17],
};
const SPIN_RAD_PER_SEC = 1.6;
const GLOW = '#ff8a2a';
/** Health packs: red ring, white med kit (D169). */
const HEALTH_GLOW = '#ff3b3b';
const KIT_W = 0.5;
const KIT_H = 0.32;
const KIT_D = 0.38;
const KIT_FLOAT_Y_M = 0.75;

/** White with a red cross: one small canvas texture for every face of the kit. */
function crossTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#f4f4f2';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#d62424';
  g.fillRect(25, 10, 14, 44);
  g.fillRect(10, 25, 44, 14);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Spot {
  pad: THREE.Mesh;
  ring: THREE.Mesh;
  item: THREE.Object3D;
  present: boolean;
  /** Bit in `Snapshot.pickups`: i for weapon pickup i, 8 + i for health pack i. */
  bit: number;
  /** Rest height of the item above the pad. */
  floatY: number;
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
  private readonly guns: Record<SpecialWeaponId, THREE.Mesh> = {
    rocket: buildRocketWorldModel(),
    flamethrower: buildFlamethrowerWorldModel(),
  };
  private readonly healthOn = new THREE.MeshBasicMaterial({ color: HEALTH_GLOW });
  private readonly healthOff = new THREE.MeshBasicMaterial({ color: '#5a1e1e' });
  private readonly kitGeo = new THREE.BoxGeometry(KIT_W, KIT_H, KIT_D);
  private readonly kitTex = crossTexture();
  private readonly kitMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: this.kitTex,
    roughness: 0.55,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: 0.08,
  });

  constructor() {
    this.group.name = 'weapon-pickups';
    // A little self-light, so it reads in dark corners of the map. Neutral: a coloured glow made the
    // dark gun read as a stick.
    for (const gun of Object.values(this.guns)) {
      const m = gun.material as THREE.MeshStandardMaterial;
      m.emissive = new THREE.Color('#ffffff');
      m.emissiveIntensity = 0.03;
    }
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
      const g = this.guns[p.weapon].clone();
      const [cx, cy, cz] = GUN_CENTRE[p.weapon];
      g.position.set(cx * ITEM_SCALE, cy * ITEM_SCALE, cz * ITEM_SCALE);
      g.scale.setScalar(ITEM_SCALE);
      const tilt = new THREE.Group();
      tilt.rotation.x = 0.35;
      tilt.add(g);
      item.add(tilt);
      item.position.set(p.pos[0], p.pos[1] + FLOAT_Y_M, p.pos[2]);
      item.visible = false;
      this.group.add(pad, ring, item);
      this.spots.push({
        pad,
        ring,
        item,
        present: false,
        bit: this.spots.length,
        floatY: FLOAT_Y_M,
      });
    }
    (map.healthPacks ?? []).forEach((p, i) => {
      const pad = new THREE.Mesh(this.padGeo, this.padMat);
      pad.position.set(p.pos[0], p.pos[1] + PAD_HEIGHT_M / 2, p.pos[2]);
      pad.receiveShadow = true;
      const ring = new THREE.Mesh(this.ringGeo, this.healthOff);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(p.pos[0], p.pos[1] + PAD_HEIGHT_M + 0.012, p.pos[2]);
      const item = new THREE.Mesh(this.kitGeo, this.kitMat);
      item.position.set(p.pos[0], p.pos[1] + KIT_FLOAT_Y_M, p.pos[2]);
      item.visible = false;
      this.group.add(pad, ring, item);
      this.spots.push({
        pad,
        ring,
        item,
        present: false,
        bit: HEALTH_PACK_BIT0 + i,
        floatY: KIT_FLOAT_Y_M,
      });
    });
  }

  get count(): number {
    return this.spots.length;
  }

  /**
   * `bits`: `Snapshot.pickups` (bit i = weapon pickup i, bit 8 + i = health pack i, v10). `timeSec`
   * drives the spin and bob.
   */
  sync(bits: number, timeSec: number): void {
    this.spots.forEach((s, i) => {
      const present = (bits & (1 << s.bit)) !== 0;
      if (present !== s.present) {
        s.present = present;
        s.item.visible = present;
        const health = s.bit >= HEALTH_PACK_BIT0;
        s.ring.material = present
          ? health
            ? this.healthOn
            : this.ringOn
          : health
            ? this.healthOff
            : this.ringOff;
      }
      if (!present) return;
      s.item.rotation.y = timeSec * SPIN_RAD_PER_SEC + i;
      s.item.position.y = s.pad.position.y + s.floatY + Math.sin(timeSec * 2.2 + i) * BOB_M;
    });
  }

  /** For tests and debug overlays: whether the item with this `Snapshot.pickups` bit is shown. */
  isShown(bit: number): boolean {
    return this.spots.find((s) => s.bit === bit)?.present ?? false;
  }

  dispose(): void {
    this.group.clear();
    this.spots = [];
    this.padGeo.dispose();
    this.ringGeo.dispose();
    this.padMat.dispose();
    this.ringOn.dispose();
    this.ringOff.dispose();
    this.healthOn.dispose();
    this.healthOff.dispose();
    this.kitGeo.dispose();
    this.kitMat.dispose();
    this.kitTex?.dispose();
    for (const gun of Object.values(this.guns)) {
      gun.geometry.dispose();
      (gun.material as THREE.Material).dispose();
    }
  }
}
