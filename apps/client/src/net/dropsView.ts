// Weapon drops from snapshots: a simple class-colored crate that bobs and spins, so they read at a
// distance. Positions come interpolated from the snapshot buffer.
import * as THREE from 'three';
import type { ClassId } from '@game/shared';
import type { InterpDrop } from './snapshotBuffer';

const CLASS_COLORS: Record<ClassId, string> = { sniper: '#5aa9e6', ar: '#e6b84c', smg: '#7ee07a' };

export class DropsView {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<number, THREE.Mesh>();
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
        m = new THREE.Mesh(this.geo, this.mat(d.cls));
        m.castShadow = true;
        this.meshes.set(d.id, m);
        this.group.add(m);
      }
      m.material = this.mat(d.cls);
      m.position.set(d.pos.x, d.pos.y + 0.35 + Math.sin(timeSec * 2 + d.id) * 0.06, d.pos.z);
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
    for (const m of this.mats.values()) m.dispose();
  }
}
