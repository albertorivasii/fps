// Graphics presets (doc 12). Medium is the default.

export type PresetId = 'low' | 'medium' | 'high';

export interface GraphicsPreset {
  id: PresetId;
  /** Multiplies the canvas resolution. */
  renderScale: number;
  /** Upper bound on devicePixelRatio. */
  maxPixelRatio: number;
  /** Shadow map size in texels, or 0 for no shadows. */
  shadowMapSize: number;
  /** Max texture size the art pass should load (track I). */
  textureSize: 1024 | 2048;
  /** MSAA on the default framebuffer. Stands in for SMAA until post-processing exists. Applies at startup only. */
  antialias: boolean;
  /** Post-processing passes (not built yet; flags for later). */
  post: { smaa: boolean; bloom: boolean; ssao: boolean };
  muzzleFlashLight: boolean;
}

export const PRESETS: Record<PresetId, GraphicsPreset> = {
  low: {
    id: 'low',
    renderScale: 0.75,
    maxPixelRatio: 1,
    shadowMapSize: 1024,
    textureSize: 1024,
    antialias: false,
    post: { smaa: false, bloom: false, ssao: false },
    muzzleFlashLight: false,
  },
  medium: {
    id: 'medium',
    renderScale: 1,
    maxPixelRatio: 1,
    shadowMapSize: 2048,
    textureSize: 2048,
    antialias: true,
    post: { smaa: true, bloom: false, ssao: false },
    muzzleFlashLight: false,
  },
  high: {
    id: 'high',
    renderScale: 1,
    maxPixelRatio: 2,
    shadowMapSize: 4096,
    textureSize: 2048,
    antialias: true,
    post: { smaa: true, bloom: true, ssao: true },
    muzzleFlashLight: true,
  },
};

export const DEFAULT_PRESET: PresetId = 'medium';

export function isPresetId(v: unknown): v is PresetId {
  return v === 'low' || v === 'medium' || v === 'high';
}

/** Final pixel ratio for a preset on this display. */
export function pixelRatioFor(p: GraphicsPreset, devicePixelRatio: number): number {
  return Math.min(devicePixelRatio, p.maxPixelRatio) * p.renderScale;
}
