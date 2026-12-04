// The surface layer (D130) patches three's standard material shader by include name. These tests catch a
// three.js upgrade that renames those chunks, and pin which materials get which effects.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FLAT_BY_DESIGN, MaterialLibrary } from './materials';
import { NO_SURFACE, applySurface, surfaceFor } from './surface';

function compiled(m: THREE.MeshStandardMaterial) {
  const lib = THREE.ShaderLib.physical;
  const shader = {
    uniforms: THREE.UniformsUtils.clone(lib.uniforms),
    vertexShader: lib.vertexShader,
    fragmentShader: lib.fragmentShader,
  };
  m.onBeforeCompile(shader as never, null as never);
  return shader;
}

describe('surface detail', () => {
  it('leaves glass and ladders alone, and gives every other map material some variation', () => {
    for (const name of FLAT_BY_DESIGN) expect(surfaceFor(name, true)).toEqual(NO_SURFACE);
    expect(surfaceFor('brick', false).variation).toBeGreaterThan(0);
    expect(surfaceFor('some_unknown_thing', false).variation).toBe(1);
  });

  it('puts puddles only on wet and street surfaces, and anti-tiling only on organic sets', () => {
    expect(surfaceFor('asphalt_wet', false).puddles).toBe(1);
    expect(surfaceFor('concrete_wet', false).puddles).toBe(1);
    expect(surfaceFor('sand', false).puddles).toBe(0);
    expect(surfaceFor('brick', false).antiTile).toBe(0); // offset bricks would show seams
    expect(surfaceFor('wood_crate', false).antiTile).toBe(0);
    expect(surfaceFor('sand', false).antiTile).toBeGreaterThan(0);
  });

  it('injects into the vertex and fragment shaders at every hook', () => {
    const m = new THREE.MeshStandardMaterial();
    applySurface(m, surfaceFor('asphalt_wet', false));
    const s = compiled(m);
    expect(s.vertexShader).toContain('vSurfPos = (modelMatrix');
    expect(s.fragmentShader).toContain('#define SURF_PUDDLES');
    expect(s.fragmentShader).toContain('float surfPuddle = 0.0;');
    expect(s.fragmentShader).toContain('roughnessFactor = mix(roughnessFactor, 0.04, surfPuddle);');
    expect(s.fragmentShader).toContain('normal = normalize(mix(normal, nonPerturbedNormal');
    expect(s.uniforms.surfParams).toBeDefined();
    expect(s.uniforms.surfPatches).toBeDefined();
    expect(m.customProgramCacheKey()).toBe('surface+puddles');
  });

  it('is applied once, and dry materials share one program', () => {
    const m = new THREE.MeshStandardMaterial();
    applySurface(m, surfaceFor('brick', false));
    const first = m.onBeforeCompile;
    applySurface(m, surfaceFor('asphalt_wet', false));
    expect(m.onBeforeCompile).toBe(first);
    expect(compiled(m).fragmentShader).not.toContain('#define SURF_PUDDLES');
    expect(m.customProgramCacheKey()).toBe('surface');
  });

  it('is on every library material except the flat-by-design ones', () => {
    const lib = new MaterialLibrary({ loadManifest: async () => null });
    expect(lib.get('brick').userData.surface).toBeDefined();
    expect(lib.get('storefront_glass').userData.surface).toBeUndefined();
    lib.dispose();
  });
});
