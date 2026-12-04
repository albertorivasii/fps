// Map lighting: sky, image-based ambient light, one shadowed sun fitted tightly to the map AABB, and
// distance fog (doc 12). A gradient sky lights the map at once; when the map's `env.hdri` is in the asset
// manifest (track I) its HDRI then replaces the IBL and its backdrop replaces the gradient dome.
import * as THREE from 'three';
import type { MapEnvironment } from '@game/shared';
import { loadHdr, loadKtx2, loadManifest, skyYaw } from './assets';
import type { PostLook } from './post';
import type { GraphicsPreset } from './presets';

/**
 * The look that goes with an environment id (`env.hdri` in map JSON). The map JSON carries the sun's
 * direction and strength and the fog; everything else that sets the mood lives here.
 */
export interface EnvLook {
  /** Color of the sun light and of the sun on the gradient sky. */
  sunColor: string;
  /** Gradient sky (shown until the HDRI loads, and when there is none): the fog color blends to this overhead. */
  zenith: string;
  /** How far the zenith moves from the fog color toward `zenith` (0..1). */
  zenithMix: number;
  /** Gradient-sky sun disc and glow strength. 0 hides the sun (overcast). */
  sunDisc: number;
  sunGlow: number;
  /** Gradient-sky warm band along the horizon under a low sun. */
  horizonGlow: number;
  /** Hemisphere fill light intensity. */
  hemi: number;
  /** Ground colour of the hemisphere fill (light bounced off the floor). Default: fog colour × 0.6. */
  bounce?: string;
  /** `scene.environmentIntensity` with the gradient sky, then with the HDRI. */
  iblGradient: number;
  iblHdri: number;
  /** Environment intensity for the first-person gun and arms (`Viewmodel.setEnvironment`). */
  viewmodelIbl: number;
  /** Shadow edge blur in texels (PCF). Overcast light gets wide, soft edges. */
  shadowRadius: number;
  /** Move the HDRI's sun to the map sun's elevation (see `skyWarp`). Off when the sky has no clear sun. */
  matchSunElevation: boolean;
  /** Grading and AO (`post.ts`); fields left out use `DEFAULT_POST_LOOK`. Medium and High only. */
  post: Partial<PostLook>;
}

export const ENV_LOOKS: Record<string, EnvLook> = {
  // Poly Haven "goegap": clear midday desert.
  desert_noon: {
    sunColor: '#fff4e0',
    zenith: '#3f78c4',
    zenithMix: 0.7,
    sunDisc: 4,
    sunGlow: 0.25,
    horizonGlow: 0,
    // Bright sand throws warm light back up into shaded walls and under awnings.
    hemi: 0.5,
    bounce: '#c79a66',
    iblGradient: 0.8,
    iblHdri: 1,
    viewmodelIbl: 0.8,
    shadowRadius: 1,
    matchSunElevation: true,
    // Hot and bright: warm highlights, slightly cool shade so walls separate from the sand.
    post: {
      contrast: 1.1,
      saturation: 1.08,
      shadowTint: '#eef2ff',
      highlightTint: '#fff6e8',
      vignette: 0.25,
    },
  },
  // Poly Haven "overcast_soil_puresky": flat grey daylight. Most of the light is the sky, the sun only
  // hints at a direction, and shadows are soft.
  overcast_city: {
    sunColor: '#e9eef5',
    zenith: '#8e98a3',
    zenithMix: 0.6,
    sunDisc: 0,
    sunGlow: 0.06,
    horizonGlow: 0,
    hemi: 0.55,
    iblGradient: 1,
    iblHdri: 1,
    viewmodelIbl: 0.8,
    shadowRadius: 2.5,
    matchSunElevation: false,
    // Flat grey light gets most of its shape from AO; a touch more contrast, cool shade.
    post: {
      contrast: 1.1,
      saturation: 0.95,
      shadowTint: '#e8eef6',
      highlightTint: '#fffaf2',
      vignette: 0.28,
      ao: 1,
    },
  },
  // Poly Haven "small_harbour_sunset": hazy golden hour over water. Its sky is close to neutral (measured
  // sky light R:G:B about 0.72:0.78:0.95, with the sun 1.03:0.94:1.01), so shade reads grey-warm, not blue;
  // the warm hemisphere fill pushes it a little further. The sun sits 10.1° up, which the sky warp can
  // put exactly on a map sun up to 20.2° (twice as high).
  harbor_sunset: {
    sunColor: '#ffb478',
    zenith: '#9aa3b5',
    zenithMix: 0.6,
    sunDisc: 5,
    sunGlow: 0.6,
    horizonGlow: 0.5,
    hemi: 0.9,
    iblGradient: 0.8,
    iblHdri: 1,
    viewmodelIbl: 0.8,
    shadowRadius: 1.5,
    matchSunElevation: true,
    // Golden hour: warm highlights against teal-ish shade.
    post: {
      contrast: 1.08,
      saturation: 1.0,
      shadowTint: '#e6eef4',
      highlightTint: '#fff0dc',
      vignette: 0.3,
      bloom: 0.25,
    },
  },
};

/** Unknown ids get the clear-day look, which is what every map had before looks existed. */
export function envLookFor(id: string): EnvLook {
  return ENV_LOOKS[id] ?? ENV_LOOKS.desert_noon!;
}

const HALF_PI = Math.PI / 2;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Elevation above the horizon, in radians, of a direction (any length) pointing toward the sun. */
export function elevationOf(d: readonly number[]): number {
  return Math.atan2(d[1]!, Math.hypot(d[0]!, d[2]!));
}

/**
 * Vertical stretch of the sky that puts an HDRI's sun at the map sun's elevation. `skyYaw` already turns the
 * image to the right bearing; this fixes the height, so the visible sun sits where the shadows say it is.
 * The horizon and the zenith stay put and elevations in between map piecewise-linearly: looking up at
 * `view` shows the image's `image` elevation.
 */
export interface SkyWarp {
  view: number;
  image: number;
}

/** Most the sky may be stretched or squeezed on either side of the sun before it looks smeared. */
const MAX_SKY_STRETCH = 2;

/**
 * Warp for a map sun and an HDRI sun at these elevations (radians). When they are too far apart to line up
 * within `MAX_SKY_STRETCH`, the image's sun moves as far toward the map's as that allows.
 */
export function skyWarp(mapSunEl: number, hdriSunEl: number): SkyWarp {
  const view = clamp(mapSunEl, 0.05, HALF_PI - 0.05);
  const above = HALF_PI - view;
  const lo = Math.max(view / MAX_SKY_STRETCH, HALF_PI - MAX_SKY_STRETCH * above);
  const hi = Math.min(view * MAX_SKY_STRETCH, HALF_PI - above / MAX_SKY_STRETCH);
  return { view, image: clamp(hdriSunEl, lo, hi) };
}

/** Image elevation to sample for a view elevation (radians). Below the horizon nothing moves. */
export function warpElevation(e: number, w: SkyWarp): number {
  if (e <= 0) return e;
  if (e < w.view) return (e * w.image) / w.view;
  return w.image + ((e - w.view) * (HALF_PI - w.image)) / (HALF_PI - w.view);
}

/**
 * Applies a sky warp to equirect pixel rows (row 0 = top, `channels` values per pixel), so image-based
 * light comes from the same sky the backdrop shows. `decode`/`encode` convert stored values to and from
 * linear floats (half floats for HDR data); rows are blended linearly.
 */
export function warpEquirectRows<T extends Uint16Array | Float32Array>(
  data: T,
  width: number,
  height: number,
  w: SkyWarp,
  decode: (v: number) => number = (v) => v,
  encode: (v: number) => number = (v) => v,
): T {
  const out = data.slice() as T;
  const stride = data.length / height;
  if (stride !== Math.floor(stride) || stride % width !== 0) return out;
  for (let r = 0; r < height; r++) {
    const e = (0.5 - (r + 0.5) / height) * Math.PI;
    if (e <= 0) break; // rows below the horizon are unchanged
    const src = clamp((0.5 - warpElevation(e, w) / Math.PI) * height - 0.5, 0, height - 1);
    const r0 = Math.floor(src);
    const r1 = Math.min(height - 1, r0 + 1);
    const t = src - r0;
    const o = r * stride;
    const a = r0 * stride;
    const b = r1 * stride;
    for (let i = 0; i < stride; i++) {
      const va = decode(data[a + i]!);
      out[o + i] = encode(va + (decode(data[b + i]!) - va) * t);
    }
  }
  return out;
}

export interface ShadowFit {
  /** Light position; the light looks at `target`. */
  position: THREE.Vector3;
  target: THREE.Vector3;
  left: number;
  right: number;
  top: number;
  bottom: number;
  near: number;
  far: number;
}

/**
 * Orthographic shadow camera that tightly contains `box` as seen along `dir` (the direction light travels).
 * Fitting in light space (rather than using a sphere) wastes the fewest shadow texels.
 */
export function fitSunShadow(box: THREE.Box3, dir: THREE.Vector3, pad = 0.5): ShadowFit {
  const d = dir.clone().normalize();
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2;
  const position = center.clone().addScaledVector(d, -(radius + 10));
  const up = Math.abs(d.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const view = new THREE.Matrix4().lookAt(position, center, up).setPosition(position).invert();

  const p = new THREE.Vector3();
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    minD = Infinity,
    maxD = -Infinity;
  for (let i = 0; i < 8; i++) {
    p.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    );
    p.applyMatrix4(view);
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
    minD = Math.min(minD, -p.z);
    maxD = Math.max(maxD, -p.z);
  }
  return {
    position,
    target: center,
    left: minX - pad,
    right: maxX + pad,
    bottom: minY - pad,
    top: maxY + pad,
    near: Math.max(0.1, minD - pad),
    far: maxD + pad,
  };
}

// The sky is infinitely far away: the dome's vertices are world-space directions, turned by the rotation
// part of the view matrix only. Neither the camera's position nor the mesh's own transform comes into it,
// so the sky cannot shift when the camera moves, whichever camera draws it (game, spectate, PMREM cube
// faces). Do not go back to `modelViewMatrix` with a dome that follows the camera: three computes world
// matrices before `onBeforeRender`, so a dome moved there is drawn one frame behind, and a unit dome a
// step behind the camera swims by several degrees.
export const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww; // always at the far plane
}`;

/**
 * Clip-space position `SKY_VERT` gives a dome vertex (the same maths in JS, for tests): the view
 * matrix's rotation, then the projection, at the far plane.
 */
export function skyClipPosition(
  position: THREE.Vector3,
  projectionMatrix: THREE.Matrix4,
  viewMatrix: THREE.Matrix4,
  out: THREE.Vector4,
): THREE.Vector4 {
  const e = viewMatrix.elements;
  const { x, y, z } = position;
  out
    .set(
      e[0]! * x + e[4]! * y + e[8]! * z,
      e[1]! * x + e[5]! * y + e[9]! * z,
      e[2]! * x + e[6]! * y + e[10]! * z,
      1,
    )
    .applyMatrix4(projectionMatrix);
  out.z = out.w;
  return out;
}

/**
 * The sky dome mesh for a material that uses `SKY_VERT`. It stays at the origin: the shader ignores where
 * the mesh is, so nothing has to move it to the camera.
 */
export function createSkyDome(material: THREE.Material): THREE.Mesh {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), material);
  sky.name = 'sky';
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  return sky;
}

const SKY_FRAG = /* glsl */ `
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 ground;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec3 sunShape; // disc strength, glow strength, horizon glow strength
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0 ? mix(horizon, zenith, pow(h, 0.6)) : mix(horizon, ground, min(1.0, -h * 4.0));
  float s = max(dot(d, sunDir), 0.0);
  col += sunColor * (pow(s, 600.0) * sunShape.x + pow(s, 12.0) * sunShape.y);
  // Low sun: a warm band along the horizon on the sun's side.
  col += sunColor * sunShape.z * s * s * exp(-abs(h) * 6.0);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Equirect backdrop on the sky dome. (A compressed texture as an equirect scene.background renders black
// through three's cube conversion on some GPUs, e.g. ETC2 under SwiftShader, so sample it directly.)
const BACKDROP_FRAG = /* glsl */ `
uniform sampler2D map;
uniform mat3 rot;
uniform float intensity;
uniform vec2 warp; // SkyWarp: (view elevation, image elevation), same mapping as warpElevation()
varying vec3 vDir;
#define PI 3.141592653589793
#define HALF_PI 1.5707963267948966
void main() {
  vec3 d = rot * normalize(vDir);
  float u = atan(d.z, d.x) / (2.0 * PI) + 0.5;
  float e = asin(clamp(d.y, -1.0, 1.0));
  if (e > 0.0) {
    e = e < warp.x
      ? e * warp.y / warp.x
      : warp.y + (e - warp.x) * (HALF_PI - warp.y) / (HALF_PI - warp.x);
  }
  float v = e / PI + 0.5;
  // Mip selection without a seam where u wraps from 1 to 0.
  float u2 = fract(u + 0.5);
  vec2 dx = vec2(dFdx(u), dFdx(v));
  vec2 dy = vec2(dFdy(u), dFdy(v));
  if (abs(dFdx(u2)) + abs(dFdy(u2)) < abs(dx.x) + abs(dy.x)) {
    dx.x = dFdx(u2);
    dy.x = dFdy(u2);
  }
  gl_FragColor = vec4(textureGrad(map, vec2(u, v), dx, dy).rgb * intensity, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface MapLighting {
  sun: THREE.DirectionalLight;
  sky: THREE.Mesh;
  fit: ShadowFit;
  /** The look in use (from the map's `env.hdri`). */
  look: EnvLook;
  applyPreset(p: GraphicsPreset): void;
  /** Resolves once the HDRI (if any) is in use; `scene.environment` may have changed by then. */
  ready: Promise<void>;
  dispose(): void;
}

/** Adds sky, IBL, sun, and fog for a map to `scene`. `aabb` is the built geometry's AABB. */
export function setupEnvironment(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  env: MapEnvironment,
  aabb: THREE.Box3,
  preset: GraphicsPreset,
): MapLighting {
  const fogColor = new THREE.Color(env.fog.color);
  scene.fog = new THREE.Fog(fogColor, env.fog.near, env.fog.far);
  scene.background = fogColor.clone();

  const sunDir = new THREE.Vector3(...env.sun.dir).normalize(); // direction light travels
  const toSun = sunDir.clone().negate();
  const look = envLookFor(env.hdri);
  const sunColor = new THREE.Color(look.sunColor);

  // Gradient sky dome: shown until (or unless) the HDRI backdrop loads.
  const zenith = fogColor.clone().lerp(new THREE.Color(look.zenith), look.zenithMix);
  const sky = createSkyDome(
    new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        zenith: { value: zenith },
        horizon: { value: fogColor.clone() },
        ground: { value: fogColor.clone().multiplyScalar(0.7) },
        sunDir: { value: toSun },
        sunColor: { value: sunColor },
        sunShape: { value: new THREE.Vector3(look.sunDisc, look.sunGlow, look.horizonGlow) },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    }),
  );
  scene.add(sky);

  // Image-based ambient light from the same sky (no sun disc, so the sun isn't counted twice).
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = sky.clone();
  envSky.material = (sky.material as THREE.ShaderMaterial).clone();
  (envSky.material as THREE.ShaderMaterial).uniforms.sunColor!.value = new THREE.Color(0, 0, 0);
  envScene.add(envSky);
  let envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = look.iblGradient;
  (envSky.material as THREE.Material).dispose();

  // Ground bounce: a hemisphere from the sky and the fog/ground color.
  const ground = look.bounce ? new THREE.Color(look.bounce) : fogColor.clone().multiplyScalar(0.6);
  const hemi = new THREE.HemisphereLight(zenith, ground, look.hemi);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(sunColor, env.sun.intensity);
  sun.name = 'sun';
  const fit = fitSunShadow(aabb, sunDir);
  sun.position.copy(fit.position);
  sun.target.position.copy(fit.target);
  const cam = sun.shadow.camera;
  // Same up vector as fitSunShadow, or the fitted extents would be rotated.
  if (Math.abs(sunDir.y) > 0.99) cam.up.set(0, 0, 1);
  Object.assign(cam, {
    left: fit.left,
    right: fit.right,
    top: fit.top,
    bottom: fit.bottom,
    near: fit.near,
    far: fit.far,
  });
  cam.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = look.shadowRadius;
  sun.shadow.autoUpdate = true;
  scene.add(sun, sun.target);

  const applyPreset = (p: GraphicsPreset) => {
    sun.castShadow = p.shadowMapSize > 0;
    if (p.shadowMapSize > 0 && sun.shadow.mapSize.x !== p.shadowMapSize) {
      sun.shadow.mapSize.set(p.shadowMapSize, p.shadowMapSize);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
  };
  applyPreset(preset);

  // HDRI: image-based light from the real sky (the HDR), backdrop from its 2K tonemapped image. Both are
  // turned so the HDRI's sun sits at the same bearing as the map's sun, and stretched vertically so it
  // sits at the same elevation too (`skyWarp`).
  let disposed = false;
  let backdrop: THREE.Texture | null = null;
  const ready = (async () => {
    const art = (await loadManifest())?.env[env.hdri];
    if (!art || disposed) return;
    const [hdr, skyTex] = await Promise.all([loadHdr(art.ibl), loadKtx2(renderer, art.sky)]);
    if (disposed) {
      hdr.dispose();
      skyTex.dispose();
      return;
    }
    const yaw = skyYaw(art.sunDir, toSun);
    const mapSunEl = elevationOf(toSun.toArray());
    const warp = look.matchSunElevation
      ? skyWarp(mapSunEl, elevationOf(art.sunDir))
      : { view: mapSunEl, image: mapSunEl }; // identity
    const img = hdr.image as { data: Uint16Array | Float32Array; width: number; height: number };
    // HDRLoader data is top row first (flipY) RGBA, half floats unless the loader was told otherwise.
    if (warp.view !== warp.image && hdr.flipY) {
      img.data =
        img.data instanceof Uint16Array
          ? warpEquirectRows(
              img.data,
              img.width,
              img.height,
              warp,
              THREE.DataUtils.fromHalfFloat,
              THREE.DataUtils.toHalfFloat,
            )
          : warpEquirectRows(img.data, img.width, img.height, warp);
      hdr.needsUpdate = true;
    }
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const rt = pmrem.fromEquirectangular(hdr);
    hdr.dispose();
    envRT.dispose();
    envRT = rt;
    scene.environment = rt.texture;
    scene.environmentRotation.set(0, yaw, 0);
    // The PMREM blur spreads the HDR's sun over the sky; at 1.0 the desert's shaded walls read like midday
    // shade. Dimmer skies are raised to keep shade readable (`EnvLook.iblHdri`).
    scene.environmentIntensity = look.iblHdri;
    skyTex.colorSpace = THREE.SRGBColorSpace;
    skyTex.wrapS = THREE.RepeatWrapping;
    backdrop = skyTex;
    const old = sky.material as THREE.Material;
    // Same convention as three's backgroundRotation: sample along R_y(-yaw) * viewDir.
    const rot = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(-yaw));
    sky.material = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: BACKDROP_FRAG,
      uniforms: {
        map: { value: skyTex },
        rot: { value: rot },
        intensity: { value: 1 },
        warp: { value: new THREE.Vector2(warp.view, warp.image) },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    old.dispose();
  })().catch((err: unknown) => {
    console.warn(`HDRI ${env.hdri} failed to load; keeping the gradient sky`, err);
  });

  return {
    sun,
    sky,
    fit,
    look,
    applyPreset,
    ready,
    dispose() {
      disposed = true;
      scene.remove(sky, hemi, sun, sun.target);
      sky.geometry.dispose();
      (sky.material as THREE.Material).dispose();
      envRT.dispose();
      pmrem.dispose();
      backdrop?.dispose();
      sun.shadow.map?.dispose();
      scene.environment = null;
      scene.fog = null;
    },
  };
}
