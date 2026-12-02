// Placeholder PBR materials, keyed by the `material` names used in map JSON.
// The art pass (track I) replaces these with textured MeshStandardMaterials. Brush UVs are already
// world-space box UVs (1 UV unit = 1 m), so tiling textures drop in without touching the map builder.
import * as THREE from 'three';

export interface MaterialSpec {
  color: string;
  roughness: number;
  metalness: number;
}

/** Known names. Unknown names get a stable color from their hash (see `specFor`). */
export const MATERIAL_SPECS: Record<string, MaterialSpec> = {
  // generic
  concrete: { color: '#9a9690', roughness: 0.9, metalness: 0 },
  concrete_wall: { color: '#b4afa6', roughness: 0.92, metalness: 0 },
  crate_wood: { color: '#8a6a43', roughness: 0.8, metalness: 0 },
  wood: { color: '#7d5e3c', roughness: 0.8, metalness: 0 },
  metal: { color: '#7c8085', roughness: 0.45, metalness: 0.8 },
  // desert outpost (doc maps/desert-outpost: sand, adobe, rusted metal, canvas, teal doors)
  sand: { color: '#d7bd8c', roughness: 0.97, metalness: 0 },
  sand_dark: { color: '#bb9d6c', roughness: 0.97, metalness: 0 },
  rock: { color: '#9c8466', roughness: 0.9, metalness: 0 },
  adobe: { color: '#c9a77a', roughness: 0.95, metalness: 0 },
  adobe_wall: { color: '#c9a77a', roughness: 0.95, metalness: 0 },
  mudbrick: { color: '#b08a60', roughness: 0.95, metalness: 0 },
  metal_rusted: { color: '#8a5a3b', roughness: 0.7, metalness: 0.5 },
  corrugated_metal: { color: '#8f7a68', roughness: 0.6, metalness: 0.6 },
  canvas: { color: '#c7b08a', roughness: 0.9, metalness: 0 },
  teal_paint: { color: '#2f8c8a', roughness: 0.6, metalness: 0 },
  // ladders (built by the map builder, not from JSON)
  ladder: { color: '#5a5f63', roughness: 0.5, metalness: 0.7 },
};

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Looks up a spec by exact name, then by prefix before the first '_', then hashes a muted color. */
export function specFor(name: string): MaterialSpec {
  const exact = MATERIAL_SPECS[name];
  if (exact) return exact;
  const prefix = MATERIAL_SPECS[name.split('_')[0] ?? ''];
  if (prefix) return prefix;
  const hue = (hashString(name) % 360) / 360;
  const color = new THREE.Color().setHSL(hue, 0.25, 0.55);
  return { color: `#${color.getHexString()}`, roughness: 0.85, metalness: 0 };
}

export class MaterialLibrary {
  private cache = new Map<string, THREE.MeshStandardMaterial>();

  get(name: string): THREE.MeshStandardMaterial {
    let m = this.cache.get(name);
    if (!m) {
      const spec = specFor(name);
      m = new THREE.MeshStandardMaterial({
        name,
        color: new THREE.Color(spec.color),
        roughness: spec.roughness,
        metalness: spec.metalness,
      });
      this.cache.set(name, m);
    }
    return m;
  }

  dispose(): void {
    for (const m of this.cache.values()) m.dispose();
    this.cache.clear();
  }
}
