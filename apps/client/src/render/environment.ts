// Map lighting: sky, image-based ambient light, one shadowed sun fitted tightly to the map AABB, and
// distance fog (doc 12). A gradient sky lights the map at once; when the map's `env.hdri` is in the asset
// manifest (track I) its HDRI then replaces the IBL and its backdrop replaces the gradient dome.
import * as THREE from 'three';
import type { MapEnvironment } from '@game/shared';
import { loadHdr, loadKtx2, loadManifest, skyYaw } from './assets';
import type { GraphicsPreset } from './presets';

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

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // always at the far plane
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 ground;
uniform vec3 sunDir;
uniform vec3 sunColor;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0 ? mix(horizon, zenith, pow(h, 0.6)) : mix(horizon, ground, min(1.0, -h * 4.0));
  float s = max(dot(d, sunDir), 0.0);
  col += sunColor * (pow(s, 600.0) * 4.0 + pow(s, 12.0) * 0.25);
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
varying vec3 vDir;
#define PI 3.141592653589793
void main() {
  vec3 d = rot * normalize(vDir);
  float u = atan(d.z, d.x) / (2.0 * PI) + 0.5;
  float v = asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5;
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
  const sunColor = new THREE.Color('#fff4e0');

  // Gradient sky dome: shown until (or unless) the HDRI backdrop loads.
  const zenith = fogColor.clone().lerp(new THREE.Color('#3f78c4'), 0.7);
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 16),
    new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        zenith: { value: zenith },
        horizon: { value: fogColor.clone() },
        ground: { value: fogColor.clone().multiplyScalar(0.7) },
        sunDir: { value: toSun },
        sunColor: { value: sunColor },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    }),
  );
  sky.name = 'sky';
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  sky.onBeforeRender = (_r, _s, camera) => sky.position.copy(camera.position);
  scene.add(sky);

  // Image-based ambient light from the same sky (no sun disc, so the sun isn't counted twice).
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = sky.clone();
  envSky.material = (sky.material as THREE.ShaderMaterial).clone();
  (envSky.material as THREE.ShaderMaterial).uniforms.sunColor!.value = new THREE.Color(0, 0, 0);
  envSky.onBeforeRender = () => {};
  envSky.scale.setScalar(10);
  envScene.add(envSky);
  let envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.8;
  (envSky.material as THREE.Material).dispose();

  // Ground bounce: a warm hemisphere from the fog/ground color.
  const hemi = new THREE.HemisphereLight(zenith, fogColor.clone().multiplyScalar(0.6), 0.35);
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
  // turned so the HDRI's sun sits at the same bearing as the map's sun.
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
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const rt = pmrem.fromEquirectangular(hdr);
    hdr.dispose();
    envRT.dispose();
    envRT = rt;
    scene.environment = rt.texture;
    scene.environmentRotation.set(0, yaw, 0);
    // The PMREM blur spreads the HDR's sun over the sky; at 1.0 shaded walls read like midday shade.
    scene.environmentIntensity = 1;
    skyTex.colorSpace = THREE.SRGBColorSpace;
    skyTex.wrapS = THREE.RepeatWrapping;
    backdrop = skyTex;
    const old = sky.material as THREE.Material;
    // Same convention as three's backgroundRotation: sample along R_y(-yaw) * viewDir.
    const rot = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(-yaw));
    sky.material = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: BACKDROP_FRAG,
      uniforms: { map: { value: skyTex }, rot: { value: rot }, intensity: { value: 1 } },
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
