// Runtime art assets (track I): the manifest written by scripts/assets/build.mjs, plus shared loaders for
// KTX2 textures, HDR environments and meshopt glTF models. Everything here is optional: if the manifest or
// a file is missing, callers keep their flat-color placeholders.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
// The Basis transcoder ships with three; Vite emits it with the build (no copy under public/).
import basisJsUrl from 'three/examples/jsm/libs/basis/basis_transcoder.js?url';
import basisWasmUrl from 'three/examples/jsm/libs/basis/basis_transcoder.wasm?url';

/** Served from apps/client/public/assets/. */
export const ASSET_BASE = `${import.meta.env.BASE_URL}assets/`;

export interface AssetFile {
  path: string;
  bytes: number;
}

export type TextureRes = '1k' | '2k';

export interface ArtManifest {
  materials: Record<
    string,
    {
      source: string;
      files: Record<TextureRes, { albedo: AssetFile; normal: AssetFile; orm: AssetFile }>;
      hasAo: boolean;
      hasMetalness: boolean;
    }
  >;
  env: Record<
    string,
    { source: string; ibl: AssetFile; sky: AssetFile; sunDir: [number, number, number] }
  >;
  models: Record<
    string,
    { kind: 'character' | 'weapon'; file: AssetFile; animations?: string[]; triangles: number }
  >;
}

let manifestPromise: Promise<ArtManifest | null> | null = null;

/** The asset manifest, or null when the art isn't available (e.g. assets not built). Fetched once. */
export function loadManifest(): Promise<ArtManifest | null> {
  manifestPromise ??= fetch(`${ASSET_BASE}manifest.json`)
    .then((r) => (r.ok ? (r.json() as Promise<ArtManifest>) : null))
    .catch(() => null);
  return manifestPromise;
}

export const assetUrl = (f: AssetFile): string => ASSET_BASE + f.path;

let ktx2: KTX2Loader | null = null;

/** One KTX2 loader per page; needs a renderer once to pick the GPU's compressed format. */
export function ktx2Loader(renderer: THREE.WebGLRenderer): KTX2Loader {
  if (!ktx2) {
    // KTX2Loader asks for `<path>basis_transcoder.{js,wasm}`; point those at Vite's URLs.
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) =>
      url.endsWith('/basis_transcoder.js')
        ? basisJsUrl
        : url.endsWith('/basis_transcoder.wasm')
          ? basisWasmUrl
          : url,
    );
    ktx2 = new KTX2Loader(manager).setTranscoderPath(`${ASSET_BASE}basis/`).detectSupport(renderer);
  }
  return ktx2;
}

export function loadKtx2(
  renderer: THREE.WebGLRenderer,
  f: AssetFile,
): Promise<THREE.CompressedTexture> {
  return ktx2Loader(renderer).loadAsync(assetUrl(f)) as Promise<THREE.CompressedTexture>;
}

export function loadHdr(f: AssetFile): Promise<THREE.DataTexture> {
  return new HDRLoader().loadAsync(assetUrl(f));
}

let gltf: GLTFLoader | null = null;
const gltfCache = new Map<string, Promise<GLTF>>();

/** Loads (once) a meshopt-compressed glTF from the manifest. Clone its scene before adding it anywhere. */
export function loadModel(renderer: THREE.WebGLRenderer, f: AssetFile): Promise<GLTF> {
  if (!gltf) {
    gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2Loader(renderer));
  }
  const url = assetUrl(f);
  let p = gltfCache.get(url);
  if (!p) {
    p = gltf.loadAsync(url);
    gltfCache.set(url, p);
  }
  return p;
}

/** Texture resolution set for a preset's `textureSize`. */
export const resFor = (textureSize: number): TextureRes => (textureSize >= 2048 ? '2k' : '1k');

/**
 * Y rotation (radians) for scene.backgroundRotation / environmentRotation that turns an equirect image
 * so its sun (`hdriSun`, a direction toward the sun in three's equirect convention) sits at the same
 * compass bearing as `toSun`. Rotating by θ moves a feature's azimuth atan2(z, x) by -θ.
 */
export function skyYaw(hdriSun: readonly number[], toSun: THREE.Vector3): number {
  const a = Math.atan2(hdriSun[2]!, hdriSun[0]!);
  const b = Math.atan2(toSun.z, toSun.x);
  return a - b;
}
