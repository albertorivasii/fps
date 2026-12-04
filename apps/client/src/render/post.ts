// Post-processing (doc 12, D129): cheap enough for an integrated laptop GPU on Medium.
//
//   scene ─► sceneRT (HDR, linear, + depth texture)
//            ├─ SSAO at half resolution from that depth (normals rebuilt from depth; no second scene draw)
//            ├─ 4×4 depth-aware blur, still half resolution
//            ├─ viewmodel drawn on top (clears depth, so later passes can tell its pixels apart)
//            ├─ bloom (High only), added into sceneRT
//   composite: AO, exposure, ACES, sRGB, grade, vignette, dither ─► screen, or ldrRT then SMAA ─► screen
//
// Low skips all of it and draws straight to the canvas, as before.
import * as THREE from 'three';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { GraphicsPreset } from './presets';

/** Per-environment grading and AO. Every field has a neutral-ish default in `DEFAULT_POST_LOOK`. */
export interface PostLook {
  /** Multiplies scene light before tone mapping. */
  exposure: number;
  /** Display-space contrast around mid grey (1 = none). */
  contrast: number;
  /** 1 = unchanged, 0 = grey. */
  saturation: number;
  /** Colour multiplied into the shadows and into the highlights (split toning). White = none. */
  shadowTint: string;
  highlightTint: string;
  /** Darkening at the frame corners (0..1). */
  vignette: number;
  /** AO strength (0 = off) and world-space sample radius in metres. */
  ao: number;
  aoRadius: number;
  /** AO fades out between these view distances (m), where fog takes over. */
  aoFadeNear: number;
  aoFadeFar: number;
  /** Bloom strength on High (0 = off); only light above `bloomThreshold` (linear) blooms. */
  bloom: number;
  bloomThreshold: number;
}

export const DEFAULT_POST_LOOK: PostLook = {
  exposure: 1,
  contrast: 1.06,
  saturation: 1.05,
  shadowTint: '#ffffff',
  highlightTint: '#ffffff',
  vignette: 0.22,
  ao: 0.9,
  aoRadius: 0.9,
  aoFadeNear: 30,
  aoFadeFar: 60,
  bloom: 0.18,
  bloomThreshold: 0.85,
};

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

// Scalable Ambient Obscurance (McGuire et al. 2012), reduced: a 12-tap spiral in screen space, the
// pattern rotated per pixel in a 4×4 grid so the blur below averages the noise away.
const AO_FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tDepth;
uniform vec2 fullSize;
uniform mat4 proj;
uniform mat4 projInv;
uniform float radius;
uniform vec2 fade;
uniform float cameraNear;
uniform float cameraFar;
varying vec2 vUv;
#define TAPS 12
#define TURNS 5.0

// Snapped to the depth texel's centre, so the position matches the depth it was read with (the half-size
// pass otherwise lands on texel borders and grazing walls show bands).
vec3 viewPosAt(vec2 uv) {
  uv = (floor(uv * fullSize) + 0.5) / fullSize;
  float d = texture2D(tDepth, uv).r;
  vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}

void main() {
  vec2 uv0 = (floor(vUv * fullSize) + 0.5) / fullSize;
  float d = texture2D(tDepth, uv0).r;
  if (d >= 1.0) { gl_FragColor = vec4(1.0); return; }
  vec3 P = viewPosAt(uv0);
  float dist = -P.z;
  float fadeK = 1.0 - smoothstep(fade.x, fade.y, dist);
  if (fadeK <= 0.0) { gl_FragColor = vec4(1.0); return; }

  // Normal from the depth of the nearer neighbour on each axis (no halos on silhouettes).
  // A 2-pixel baseline: depth quantization makes 1-pixel differences noisy on grazing planes.
  vec2 px = 1.0 / fullSize;
  vec3 l = viewPosAt(uv0 - vec2(2.0 * px.x, 0.0)), r = viewPosAt(uv0 + vec2(2.0 * px.x, 0.0));
  vec3 b = viewPosAt(uv0 - vec2(0.0, 2.0 * px.y)), t = viewPosAt(uv0 + vec2(0.0, 2.0 * px.y));
  vec3 dx = abs(l.z - P.z) < abs(r.z - P.z) ? P - l : r - P;
  vec3 dy = abs(b.z - P.z) < abs(t.z - P.z) ? P - b : t - P;
  vec3 N = normalize(cross(dx, dy));

  // Radius in pixels of the full-size target.
  float ssR = radius * proj[1][1] * 0.5 * fullSize.y / dist;
  ssR = min(ssR, 0.12 * fullSize.y);
  if (ssR < 1.5) { gl_FragColor = vec4(1.0); return; }

  ivec2 ip = ivec2(gl_FragCoord.xy) & 3;
  float spin = float(ip.x * 4 + ip.y) * (6.2831853 / 16.0) + float((ip.x ^ ip.y) & 1) * 0.4;
  float r2 = radius * radius;
  float sum = 0.0;
  for (int i = 0; i < TAPS; i++) {
    // Taps start a fifth of the way out: the nearest ones only measure depth noise.
    float a = 0.2 + 0.8 * (float(i) + 0.5) / float(TAPS);
    float ang = a * TURNS * 6.2831853 + spin;
    vec2 off = vec2(cos(ang), sin(ang)) * (a * ssR) * px;
    vec3 v = viewPosAt(uv0 + off) - P;
    float vv = dot(v, v);
    // Cosine to the occluder, minus a bias that grows with distance: flat ground with coarse depth
    // precision must not occlude itself (that shows as stripes).
    float c = dot(v, N) * inversesqrt(vv + 1e-4) - (0.06 + dist * 0.003);
    float f = max(r2 - vv, 0.0) / r2;
    sum += f * f * max(c, 0.0);
  }
  float ao = clamp(1.0 - 5.0 * sum / float(TAPS), 0.0, 1.0);
  ao = mix(1.0, ao, fadeK);
  gl_FragColor = vec4(ao, ao, ao, 1.0);
}`;

// 4×4 blur that skips taps across depth edges (the 4×4 matches the rotation grid above).
const BLUR_FRAG = /* glsl */ `
uniform sampler2D tAO;
uniform sampler2D tDepth;
uniform vec2 aoSize;
uniform mat4 projInv;
varying vec2 vUv;
float viewZ(vec2 uv) {
  float d = texture2D(tDepth, uv).r;
  vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.z / p.w;
}
void main() {
  float z0 = viewZ(vUv);
  float sum = 0.0, wsum = 0.0;
  for (int x = -2; x < 2; x++) {
    for (int y = -2; y < 2; y++) {
      vec2 uv = vUv + (vec2(float(x), float(y)) + 0.5) / aoSize;
      float w = 1.0 / (0.05 + abs(viewZ(uv) - z0) / max(-z0, 1.0) * 40.0);
      sum += texture2D(tAO, uv).r * w;
      wsum += w;
    }
  }
  float ao = sum / wsum;
  gl_FragColor = vec4(ao, ao, ao, 1.0);
}`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tAO;
uniform sampler2D tDepth;
uniform float aoStrength;
uniform float exposure;
uniform float contrast;
uniform float saturation;
uniform vec3 shadowTint;
uniform vec3 highlightTint;
uniform float vignette;
uniform vec2 size;
varying vec2 vUv;

// three.js ACESFilmicToneMapping (same curve as the canvas path on Low).
vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 aces(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 ACESOutputMat = mat3(
    vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color *= exposure / 0.6;
  color = ACESInputMat * color;
  color = RRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
void main() {
  vec3 col = texture2D(tScene, vUv).rgb;
  // After the viewmodel pass the depth buffer holds only the viewmodel: no AO on the gun and arms.
  float onViewmodel = step(texture2D(tDepth, vUv).r, 0.9999);
  float ao = mix(texture2D(tAO, vUv).r, 1.0, onViewmodel);
  col *= mix(1.0, ao, aoStrength);
  #ifdef SHOW_AO
  col = vec3(mix(1.0, ao, aoStrength)) * 0.3;
  #endif
  col = toSRGB(aces(col));
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(lum), col, saturation);
  col = (col - 0.5) * contrast + 0.5;
  col *= mix(shadowTint, highlightTint, smoothstep(0.1, 0.8, lum));
  vec2 q = vUv - 0.5;
  q.x *= size.x / size.y;
  col *= 1.0 - vignette * smoothstep(0.35, 1.05, length(q) * 1.25);
  // Dither away 8-bit banding in skies and fog.
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  col += (n - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

function fullscreen(frag: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: frag,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });
}

export interface FrameStats {
  calls: number;
  triangles: number;
}

/** Whether a preset uses the pipeline at all (Low draws straight to the canvas). */
export const usesPost = (p: GraphicsPreset): boolean => p.post.ssao || p.post.smaa || p.post.bloom;

export class PostPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private preset: GraphicsPreset;
  private look: PostLook = { ...DEFAULT_POST_LOOK };
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private sceneRT: THREE.WebGLRenderTarget | null = null;
  private aoRT: THREE.WebGLRenderTarget | null = null;
  private blurRT: THREE.WebGLRenderTarget | null = null;
  private ldrRT: THREE.WebGLRenderTarget | null = null;
  private smaa: SMAAPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private readonly aoMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly compMat: THREE.ShaderMaterial;
  private readonly white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  private w = 0;
  private h = 0;

  constructor(renderer: THREE.WebGLRenderer, preset: GraphicsPreset) {
    this.renderer = renderer;
    this.preset = preset;
    this.quadScene.add(this.quad);
    this.quad.frustumCulled = false;
    this.white.needsUpdate = true;
    this.aoMat = fullscreen(AO_FRAG, {
      tDepth: { value: null },
      fullSize: { value: new THREE.Vector2() },
      proj: { value: new THREE.Matrix4() },
      projInv: { value: new THREE.Matrix4() },
      radius: { value: 1 },
      fade: { value: new THREE.Vector2() },
      cameraNear: { value: 0.1 },
      cameraFar: { value: 1000 },
    });
    this.blurMat = fullscreen(BLUR_FRAG, {
      tAO: { value: null },
      tDepth: { value: null },
      aoSize: { value: new THREE.Vector2() },
      projInv: { value: new THREE.Matrix4() },
    });
    this.compMat = fullscreen(COMPOSITE_FRAG, {
      tScene: { value: null },
      tAO: { value: this.white },
      tDepth: { value: null },
      aoStrength: { value: 0 },
      exposure: { value: 1 },
      contrast: { value: 1 },
      saturation: { value: 1 },
      shadowTint: { value: new THREE.Color() },
      highlightTint: { value: new THREE.Color() },
      vignette: { value: 0 },
      size: { value: new THREE.Vector2() },
    });
    // Dev: `?ao` shows only the ambient occlusion, for tuning.
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('ao'))
      this.compMat.defines = { SHOW_AO: 1 };
    this.setLook(this.look);
  }

  get enabled(): boolean {
    return usesPost(this.preset);
  }

  setPreset(p: GraphicsPreset): void {
    this.preset = p;
    this.allocate();
  }

  setLook(look: Partial<PostLook>): void {
    this.look = { ...DEFAULT_POST_LOOK, ...look };
    const u = this.compMat.uniforms;
    u.exposure!.value = this.look.exposure;
    u.contrast!.value = this.look.contrast;
    u.saturation!.value = this.look.saturation;
    (u.shadowTint!.value as THREE.Color).set(this.look.shadowTint);
    (u.highlightTint!.value as THREE.Color).set(this.look.highlightTint);
    u.vignette!.value = this.look.vignette;
    this.aoMat.uniforms.radius!.value = this.look.aoRadius;
    (this.aoMat.uniforms.fade!.value as THREE.Vector2).set(
      this.look.aoFadeNear,
      this.look.aoFadeFar,
    );
    if (this.bloom) {
      this.bloom.strength = this.look.bloom;
      this.bloom.threshold = this.look.bloomThreshold;
    }
  }

  /** Size in device pixels (the drawing buffer). */
  setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.allocate();
  }

  private freeTargets(): void {
    for (const rt of [this.sceneRT, this.aoRT, this.blurRT, this.ldrRT]) {
      rt?.depthTexture?.dispose();
      rt?.dispose();
    }
    this.sceneRT = this.aoRT = this.blurRT = this.ldrRT = null;
    this.smaa?.dispose();
    this.smaa = null;
    this.bloom?.dispose();
    this.bloom = null;
  }

  private allocate(): void {
    this.freeTargets();
    if (!this.enabled || this.w === 0) return;
    const { w, h } = this;
    const depthTexture = new THREE.DepthTexture(w, h);
    depthTexture.type = THREE.FloatType; // 32-bit: 24-bit depth bands the AO on far and grazing surfaces
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      depthTexture,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    if (this.preset.post.ssao) {
      const hw = Math.max(1, w >> 1),
        hh = Math.max(1, h >> 1);
      const opts = {
        type: THREE.UnsignedByteType,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      } as const;
      this.aoRT = new THREE.WebGLRenderTarget(hw, hh, opts);
      this.blurRT = new THREE.WebGLRenderTarget(hw, hh, opts);
    }
    if (this.preset.post.smaa) {
      this.ldrRT = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
      this.smaa = new SMAAPass();
      this.smaa.setSize(w, h);
      this.smaa.renderToScreen = true;
    }
    if (this.preset.post.bloom) {
      this.bloom = new UnrealBloomPass(
        new THREE.Vector2(w, h),
        this.look.bloom,
        0.5,
        this.look.bloomThreshold,
      );
    }
    (this.compMat.uniforms.size!.value as THREE.Vector2).set(w, h);
  }

  private draw(mat: THREE.Material, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  /**
   * Draws one frame: the scene, then `overlay` (the viewmodel, which clears depth itself), then post.
   * Returns the scene pass's draw calls and triangles.
   */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, overlay?: () => void): FrameStats {
    const r = this.renderer;
    if (!this.enabled || !this.sceneRT) {
      r.setRenderTarget(null);
      r.render(scene, camera);
      const stats = { calls: r.info.render.calls, triangles: r.info.render.triangles };
      overlay?.();
      return stats;
    }
    const prevToneMapping = r.toneMapping;
    r.setRenderTarget(this.sceneRT);
    r.render(scene, camera);
    const stats = { calls: r.info.render.calls, triangles: r.info.render.triangles };

    const depth = this.sceneRT.depthTexture!;
    if (this.aoRT && this.blurRT && this.look.ao > 0) {
      const u = this.aoMat.uniforms;
      u.tDepth!.value = depth;
      (u.fullSize!.value as THREE.Vector2).set(this.w, this.h);
      (u.proj!.value as THREE.Matrix4).copy(camera.projectionMatrix);
      (u.projInv!.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      this.draw(this.aoMat, this.aoRT);
      const b = this.blurMat.uniforms;
      b.tAO!.value = this.aoRT.texture;
      b.tDepth!.value = depth;
      (b.aoSize!.value as THREE.Vector2).set(this.aoRT.width, this.aoRT.height);
      (b.projInv!.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      this.draw(this.blurMat, this.blurRT);
      this.compMat.uniforms.tAO!.value = this.blurRT.texture;
      this.compMat.uniforms.aoStrength!.value = this.look.ao;
    } else {
      this.compMat.uniforms.tAO!.value = this.white;
      this.compMat.uniforms.aoStrength!.value = 0;
    }

    if (overlay) {
      r.setRenderTarget(this.sceneRT);
      overlay();
    }
    if (this.bloom && this.look.bloom > 0) {
      this.bloom.render(r, null as unknown as THREE.WebGLRenderTarget, this.sceneRT, 0, false);
    }

    // Tone mapping and sRGB happen in the composite; the canvas pass must not apply them again.
    r.toneMapping = THREE.NoToneMapping;
    const c = this.compMat.uniforms;
    c.tScene!.value = this.sceneRT.texture;
    c.tDepth!.value = depth;
    if (this.smaa && this.ldrRT) {
      this.draw(this.compMat, this.ldrRT);
      this.smaa.render(r, null as unknown as THREE.WebGLRenderTarget, this.ldrRT, 0, false);
    } else {
      this.draw(this.compMat, null);
    }
    r.toneMapping = prevToneMapping;
    r.setRenderTarget(null);
    return stats;
  }

  dispose(): void {
    this.freeTargets();
    this.aoMat.dispose();
    this.blurMat.dispose();
    this.compMat.dispose();
    this.white.dispose();
    this.quad.geometry.dispose();
  }
}
