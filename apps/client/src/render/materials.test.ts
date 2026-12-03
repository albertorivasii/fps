// MaterialLibrary texture loading and preset-size swaps, against a fake loader (no WebGL, no network).
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { ArtManifest, AssetFile } from './assets';
import { MaterialLibrary } from './materials';

const renderer = {
  capabilities: { getMaxAnisotropy: () => 4 },
} as unknown as THREE.WebGLRenderer;

const file = (path: string): AssetFile => ({ path, bytes: 1 });
const setFiles = (set: string, res: string) => ({
  albedo: file(`${set}_${res}_albedo`),
  normal: file(`${set}_${res}_normal`),
  orm: file(`${set}_${res}_orm`),
});
const manifest = {
  materials: Object.fromEntries(
    ['concrete', 'brick'].map((set) => [
      set,
      {
        source: 'x',
        files: { '1k': setFiles(set, '1k'), '2k': setFiles(set, '2k') },
        hasAo: true,
        hasMetalness: false,
      },
    ]),
  ),
  env: {},
  models: {},
} as unknown as ArtManifest;

/** A loader whose files resolve only when the test says so, and that records what was disposed. */
function fakeLoader() {
  const waiting = new Map<
    string,
    { resolve: (t: THREE.Texture) => void; reject: (e: Error) => void }
  >();
  const loaded = new Map<string, THREE.Texture>();
  const disposed = new Set<string>();
  const requests: string[] = [];
  /** Called on every dispose with the path, for ordering checks. */
  let onDispose: (path: string) => void = () => {};
  const loadTexture = (_r: THREE.WebGLRenderer, f: AssetFile) => {
    requests.push(f.path);
    return new Promise<THREE.Texture>((resolve, reject) =>
      waiting.set(f.path, { resolve, reject }),
    );
  };
  const make = (path: string) => {
    const t = new THREE.Texture();
    t.name = path;
    // Clones made by the library copy the name, so one listener per clone isn't needed: watch the base,
    // and patch clone() so material-side copies report too.
    const watch = (x: THREE.Texture) =>
      x.addEventListener('dispose', () => {
        disposed.add(`${path}${x === t ? '' : '#clone'}`);
        onDispose(`${path}${x === t ? '' : '#clone'}`);
      });
    watch(t);
    const clone = t.clone.bind(t);
    t.clone = () => {
      const c = clone();
      watch(c);
      return c;
    };
    loaded.set(path, t);
    return t;
  };
  /** Resolves every waiting file whose path contains `match`. */
  const finish = async (match: string) => {
    for (const [path, w] of [...waiting]) {
      if (!path.includes(match)) continue;
      waiting.delete(path);
      w.resolve(make(path));
    }
    await flush();
  };
  const fail = async (match: string) => {
    for (const [path, w] of [...waiting]) {
      if (!path.includes(match)) continue;
      waiting.delete(path);
      w.reject(new Error('nope'));
    }
    await flush();
  };
  return {
    loadTexture,
    finish,
    fail,
    requests,
    disposed,
    loaded,
    setOnDispose: (cb: (path: string) => void) => (onDispose = cb),
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** Which built file a material's albedo currently comes from (clones share the base's source). */
const showing = (m: THREE.MeshStandardMaterial) => m.map?.name ?? null;

function setup() {
  const loader = fakeLoader();
  const lib = new MaterialLibrary({
    loadManifest: () => Promise.resolve(manifest),
    loadTexture: loader.loadTexture,
  });
  const concrete = lib.get('concrete');
  const brick = lib.get('brick');
  const glass = lib.get('storefront_glass'); // flat by design: never textured
  return { loader, lib, concrete, brick, glass };
}

describe('MaterialLibrary textures', () => {
  it('starts flat, then textures every material at the requested size', async () => {
    const { loader, lib, concrete, brick, glass } = setup();
    const done = lib.loadTextures(renderer, 2048);
    await flush();
    expect(concrete.map).toBeNull();
    expect(loader.requests.every((p) => p.includes('_2k_'))).toBe(true);
    await loader.finish('_2k_');
    await done;
    expect(showing(concrete)).toBe('concrete_2k_albedo');
    expect(showing(brick)).toBe('brick_2k_albedo');
    expect(concrete.normalMap?.name).toBe('concrete_2k_normal');
    expect(concrete.roughnessMap?.name).toBe('concrete_2k_orm');
    expect(concrete.map!.source).toBe(loader.loaded.get('concrete_2k_albedo')!.source);
    expect(glass.map).toBeNull();
    expect(loader.disposed.size).toBe(0);
  });

  it('swaps to the new preset size without a flash, then frees the old size', async () => {
    const { loader, lib, concrete, brick } = setup();
    void lib.loadTextures(renderer, 2048);
    await flush();
    await loader.finish('_2k_');

    // While anything is being disposed, every material must already hold a live texture.
    const liveAtDispose: boolean[] = [];
    loader.setOnDispose(() => {
      for (const m of [concrete, brick]) {
        liveAtDispose.push(m.map !== null && !loader.disposed.has(`${m.map.name}#clone`));
      }
    });

    const swapped = lib.setTextureSize(1024);
    await flush();
    // New size still downloading: the old textures stay on, nothing is freed.
    expect(showing(concrete)).toBe('concrete_2k_albedo');
    expect(loader.disposed.size).toBe(0);
    // One set arriving isn't enough: the swap waits for the whole size, so the map changes in one go.
    await loader.finish('concrete_1k_');
    expect(showing(concrete)).toBe('concrete_2k_albedo');
    expect(loader.disposed.size).toBe(0);

    await loader.finish('brick_1k_');
    await swapped;
    expect(showing(concrete)).toBe('concrete_1k_albedo');
    expect(showing(brick)).toBe('brick_1k_albedo');
    expect(concrete.normalMap?.name).toBe('concrete_1k_normal');
    expect(concrete.aoMap?.name).toBe('concrete_1k_orm');
    expect(liveAtDispose.length).toBeGreaterThan(0);
    expect(liveAtDispose.every(Boolean)).toBe(true);
    // Every 2k texture is gone, base and per-material copies, so GPU memory doesn't stay doubled.
    for (const set of ['concrete', 'brick']) {
      for (const kind of ['albedo', 'normal', 'orm']) {
        expect(loader.disposed.has(`${set}_2k_${kind}`), `${set} ${kind} base`).toBe(true);
        expect(loader.disposed.has(`${set}_2k_${kind}#clone`), `${set} ${kind} copy`).toBe(true);
      }
    }
    expect([...loader.disposed].some((p) => p.includes('_1k_'))).toBe(false);
  });

  it('does nothing when the new preset uses the same texture size (medium -> high)', async () => {
    const { loader, lib, concrete } = setup();
    void lib.loadTextures(renderer, 2048);
    await flush();
    await loader.finish('_2k_');
    const before = concrete.map;
    const n = loader.requests.length;
    await lib.setTextureSize(2048);
    expect(loader.requests.length).toBe(n);
    expect(concrete.map).toBe(before);
    expect(loader.disposed.size).toBe(0);
  });

  it('lets the latest request win when toggled back before the load finishes', async () => {
    const { loader, lib, concrete, brick } = setup();
    void lib.loadTextures(renderer, 2048);
    await flush();
    await loader.finish('_2k_');
    const before = concrete.map;
    const n = loader.requests.length;

    const toLow = lib.setTextureSize(1024);
    await flush();
    const back = lib.setTextureSize(2048); // changed their mind; 2k is still on screen
    await back;
    expect(loader.requests.length).toBe(n + 6); // the 2k files were not fetched again
    // The 1k files arrive late: they must not be swapped in, and must be freed.
    await loader.finish('_1k_');
    await toLow;
    expect(concrete.map).toBe(before);
    expect(showing(brick)).toBe('brick_2k_albedo');
    expect([...loader.disposed].sort()).toEqual(
      ['brick', 'concrete'].flatMap((s) => ['albedo', 'normal', 'orm'].map((k) => `${s}_1k_${k}`)),
    );
  });

  it('lets the latest request win when an older, slower one finishes last', async () => {
    const { loader, lib, concrete, brick } = setup();
    void lib.loadTextures(renderer, 2048); // slow
    await flush();
    const low = lib.setTextureSize(1024); // asked for before 2k ever arrived
    await flush();
    await loader.finish('_1k_');
    await low;
    expect(showing(concrete)).toBe('concrete_1k_albedo');
    // 2k finally arrives: stale. It is not applied and is freed.
    await loader.finish('_2k_');
    expect(showing(concrete)).toBe('concrete_1k_albedo');
    expect(showing(brick)).toBe('brick_1k_albedo');
    expect(loader.disposed.has('concrete_2k_albedo')).toBe(true);
    expect(loader.disposed.has('brick_2k_orm')).toBe(true);
    expect([...loader.disposed].some((p) => p.includes('_1k_'))).toBe(false);
  });

  it('survives three quick toggles and ends on the last size asked for', async () => {
    const { loader, lib, concrete } = setup();
    void lib.loadTextures(renderer, 2048);
    await flush();
    await loader.finish('_2k_');
    void lib.setTextureSize(1024);
    void lib.setTextureSize(2048);
    const last = lib.setTextureSize(1024);
    await flush();
    await loader.finish('_1k_');
    await last;
    expect(showing(concrete)).toBe('concrete_1k_albedo');
    expect(loader.disposed.has('concrete_2k_albedo')).toBe(true);
    expect([...loader.disposed].some((p) => p.includes('_1k_'))).toBe(false);
  });

  it('keeps the old textures on a material whose new set fails to load', async () => {
    const { loader, lib, concrete, brick } = setup();
    void lib.loadTextures(renderer, 2048);
    await flush();
    await loader.finish('_2k_');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const swapped = lib.setTextureSize(1024);
    await flush();
    await loader.fail('brick_1k_albedo');
    await loader.finish('_1k_');
    await swapped;
    warn.mockRestore();
    expect(showing(concrete)).toBe('concrete_1k_albedo');
    expect(showing(brick)).toBe('brick_2k_albedo'); // still textured
    expect(loader.disposed.has('brick_2k_albedo')).toBe(false);
    expect(loader.disposed.has('brick_2k_albedo#clone')).toBe(false);
    expect(loader.disposed.has('concrete_2k_albedo')).toBe(true);
  });

  it('uses the latest size if the preset changes before the manifest has loaded', async () => {
    const loader = fakeLoader();
    let giveManifest!: (m: ArtManifest) => void;
    const lib = new MaterialLibrary({
      loadManifest: () => new Promise<ArtManifest>((r) => (giveManifest = r)),
      loadTexture: loader.loadTexture,
    });
    const concrete = lib.get('concrete');
    const done = lib.loadTextures(renderer, 2048);
    void lib.setTextureSize(1024);
    giveManifest(manifest);
    await flush();
    expect(loader.requests.every((p) => p.includes('_1k_'))).toBe(true);
    await loader.finish('_1k_');
    await done;
    expect(showing(concrete)).toBe('concrete_1k_albedo');
  });

  it('textures a material created during a swap at the new size', async () => {
    const { loader, lib } = setup();
    void lib.loadTextures(renderer, 2048);
    await flush();
    await loader.finish('_2k_');
    const swapped = lib.setTextureSize(1024);
    const wall = lib.get('concrete_wall'); // shares the concrete set
    await flush();
    await loader.finish('_1k_');
    await swapped;
    expect(showing(wall)).toBe('concrete_1k_albedo');
  });

  it('applies nothing and frees late arrivals after dispose', async () => {
    const { loader, lib, concrete } = setup();
    void lib.loadTextures(renderer, 2048);
    await flush();
    lib.dispose();
    await loader.finish('_2k_');
    expect(concrete.map).toBeNull();
    expect(loader.disposed.has('concrete_2k_albedo')).toBe(true);
  });
});
