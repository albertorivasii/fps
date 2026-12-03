// Track I: the art pass's pure logic, plus a check that the built assets cover what the maps use.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { maps } from '@game/shared';
import type { MapData } from '@game/shared';
import type { ArtManifest, AssetFile } from './assets';
import { resFor, skyYaw } from './assets';
import { ENV_LOOKS, envLookFor } from './environment';
import {
  FLAT_BY_DESIGN,
  MATERIAL_SPECS,
  MaterialLibrary,
  TEXTURED,
  specFor,
  texturedFor,
} from './materials';
import { pickMove } from './players';

import manifestJson from '../../public/assets/manifest.json';

const manifest = manifestJson as unknown as ArtManifest;
/** Built asset files, keyed by path relative to public/assets. */
const builtFiles = new Set(
  Object.keys(import.meta.glob('../../public/assets/**/*.{ktx2,hdr,glb}')).map((k) =>
    k.replace('../../public/assets/', ''),
  ),
);

// Material ids agreed with the map tracks (session 3).
const DOWNTOWN = [
  'asphalt',
  'asphalt_wet',
  'sidewalk',
  'brick',
  'storefront_glass',
  'metal',
  'plaster',
  'taxi_yellow',
  'barrier_orange',
];
const DRYDOCK = [
  'concrete_wet',
  'container_red',
  'container_blue',
  'container_green',
  'container_yellow',
  'ship_hull',
  'steel_grating',
];
const SHARED = ['concrete', 'rusted_metal', 'wood', 'wood_crate'];

const materialsOf = (m: MapData): Set<string> =>
  new Set([...m.brushes.map((b) => b.material), ...m.ramps.map((r) => r.material)]);

const luma = (hex: string): number => {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
};

/** A material is intentional when its texture set is built at both sizes, or it is flat on purpose. */
function expectIntentional(name: string): void {
  if (FLAT_BY_DESIGN.has(name)) {
    expect(MATERIAL_SPECS[name], `${name} is flat by design but has no spec`).toBeDefined();
    return;
  }
  const spec = texturedFor(name);
  expect(spec, `no texture set for material ${name}`).toBeDefined();
  const set = manifest.materials[spec!.set];
  expect(set, `texture set ${spec!.set} not built`).toBeDefined();
  for (const res of ['1k', '2k'] as const) {
    for (const f of Object.values(set!.files[res])) {
      expect(builtFiles.has(f.path), `${f.path} missing`).toBe(true);
    }
  }
}

describe('sky rotation', () => {
  it('turns the HDRI sun to the map sun bearing (three rotates azimuth atan2(z, x) by -yaw)', () => {
    const hdriSun = [0.5342, 0.7264, 0.4325];
    const toSun = new THREE.Vector3(0.35, 1, 0.25).normalize();
    const yaw = skyYaw(hdriSun, toSun);
    // three samples the image along R_y(-yaw) * viewDir, so a feature f shows up at R_y(yaw) * f.
    const d = new THREE.Vector3(...hdriSun).applyEuler(new THREE.Euler(0, yaw, 0));
    const visibleAz = Math.atan2(d.z, d.x);
    expect(visibleAz).toBeCloseTo(Math.atan2(toSun.z, toSun.x), 6);
  });
});

describe('avatar locomotion clips', () => {
  it('idles when still and picks run, walk, back and strafes relative to facing', () => {
    expect(pickMove(0, 0, 0).move).toBe('idle');
    expect(pickMove(0, -5.5, 0).move).toBe('run'); // yaw 0 faces -z
    expect(pickMove(0, -2, 0).move).toBe('walk');
    expect(pickMove(0, 5, 0).move).toBe('back');
    expect(pickMove(5, 0, 0).move).toBe('right');
    expect(pickMove(-5, 0, 0).move).toBe('left');
    // Facing +x (yaw -90°): moving +x is forward.
    expect(pickMove(5.5, 0, -Math.PI / 2).move).toBe('run');
  });
});

describe('built assets', () => {
  it('textures every material the maps use, at both preset sizes', () => {
    for (const m of Object.values(maps)) {
      for (const name of materialsOf(m)) expectIntentional(name);
    }
  });

  it('has an intentional look for every agreed Downtown and Drydock material id', () => {
    for (const name of [...DOWNTOWN, ...DRYDOCK, ...SHARED]) {
      // An exact flat spec too: it shows while textures load, on the debug map, and if art is missing.
      expect(MATERIAL_SPECS[name], `no flat fallback for ${name}`).toBeDefined();
      expectIntentional(name);
    }
    // Variants of a shared set must not look the same as their base.
    expect(TEXTURED.asphalt_wet!.roughness).toBeLessThan(TEXTURED.asphalt!.roughness! * 0.5);
    expect(TEXTURED.concrete_wet!.roughness).toBeLessThan(
      (TEXTURED.concrete!.roughness ?? 1) * 0.5,
    );
    expect(luma(TEXTURED.asphalt_wet!.tint!)).toBeLessThan(luma(TEXTURED.asphalt!.tint!));
    expect(luma(TEXTURED.concrete_wet!.tint!)).toBeLessThan(1);
    const paints = ['red', 'blue', 'green', 'yellow'].map((c) => TEXTURED[`container_${c}`]!);
    expect(new Set(paints.map((p) => p.set)).size).toBe(1);
    expect(new Set(paints.map((p) => p.tint)).size).toBe(4);
    // Glass is an opaque mirror-like surface: nothing for the renderer to sort.
    const glass = specFor('storefront_glass');
    expect(glass.roughness).toBeLessThan(0.15);
    expect(glass.metalness).toBeGreaterThan(0.8);
    const m = new MaterialLibrary().get('storefront_glass');
    expect(m.transparent).toBe(false);
  });

  it('has every file the manifest names on disk', () => {
    const files: AssetFile[] = [];
    for (const m of Object.values(manifest.materials))
      for (const res of ['1k', '2k'] as const) files.push(...Object.values(m.files[res]));
    for (const e of Object.values(manifest.env)) files.push(e.ibl, e.sky);
    for (const m of Object.values(manifest.models)) files.push(m.file);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(builtFiles.has(f.path), `${f.path} missing`).toBe(true);
      expect(f.bytes).toBeGreaterThan(0);
    }
    // And nothing built is left out of the manifest (it would ship without ever loading).
    const named = new Set(files.map((f) => f.path));
    for (const f of builtFiles) expect(named.has(f), `${f} is not in the manifest`).toBe(true);
  });

  it('has an HDRI and a look for every environment, and one for every map', () => {
    for (const id of ['desert_noon', 'overcast_city', 'harbor_sunset']) {
      expect(manifest.env[id], `environment ${id} not built`).toBeDefined();
      expect(ENV_LOOKS[id], `no look for environment ${id}`).toBeDefined();
      expect(envLookFor(id)).toBe(ENV_LOOKS[id]);
      const len = Math.hypot(...manifest.env[id]!.sunDir);
      expect(len).toBeCloseTo(1, 2);
    }
    for (const m of Object.values(maps)) {
      if (m.id === 'test-box') continue;
      expect(manifest.env[m.environment.hdri], `${m.id}: ${m.environment.hdri}`).toBeDefined();
      expect(ENV_LOOKS[m.environment.hdri], `${m.id}: ${m.environment.hdri}`).toBeDefined();
    }
  });

  it('has the soldier with its clips, and all four guns', () => {
    const soldier = manifest.models.soldier!;
    for (const clip of ['Idle_Gun', 'Walk', 'Run', 'Run_Back', 'Run_Left', 'Run_Right', 'Death']) {
      expect(soldier.animations).toContain(clip);
    }
    for (const gun of ['sniper', 'ar', 'smg', 'pistol']) {
      expect(manifest.models[gun]?.kind).toBe('weapon');
    }
  });

  it('stays inside the doc 12 per-map budget (≤ 25 MB for one preset)', () => {
    // A map downloads only the texture sets its materials use, its own environment, and the models.
    const MB = 1024 * 1024;
    const total = (names: Iterable<string>, envId: string, res: '1k' | '2k') => {
      const sets = new Set<string>();
      for (const name of names) {
        const spec = texturedFor(name);
        if (spec) sets.add(spec.set);
      }
      let n = 0;
      for (const s of sets)
        for (const f of Object.values(manifest.materials[s]!.files[res])) n += f.bytes;
      const e = manifest.env[envId];
      if (e) n += e.ibl.bytes + e.sky.bytes;
      for (const m of Object.values(manifest.models)) n += m.file.bytes;
      return n;
    };
    const cases: [string, Iterable<string>, string][] = Object.values(maps).map((m) => [
      m.id,
      materialsOf(m),
      m.environment.hdri,
    ]);
    // The full agreed palettes, so the budget holds whichever of these ids the map JSON ends up using.
    cases.push(['downtown palette', [...DOWNTOWN, ...SHARED], 'overcast_city']);
    cases.push(['drydock palette', [...DRYDOCK, ...SHARED], 'harbor_sunset']);
    for (const [id, names, envId] of cases) {
      const big = total(names, envId, resFor(2048));
      expect(big, `${id} at 2k`).toBeLessThan(25 * MB);
      expect(total(names, envId, resFor(1024)), `${id} at 1k`).toBeLessThan(big);
    }
  });
});
