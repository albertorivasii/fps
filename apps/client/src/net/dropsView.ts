// Weapon drops from snapshots: a simple class-colored crate that bobs and spins, so they read at a
// distance. Positions come interpolated from the snapshot buffer. A dropped special gun (Rocket
// Launcher, or the Flamethrower since s15) is drawn as the gun itself (a little higher, so it is not
// hidden inside the primary dropped next to it). The Super Shotgun is a class since s13, so it drops
// as a class crate.
import * as THREE from 'three';
import type { ClassId, SpecialWeaponId } from '@game/shared';
import { isSpecialWeaponId } from '@game/shared';
import { buildRocketWorldModel } from '../render/rocketModel';
import { buildFlamethrowerWorldModel } from '../render/flamethrowerModel';
import type { InterpDrop } from './snapshotBuffer';

const CLASS_COLORS: Record<ClassId, string> = {
  sniper: '#5aa9e6',
  ar: '#e6b84c',
  smg: '#7ee07a',
  shotgun: '#e0745a',
};

export class DropsView {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<number, THREE.Mesh>();
  private readonly rocket = buildRocketWorldModel();
  private readonly flamethrower = buildFlamethrowerWorldModel();
  /** Each special gun recentred (grip at its origin, muzzle -z) so it spins about its middle. */
  private readonly special: Record<
    SpecialWeaponId,
    { geo: THREE.BufferGeometry; mat: THREE.Material }
  > = {
    rocket: {
      geo: this.rocket.geometry.clone().translate(0, -0.055, 0.16),
      mat: this.rocket.material as THREE.Material,
    },
    flamethrower: {
      geo: this.flamethrower.geometry.clone().translate(0, 0, 0.17),
      mat: this.flamethrower.material as THREE.Material,
    },
  };
  private readonly geo = new THREE.BoxGeometry(0.7, 0.18, 0.22);
  private readonly mats = new Map<ClassId, THREE.MeshStandardMaterial>();

  constructor() {
    this.group.name = 'drops';
  }

  private mat(cls: ClassId): THREE.MeshStandardMaterial {
    let m = this.mats.get(cls);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color: CLASS_COLORS[cls],
        emissive: CLASS_COLORS[cls],
        emissiveIntensity: 0.35,
        roughness: 0.5,
      });
      this.mats.set(cls, m);
    }
    return m;
  }

  sync(drops: readonly InterpDrop[], timeSec: number): void {
    const seen = new Set<number>();
    for (const d of drops) {
      seen.add(d.id);
      let m = this.meshes.get(d.id);
      if (!m) {
        m = new THREE.Mesh(this.geo, this.special.rocket.mat);
        m.castShadow = true;
        this.meshes.set(d.id, m);
        this.group.add(m);
      }
      const special = isSpecialWeaponId(d.cls) ? this.special[d.cls] : null;
      m.geometry = special ? special.geo : this.geo;
      m.material = special ? special.mat : this.mat(d.cls as ClassId);
      m.position.set(
        d.pos.x,
        d.pos.y + (special ? 0.6 : 0.35) + Math.sin(timeSec * 2 + d.id) * 0.06,
        d.pos.z,
      );
      m.rotation.y = timeSec * 1.2 + d.id;
    }
    for (const [id, m] of this.meshes) {
      if (seen.has(id)) continue;
      this.group.remove(m);
      this.meshes.delete(id);
    }
  }

  dispose(): void {
    this.geo.dispose();
    for (const s of Object.values(this.special)) {
      s.geo.dispose();
      s.mat.dispose();
    }
    this.rocket.geometry.dispose();
    this.flamethrower.geometry.dispose();
    for (const m of this.mats.values()) m.dispose();
  }
}
