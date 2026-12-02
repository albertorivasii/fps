// WebGL2 renderer setup, resize handling, and live preset switching.
import * as THREE from 'three';
import { PRESETS, pixelRatioFor } from './presets';
import type { GraphicsPreset, PresetId } from './presets';

export interface GameRenderer {
  readonly three: THREE.WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  preset: GraphicsPreset;
  /** Changes resolution and shadow settings. Antialias can't change without a new context. */
  setPreset(id: PresetId): void;
  /** Called on every resize with the new CSS size. */
  onResize(cb: (width: number, height: number) => void): () => void;
  dispose(): void;
}

export function createRenderer(container: HTMLElement, presetId: PresetId): GameRenderer {
  let preset = PRESETS[presetId];
  const three = new THREE.WebGLRenderer({
    antialias: preset.antialias,
    powerPreference: 'high-performance',
    stencil: false,
  });
  three.outputColorSpace = THREE.SRGBColorSpace;
  three.toneMapping = THREE.ACESFilmicToneMapping;
  three.toneMappingExposure = 1;
  three.shadowMap.type = THREE.PCFShadowMap;
  const canvas = three.domElement;
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  container.appendChild(canvas);

  const resizeListeners = new Set<(w: number, h: number) => void>();
  const applySize = () => {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    three.setPixelRatio(pixelRatioFor(preset, window.devicePixelRatio || 1));
    three.setSize(w, h, false);
    for (const cb of resizeListeners) cb(w, h);
  };
  const applyPreset = () => {
    three.shadowMap.enabled = preset.shadowMapSize > 0;
    applySize();
  };
  applyPreset();

  const ro = new ResizeObserver(applySize);
  ro.observe(container);
  // devicePixelRatio changes when the window moves between monitors.
  let dprQuery: MediaQueryList | null = null;
  const watchDpr = () => {
    dprQuery?.removeEventListener('change', onDpr);
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    dprQuery.addEventListener('change', onDpr);
  };
  const onDpr = () => {
    applySize();
    watchDpr();
  };
  watchDpr();

  return {
    three,
    canvas,
    get preset() {
      return preset;
    },
    set preset(p) {
      preset = p;
      applyPreset();
    },
    setPreset(id) {
      preset = PRESETS[id];
      applyPreset();
    },
    onResize(cb) {
      resizeListeners.add(cb);
      cb(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
      return () => resizeListeners.delete(cb);
    },
    dispose() {
      ro.disconnect();
      dprQuery?.removeEventListener('change', onDpr);
      three.dispose();
      canvas.remove();
    },
  };
}
