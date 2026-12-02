// M0 greybox: turns map JSON into plain boxes so we can see that a map loads.
// TODO(track B): replace with the real map builder (merged meshes per material, PBR, HDRI, shadows).
import * as THREE from 'three';
import type { Facing, MapData } from '@game/shared';

function colorFor(material: string): THREE.Color {
  let h = 0;
  for (let i = 0; i < material.length; i++) h = (h * 31 + material.charCodeAt(i)) >>> 0;
  return new THREE.Color().setHSL((h % 360) / 360, 0.25, 0.55);
}

const FACING_DIR: Record<Facing, THREE.Vector3> = {
  '+x': new THREE.Vector3(1, 0, 0),
  '-x': new THREE.Vector3(-1, 0, 0),
  '+z': new THREE.Vector3(0, 0, 1),
  '-z': new THREE.Vector3(0, 0, -1),
};

export function buildGreybox(map: MapData): THREE.Group {
  const group = new THREE.Group();
  group.name = `map:${map.id}`;
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  const mat = (name: string) => {
    let m = mats.get(name);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: colorFor(name), roughness: 0.9 });
      mats.set(name, m);
    }
    return m;
  };

  for (const b of map.brushes) {
    const size = new THREE.Vector3(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), mat(b.material));
    mesh.position.set(
      (b.min[0] + b.max[0]) / 2,
      (b.min[1] + b.max[1]) / 2,
      (b.min[2] + b.max[2]) / 2,
    );
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }

  const thickness = 0.2;
  for (const r of map.ramps) {
    const from = new THREE.Vector3(...r.from);
    const to = new THREE.Vector3(...r.to);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(r.width, thickness, from.distanceTo(to)),
      mat(r.material),
    );
    mesh.position.copy(from).lerp(to, 0.5);
    mesh.lookAt(to);
    mesh.translateY(-thickness / 2); // keep the top face on the walking surface
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }

  const ladderMat = new THREE.MeshStandardMaterial({ color: 0xd08a2c, roughness: 0.6 });
  for (const l of map.ladders) {
    const dir = FACING_DIR[l.facing];
    const alongX = dir.x === 0;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(alongX ? 0.8 : 0.08, l.height, alongX ? 0.08 : 0.8),
      ladderMat,
    );
    // The ladder sits just in front of the wall face, on the climber's side.
    mesh.position.set(l.base[0], l.base[1] + l.height / 2, l.base[2]).addScaledVector(dir, -0.05);
    group.add(mesh);
  }

  const spawnMat = new THREE.MeshBasicMaterial({ color: 0x33ff88 });
  for (const s of map.spawns) {
    const marker = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.6, 8), spawnMat);
    marker.position.set(s.pos[0], s.pos[1] + 0.3, s.pos[2]);
    group.add(marker);
  }

  return group;
}
