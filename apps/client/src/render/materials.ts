// PBR materials, keyed by the `material` names used in map JSON. Every material starts as a flat color
// (instant, and the fallback when art is missing); `MaterialLibrary.loadTextures` then upgrades the same
// material objects in place with the KTX2 sets from the asset manifest (track I). Brush UVs are
// world-space box UVs (1 UV unit = 1 m), so the map builder doesn't change.
import * as THREE from 'three';
import { loadKtx2, loadManifest, resFor } from './assets';
import type { ArtManifest, AssetFile, TextureRes } from './assets';
import { applySurface, surfaceFor } from './surface';

export interface MaterialSpec {
  color: string;
  roughness: number;
  metalness: number;
  /** Strength of sky reflections (default 1). */
  envMapIntensity?: number;
}

/** Known names. Unknown names get a stable color from their hash (see `specFor`). */
export const MATERIAL_SPECS: Record<string, MaterialSpec> = {
  // generic
  concrete: { color: '#9a9690', roughness: 0.9, metalness: 0 },
  concrete_wall: { color: '#b4afa6', roughness: 0.92, metalness: 0 },
  crate_wood: { color: '#8a6a43', roughness: 0.8, metalness: 0 },
  wood: { color: '#7d5e3c', roughness: 0.8, metalness: 0 },
  wood_crate: { color: '#8a6a43', roughness: 0.8, metalness: 0 },
  metal: { color: '#66707a', roughness: 0.5, metalness: 0.8 },
  rusted_metal: { color: '#8a5a3b', roughness: 0.7, metalness: 0.5 },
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
  // downtown crossroads (doc maps/downtown-crossroads: wet asphalt, brick and glass, a grey-blue palette
  // with taxi-yellow and barrier-orange landmarks)
  asphalt: { color: '#56585b', roughness: 0.92, metalness: 0 },
  asphalt_wet: { color: '#2e3033', roughness: 0.28, metalness: 0 },
  sidewalk: { color: '#9a968d', roughness: 0.88, metalness: 0 },
  brick: { color: '#8b4a39', roughness: 0.9, metalness: 0 },
  plaster: { color: '#c4c6c1', roughness: 0.9, metalness: 0 },
  // Opaque and mirror-like: reads as glass under any sky, with no blending or draw-order work.
  storefront_glass: { color: '#6d868f', roughness: 0.05, metalness: 0.92, envMapIntensity: 1.15 },
  taxi_yellow: { color: '#e3b008', roughness: 0.38, metalness: 0 },
  barrier_orange: { color: '#e0601c', roughness: 0.6, metalness: 0 },
  // drydock (doc maps/drydock: wet concrete, rust, painted containers, a ship hull)
  concrete_wet: { color: '#5f5d59', roughness: 0.32, metalness: 0 },
  container: { color: '#9aa0a4', roughness: 0.55, metalness: 0.15 },
  container_red: { color: '#a8342a', roughness: 0.55, metalness: 0.15 },
  container_blue: { color: '#2c62a6', roughness: 0.55, metalness: 0.15 },
  container_green: { color: '#34804e', roughness: 0.55, metalness: 0.15 },
  container_yellow: { color: '#d6a81e', roughness: 0.55, metalness: 0.15 },
  ship_hull: { color: '#2b3540', roughness: 0.6, metalness: 0.5 },
  steel_grating: { color: '#4a4e53', roughness: 0.55, metalness: 0.8 },
  // ladders (built by the map builder, not from JSON)
  ladder: { color: '#5a5f63', roughness: 0.5, metalness: 0.7 },
};

export interface TexturedSpec {
  /** Texture set in the asset manifest (scripts/assets/sources.json `materials`). */
  set: string;
  /** Meters covered by one repeat of the texture. */
  tileM: number;
  /** Multiplies the albedo (white = as authored). */
  tint?: string;
  /** Scales the tint, for sets whose albedo is darker than the paint they stand in for (default 1). */
  gain?: number;
  /** Multiplies the set's roughness map (default 1). Wet variants go well below 1. */
  roughness?: number;
  /** Multiplies the set's metalness map (default 1). Painted metal sits near 0. */
  metalness?: number;
  /** Normal-map strength (default 1). */
  normalScale?: number;
}

/**
 * Map materials that are meant to stay untextured. Everything else a map uses must have a texture set
 * (art.test.ts checks this), so a new name can't ship as a hashed placeholder color by accident.
 */
export const FLAT_BY_DESIGN: ReadonlySet<string> = new Set(['storefront_glass', 'ladder']);

/** Container paint: tints of the one neutral-grey corrugated set (sources.json `neutral`). */
const CONTAINER = { set: 'container', tileM: 3, metalness: 0.15, gain: 1.15 } as const;

/** Map material name -> texture set. Names without an entry (or prefix entry) stay flat-colored. */
export const TEXTURED: Record<string, TexturedSpec> = {
  sand: { set: 'sand', tileM: 3 },
  sand_dark: { set: 'sand', tileM: 3, tint: '#d9c9b0' },
  rock: { set: 'rock', tileM: 2.5 },
  adobe_wall: { set: 'adobe_wall', tileM: 2 },
  adobe: { set: 'adobe_wall', tileM: 2 },
  mudbrick: { set: 'adobe_wall', tileM: 2, tint: '#e0cbb0' },
  concrete: { set: 'concrete', tileM: 2 },
  concrete_wall: { set: 'concrete', tileM: 2 },
  rusted_metal: { set: 'rusted_metal', tileM: 1.5 },
  metal_rusted: { set: 'rusted_metal', tileM: 1.5 },
  corrugated_metal: { set: 'rusted_metal', tileM: 1.5 },
  wood_crate: { set: 'wood_crate', tileM: 1.2 },
  crate_wood: { set: 'wood_crate', tileM: 1.2 },
  wood: { set: 'wood', tileM: 1.5 },
  canvas: { set: 'canvas', tileM: 1 },
  // downtown crossroads
  // The set's roughness map is glossier than dry road should be, hence the boost.
  asphalt: { set: 'asphalt', tileM: 3, tint: '#d0d1d3', roughness: 1.5 },
  // Wet = the same set, darker and glossy, with the grain partly filled in.
  asphalt_wet: { set: 'asphalt', tileM: 3, tint: '#989ba0', roughness: 0.5, normalScale: 0.6 },
  sidewalk: { set: 'sidewalk', tileM: 2.5, tint: '#e6e8ea' },
  brick: { set: 'brick', tileM: 1.3 },
  plaster: { set: 'plaster', tileM: 3, roughness: 1.4 },
  metal: { set: 'metal', tileM: 2.5 },
  // Paint: the plaster set's soft mottling under a strong tint, flattened and glossier.
  taxi_yellow: {
    set: 'plaster',
    tileM: 2,
    tint: '#ffc400',
    gain: 1.45,
    roughness: 0.45,
    normalScale: 0.25,
  },
  barrier_orange: {
    set: 'plaster',
    tileM: 2,
    tint: '#ff6a14',
    gain: 1.45,
    roughness: 1,
    normalScale: 0.4,
  },
  // drydock
  concrete_wet: { set: 'concrete', tileM: 2, tint: '#9a9da1', roughness: 0.4, normalScale: 0.7 },
  container: { ...CONTAINER },
  container_red: { ...CONTAINER, tint: '#a8402f' },
  container_blue: { ...CONTAINER, tint: '#36639a' },
  container_green: { ...CONTAINER, tint: '#3f7a52' },
  container_yellow: { ...CONTAINER, tint: '#cfa233' },
  ship_hull: { set: 'metal', tileM: 5, tint: '#6f7f92' },
  steel_grating: { set: 'steel_grating', tileM: 1 },
};

export function texturedFor(name: string): TexturedSpec | undefined {
  return TEXTURED[name] ?? TEXTURED[name.split('_')[0] ?? ''];
}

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

interface TextureSet {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  orm: THREE.Texture;
}

/** Where the library gets its art. Tests replace these with fakes. */
export interface MaterialLibraryDeps {
  loadManifest: () => Promise<ArtManifest | null>;
  loadTexture: (renderer: THREE.WebGLRenderer, f: AssetFile) => Promise<THREE.Texture>;
}

const disposeSet = (s: TextureSet | null): void => {
  if (s) for (const t of [s.albedo, s.normal, s.orm]) t.dispose();
};

export class MaterialLibrary {
  private readonly deps: MaterialLibraryDeps;
  private cache = new Map<string, THREE.MeshStandardMaterial>();
  /** Loaded (or loading) texture sets, keyed `<res>/<set>`. */
  private sets = new Map<string, Promise<TextureSet | null>>();
  /** The `sets` key each textured material's maps came from. */
  private applied = new Map<THREE.MeshStandardMaterial, string>();
  private art: { renderer: THREE.WebGLRenderer; manifest: ArtManifest } | null = null;
  /** Latest size asked for, kept so a request made before the manifest arrives isn't lost. */
  private wantSize: number | null = null;
  /** Resolution of the latest request: what materials show, or are about to. */
  private res: TextureRes | null = null;
  private pending: Promise<void> = Promise.resolve();
  /** Bumped by every new request, so a slower, older one can tell it lost. */
  private gen = 0;
  private disposed = false;

  constructor(deps: Partial<MaterialLibraryDeps> = {}) {
    this.deps = { loadManifest, loadTexture: loadKtx2, ...deps };
  }

  get(name: string): THREE.MeshStandardMaterial {
    let m = this.cache.get(name);
    if (!m) {
      const spec = specFor(name);
      m = new THREE.MeshStandardMaterial({
        name,
        color: new THREE.Color(spec.color),
        roughness: spec.roughness,
        metalness: spec.metalness,
        envMapIntensity: spec.envMapIntensity ?? 1,
      });
      applySurface(m, surfaceFor(name, FLAT_BY_DESIGN.has(name)));
      this.cache.set(name, m);
      if (this.art && this.res) void this.textureLate(name, m, this.res);
    }
    return m;
  }

  /**
   * Loads textures for every material (now and later) at the preset's size. Resolves when the current
   * ones are done; materials keep their flat color if the art is missing or fails to load.
   */
  async loadTextures(renderer: THREE.WebGLRenderer, textureSize: number): Promise<void> {
    this.wantSize = textureSize;
    const manifest = await this.deps.loadManifest();
    if (!manifest || this.disposed) return;
    this.art = { renderer, manifest };
    // `wantSize`, not `textureSize`: the preset may have changed while the manifest was loading.
    await this.setTextureSize(this.wantSize);
  }

  /**
   * Switches every material to the texture sets for this preset size (call it when the graphics preset
   * changes). Materials keep the textures they have until the whole new size is loaded, then all swap at
   * once and the old size is freed, so nothing flashes untextured and GPU memory doesn't stay doubled.
   * If requests overlap, the latest one wins and the others' textures are dropped. Resolves when this
   * request has been applied or superseded.
   */
  setTextureSize(textureSize: number): Promise<void> {
    this.wantSize = textureSize;
    if (!this.art || this.disposed) return Promise.resolve(); // `loadTextures` picks `wantSize` up
    const res = resFor(textureSize);
    if (res === this.res) return this.pending; // already showing or loading this size
    this.res = res;
    this.pending = this.swap(res, ++this.gen);
    return this.pending;
  }

  private async swap(res: TextureRes, gen: number): Promise<void> {
    const mats = [...this.cache];
    const loaded = await Promise.all(
      mats.map(([name]) => {
        const spec = texturedFor(name);
        return spec ? this.loadSet(spec.set, res) : null;
      }),
    );
    // A later request won: it applies its own size and frees what this one loaded.
    if (this.disposed || gen !== this.gen) return;
    mats.forEach(([name, m], i) => this.apply(name, m, loaded[i] ?? null, res));
    this.dropUnused();
  }

  /** Textures for a material created after a size was chosen. */
  private async textureLate(
    name: string,
    m: THREE.MeshStandardMaterial,
    res: TextureRes,
  ): Promise<void> {
    const spec = texturedFor(name);
    if (!spec) return;
    const set = await this.loadSet(spec.set, res);
    // If the size changed meanwhile, that request's swap covers this material (it is in the cache).
    if (this.disposed || res !== this.res) return;
    this.apply(name, m, set, res);
  }

  private loadSet(set: string, res: TextureRes): Promise<TextureSet | null> {
    const key = `${res}/${set}`;
    let p = this.sets.get(key);
    if (!p) {
      const art = this.art!;
      const files = art.manifest.materials[set]?.files[res];
      p = files
        ? Promise.all([
            this.deps.loadTexture(art.renderer, files.albedo),
            this.deps.loadTexture(art.renderer, files.normal),
            this.deps.loadTexture(art.renderer, files.orm),
          ]).then(
            ([albedo, normal, orm]) => {
              albedo.colorSpace = THREE.SRGBColorSpace;
              const aniso = Math.min(8, art.renderer.capabilities.getMaxAnisotropy());
              for (const t of [albedo, normal, orm]) {
                t.wrapS = t.wrapT = THREE.RepeatWrapping;
                t.anisotropy = aniso;
              }
              return { albedo, normal, orm };
            },
            (err: unknown) => {
              console.warn(`textures for ${set} (${res}) failed to load`, err);
              return null;
            },
          )
        : Promise.resolve(null);
      this.sets.set(key, p);
    }
    return p;
  }

  /** Puts a loaded set on a material. With no set (missing or failed) the material keeps what it has. */
  private apply(
    name: string,
    m: THREE.MeshStandardMaterial,
    set: TextureSet | null,
    res: TextureRes,
  ): void {
    const spec = texturedFor(name);
    if (!spec || !set) return;
    const key = `${res}/${spec.set}`;
    if (this.applied.get(m) === key) return;
    const old = [m.map, m.normalMap, m.aoMap];
    // Each material gets its own texture objects (sharing GPU data) so repeats can differ.
    const repeat = 1 / spec.tileM;
    const use = (t: THREE.Texture) => {
      const c = t.clone();
      c.repeat.set(repeat, repeat);
      return c;
    };
    m.map = use(set.albedo);
    m.normalMap = use(set.normal);
    const orm = use(set.orm);
    m.aoMap = orm; // R
    m.roughnessMap = orm; // G
    m.metalnessMap = orm; // B
    m.color.set(spec.tint ?? '#ffffff').multiplyScalar(spec.gain ?? 1);
    // With the ORM map bound these multiply its G and B channels.
    m.roughness = spec.roughness ?? 1;
    m.metalness = spec.metalness ?? 1;
    m.normalScale.setScalar(spec.normalScale ?? 1);
    m.needsUpdate = true;
    this.applied.set(m, key);
    // Only now, with the new maps in place, let go of the previous size's.
    for (const t of old) t?.dispose();
  }

  /** Frees every cached set that isn't the current size and isn't still on a material. */
  private dropUnused(): void {
    const inUse = new Set(this.applied.values());
    for (const [key, p] of this.sets) {
      if (key.startsWith(`${this.res}/`) || inUse.has(key)) continue;
      this.sets.delete(key);
      void p.then(disposeSet); // also catches a set that is still downloading
    }
  }

  dispose(): void {
    this.disposed = true;
    this.gen++;
    for (const m of this.cache.values()) {
      for (const t of [m.map, m.normalMap, m.aoMap]) t?.dispose();
      m.dispose();
    }
    this.cache.clear();
    this.applied.clear();
    for (const p of this.sets.values()) void p.then(disposeSet);
    this.sets.clear();
  }
}
