// Weapon drops from snapshots: a simple class-colored crate that bobs and spins, so they read at a
// distance. Positions come interpolated from the snapshot buffer. A dropped Super Shotgun is drawn as
// the gun itself (a little higher, so it is not hidden inside the primary dropped next to it).
import * as THREE from 'three';
import type { ClassId } from '@game/shared';
import { buildShotgunWorldModel } from '../render/shotgunModel';
import type { InterpDrop } from './snapshotBuffer';

const CLASS_COLORS: Record<ClassId, string> = { sniper: '#5aa9e6', ar: '#e6b84c', smg: '#7ee07a' };

export class DropsView {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<number, THREE.Mesh>();
  private readonly shotgun = buildShotgunWorldModel();
  /** Recentres the gun (grip at its origin, muzzle -z) so it spins about its middle. */
  private readonly shotgunGeo = this.shotgun.geometry.clone().translate(0, -0.03, 0.15);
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
        m = new THREE.Mesh(this.geo, this.shotgun.material);
        m.castShadow = true;
        this.meshes.set(d.id, m);
        this.group.add(m);
      }
      const special = d.cls === 'shotgun';
      m.geometry = special ? this.shotgunGeo : this.geo;
      m.material = d.cls === 'shotgun' ? this.shotgun.material : this.mat(d.cls);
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
    this.shotgunGeo.dispose();
    this.shotgun.geometry.dispose();
    (this.shotgun.material as THREE.Material).dispose();
    for (const m of this.mats.values()) m.dispose();
  }
}
