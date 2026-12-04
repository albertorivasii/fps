// World-space surface detail for map materials (D130): breaks up texture tiling and the "same flat
// colour across a whole wall" look without new textures. All of it is shader math on the material's own
// maps (one extra albedo read for anti-tiling), so it costs about the same on every preset.
//
// - variation: low-frequency brightness and warm/cool shifts across a surface (metres scale)
// - antiTile: blends in a second, offset and rotated read of the albedo where a noise mask says so.
//   Only for organic sets (sand, rock, concrete): bricks or planks would show seams.
// - streaks: vertical weathering streaks on walls
// - puddles: glossy, darker, flat-normal patches on upward-facing surfaces (wet materials)
// - patches: crisp-edged blotches with a dark rim (patched plaster, stains, chipped paint)
import type * as THREE from 'three';

export interface SurfaceSpec {
  variation: number;
  antiTile: number;
  streaks: number;
  puddles: number;
  patches: number;
}

export const NO_SURFACE: SurfaceSpec = {
  variation: 0,
  antiTile: 0,
  streaks: 0,
  puddles: 0,
  patches: 0,
};
const BASE: SurfaceSpec = { variation: 1, antiTile: 0, streaks: 0, puddles: 0, patches: 0 };

/** Per map material. Unlisted materials get variation only; `FLAT_BY_DESIGN` ones get nothing. */
export const SURFACES: Record<string, Partial<SurfaceSpec>> = {
  sand: { antiTile: 1, variation: 1.3 },
  sand_dark: { antiTile: 1, variation: 1.3 },
  rock: { antiTile: 1, variation: 1.2 },
  adobe_wall: { antiTile: 0.7, streaks: 0.8, variation: 1.2, patches: 1 },
  adobe: { antiTile: 0.7, streaks: 0.8, variation: 1.2, patches: 1 },
  mudbrick: { streaks: 0.6, patches: 0.6 },
  concrete: { antiTile: 1, streaks: 0.7, patches: 0.5 },
  concrete_wall: { antiTile: 1, streaks: 0.9, patches: 0.6 },
  plaster: { antiTile: 1, streaks: 1, patches: 0.8 },
  brick: { streaks: 1.3, patches: 0.45 },
  // After rain: dry asphalt still holds a few puddles.
  asphalt: { antiTile: 1, variation: 1.2, puddles: 0.8 },
  asphalt_wet: { antiTile: 1, variation: 1.2, puddles: 1 },
  sidewalk: { streaks: 0.3, patches: 0.5, puddles: 0.5 },
  concrete_wet: { antiTile: 1, puddles: 1, patches: 0.5 },
  rusted_metal: { antiTile: 0.6, streaks: 0.5 },
  metal_rusted: { antiTile: 0.6, streaks: 0.5 },
  corrugated_metal: { streaks: 0.5 },
  container: { streaks: 1.4, patches: 0.5 },
  container_red: { streaks: 1.4, patches: 0.5 },
  container_blue: { streaks: 1.4, patches: 0.5 },
  container_green: { streaks: 1.4, patches: 0.5 },
  container_yellow: { streaks: 1.4, patches: 0.5 },
  ship_hull: { antiTile: 0.5, streaks: 1.2, variation: 1.3, patches: 0.7 },
  metal: { streaks: 0.4 },
  wood: { variation: 0.8 },
  wood_crate: { variation: 0.8 },
  crate_wood: { variation: 0.8 },
  canvas: { variation: 0.7 },
  taxi_yellow: { variation: 0.4 },
  barrier_orange: { variation: 0.5, streaks: 0.4, patches: 0.4 },
};

export function surfaceFor(name: string, flat: boolean): SurfaceSpec {
  if (flat) return NO_SURFACE;
  return { ...BASE, ...(SURFACES[name] ?? SURFACES[name.split('_')[0] ?? ''] ?? {}) };
}

const VERT_DECL = /* glsl */ `
varying vec3 vSurfPos;
varying vec3 vSurfN;
`;
const VERT_BODY = /* glsl */ `
vSurfPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vSurfN = normalize(mat3(modelMatrix) * objectNormal);
`;

const FRAG_DECL = /* glsl */ `
varying vec3 vSurfPos;
varying vec3 vSurfN;
uniform vec4 surfParams; // variation, antiTile, streaks, puddles
uniform float surfPatches;
float surfHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float surfNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(surfHash(i), surfHash(i + vec2(1.0, 0.0)), u.x),
             mix(surfHash(i + vec2(0.0, 1.0)), surfHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

// After map_fragment: diffuseColor = material colour × albedo (vertex colours come next).
const FRAG_ALBEDO = /* glsl */ `
vec3 surfAN = abs(vSurfN);
bool surfUp = surfAN.y > max(surfAN.x, surfAN.z);
// Planar coordinates on the surface's dominant axis; y stays world height on walls.
vec2 surfP = surfUp ? vSurfPos.xz : (surfAN.x > surfAN.z ? vSurfPos.zy : vSurfPos.xy);
float surfPuddle = 0.0;
{
  #ifdef USE_MAP
  if (surfParams.y > 0.0) {
    float k = smoothstep(0.38, 0.62, surfNoise(surfP * 0.21 + 7.3)) * surfParams.y;
    vec2 uv2 = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.77 + vec2(0.37, 0.11);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * texture2D(map, uv2).rgb, k * 0.6);
  }
  #endif
  float n1 = surfNoise(surfP * 0.13) * 0.65 + surfNoise(surfP * 0.55 + 3.1) * 0.35;
  float n2 = surfNoise(surfP * 0.08 + 11.7);
  vec3 shift = mix(vec3(1.035, 1.0, 0.965), vec3(0.97, 1.0, 1.03), n2);
  diffuseColor.rgb *= mix(vec3(1.0), shift * (0.88 + 0.24 * n1), surfParams.x);
  if (!surfUp && surfParams.z > 0.0) {
    // Long thin streaks running down from the top of walls.
    float s = surfNoise(vec2(surfP.x * 2.3, surfP.y * 0.16 + surfNoise(vec2(surfP.x * 0.4, 0.0)) * 2.0));
    float streak = smoothstep(0.5, 0.95, s) * (0.6 + 0.4 * surfNoise(surfP * 0.3));
    diffuseColor.rgb *= 1.0 - streak * 0.22 * surfParams.z;
  }
  if (surfPatches > 0.0) {
    float pn = surfNoise(surfP * 0.45 + 5.0) * 0.6 + surfNoise(surfP * 1.7) * 0.28
      + surfNoise(surfP * 6.5) * 0.12;
    float patchK = smoothstep(0.55, 0.57, pn);
    float rim = smoothstep(0.53, 0.55, pn) * (1.0 - smoothstep(0.55, 0.56, pn));
    float tone = surfNoise(surfP * 0.2 + 9.0);
    // Each blotch is either fresher, lighter plaster or a darker stain.
    vec3 patchCol = tone > 0.5 ? vec3(1.14, 1.1, 1.04) : vec3(0.76, 0.73, 0.7);
    diffuseColor.rgb *= mix(vec3(1.0), patchCol, patchK * surfPatches);
    diffuseColor.rgb *= 1.0 - rim * 0.25 * surfPatches;
  }
  #ifdef SURF_PUDDLES
  if (vSurfN.y > 0.9) {
    float p = surfNoise(surfP * 0.23 + 1.7) * 0.7 + surfNoise(surfP * 0.9) * 0.3;
    surfPuddle = smoothstep(0.53, 0.58, p) * surfParams.w;
    diffuseColor.rgb *= mix(1.0, 0.55, surfPuddle);
  }
  #endif
}
`;

const FRAG_ROUGH = /* glsl */ `
roughnessFactor = mix(roughnessFactor, 0.04, surfPuddle);
`;
const FRAG_NORMAL = /* glsl */ `
normal = normalize(mix(normal, nonPerturbedNormal, surfPuddle));
`;

/** Adds the surface layer to a map material. Idempotent; a material with no effect is left alone. */
export function applySurface(m: THREE.MeshStandardMaterial, spec: SurfaceSpec): void {
  if (m.userData.surface) return;
  if (Object.values(spec).every((v) => v === 0)) return;
  m.userData.surface = spec;
  const puddles = spec.puddles > 0;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.surfParams = {
      value: [spec.variation, spec.antiTile, spec.streaks, spec.puddles],
    };
    shader.uniforms.surfPatches = { value: spec.patches };
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `${VERT_DECL}\nvoid main() {`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\n${VERT_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        `${puddles ? '#define SURF_PUDDLES\n' : ''}${FRAG_DECL}\nvoid main() {`,
      )
      .replace('#include <map_fragment>', `#include <map_fragment>\n${FRAG_ALBEDO}`)
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>\n${FRAG_NORMAL}`,
      );
  };
  m.customProgramCacheKey = () => (puddles ? 'surface+puddles' : 'surface');
  m.needsUpdate = true;
}
