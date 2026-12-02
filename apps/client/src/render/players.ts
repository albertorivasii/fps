// Placeholder third-person players: a capsule body, a head sphere, a colored armband, and a visor
// showing facing. Track N feeds interpolated snapshot data in via `PlayerAvatars.sync`.
import * as THREE from 'three';
import { BODY, HITBOX } from '@game/shared';

export interface AvatarState {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  alive: boolean;
}

/** Distinct armband colors; players are told apart by these (doc 12). */
export const PLAYER_COLORS = ['#e6492d', '#2d8ae6', '#3fbf5a', '#e6c22d', '#a64ce6', '#e67e2d'];

export const playerColor = (id: number): string => PLAYER_COLORS[id % PLAYER_COLORS.length]!;

class Avatar {
  readonly root = new THREE.Group();
  private readonly body: THREE.Mesh;
  private readonly head: THREE.Mesh;
  private readonly band: THREE.Mesh;
  private readonly visor: THREE.Mesh;

  constructor(id: number, shared: { bodyGeo: THREE.BufferGeometry; bodyMat: THREE.Material }) {
    const r = BODY.capsuleRadius;
    this.body = new THREE.Mesh(shared.bodyGeo, shared.bodyMat);
    this.head = new THREE.Mesh(
      new THREE.SphereGeometry(HITBOX.stand.headRadius, 16, 12),
      new THREE.MeshStandardMaterial({ color: '#c9a98a', roughness: 0.7 }),
    );
    this.band = new THREE.Mesh(
      new THREE.CylinderGeometry(r + 0.01, r + 0.01, 0.08, 20, 1, true),
      new THREE.MeshStandardMaterial({ color: playerColor(id), roughness: 0.6 }),
    );
    this.visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.06, 0.06),
      new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.2, metalness: 0.5 }),
    );
    this.visor.position.set(0, 0.02, -HITBOX.stand.headRadius);
    this.head.add(this.visor);
    for (const m of [this.body, this.head, this.band]) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    this.root.add(this.body, this.head, this.band);
    this.root.name = `player:${id}`;
  }

  apply(s: AvatarState): void {
    this.root.visible = s.alive;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.y = s.yaw;
    const hb = s.crouching ? HITBOX.crouch : HITBOX.stand;
    // Unit-height capsule scaled to the body height below the head (caps squash a little: placeholder).
    const bodyH = hb.bodyTop;
    this.body.scale.set(1, bodyH, 1);
    this.body.position.y = bodyH / 2;
    this.band.position.y = bodyH * 0.72;
    this.head.position.y = hb.headCenterY;
    this.head.rotation.x = s.pitch;
  }

  dispose(): void {
    for (const m of [this.head, this.band, this.visor]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}

export class PlayerAvatars {
  readonly group = new THREE.Group();
  private readonly avatars = new Map<number, Avatar>();
  private readonly bodyGeo: THREE.BufferGeometry;
  private readonly bodyMat = new THREE.MeshStandardMaterial({ color: '#6b6f58', roughness: 0.85 });

  constructor() {
    // Capsule with total height 1 so apply() can scale it in y.
    const r = BODY.capsuleRadius;
    this.bodyGeo = new THREE.CapsuleGeometry(r, BODY.standHeight - 2 * r, 6, 16);
    this.bodyGeo.scale(1, 1 / BODY.standHeight, 1);
    this.group.name = 'players';
  }

  /** Shows exactly the given players (others are removed). Skip your own id when in first person. */
  sync(states: Iterable<AvatarState>): void {
    const seen = new Set<number>();
    for (const s of states) {
      seen.add(s.id);
      let a = this.avatars.get(s.id);
      if (!a) {
        a = new Avatar(s.id, { bodyGeo: this.bodyGeo, bodyMat: this.bodyMat });
        this.avatars.set(s.id, a);
        this.group.add(a.root);
      }
      a.apply(s);
    }
    for (const [id, a] of this.avatars) {
      if (!seen.has(id)) {
        a.dispose();
        a.root.removeFromParent();
        this.avatars.delete(id);
      }
    }
  }

  get count(): number {
    return this.avatars.size;
  }

  dispose(): void {
    this.sync([]);
    this.bodyGeo.dispose();
    this.bodyMat.dispose();
  }
}
