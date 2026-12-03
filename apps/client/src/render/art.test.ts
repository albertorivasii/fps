// Track I: the art pass's pure logic, plus a check that the built assets cover what the maps use.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { maps } from '@game/shared';
import type { ArtManifest } from './assets';
import { resFor, skyYaw } from './assets';
import { texturedFor } from './materials';
import { pickMove } from './players';

import manifestJson from '../../public/assets/manifest.json';

const manifest = manifestJson as unknown as ArtManifest;
/** Built asset files, keyed by path relative to public/assets. */
const builtFiles = new Set(
  Object.keys(import.meta.glob('../../public/assets/**/*.{ktx2,hdr,glb}')).map((k) =>
    k.replace('../../public/assets/', ''),
  ),
);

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
    const used = new Set<string>();
    for (const m of Object.values(maps)) for (const b of m.brushes) used.add(b.material);
    for (const name of used) {
      const spec = texturedFor(name);
      expect(spec, `no texture set for map material ${name}`).toBeDefined();
      const set = manifest.materials[spec!.set];
      expect(set, `texture set ${spec!.set} not built`).toBeDefined();
      for (const res of ['1k', '2k'] as const) {
        for (const f of Object.values(set!.files[res])) {
          expect(builtFiles.has(f.path), `${f.path} missing`).toBe(true);
        }
      }
    }
  });

  it('has the desert HDRI, the soldier with its clips, and all four guns', () => {
    expect(manifest.env[maps['desert-outpost'].environment.hdri]).toBeDefined();
    const soldier = manifest.models.soldier!;
    for (const clip of ['Idle_Gun', 'Walk', 'Run', 'Run_Back', 'Run_Left', 'Run_Right', 'Death']) {
      expect(soldier.animations).toContain(clip);
    }
    for (const gun of ['sniper', 'ar', 'smg', 'pistol']) {
      expect(manifest.models[gun]?.kind).toBe('weapon');
    }
  });

  it('stays inside the doc 12 map budget (≤ 25 MB for one preset)', () => {
    const MB = 1024 * 1024;
    const total = (res: '1k' | '2k') => {
      let n = 0;
      for (const m of Object.values(manifest.materials))
        for (const f of Object.values(m.files[res])) n += f.bytes;
      for (const e of Object.values(manifest.env)) n += e.ibl.bytes + e.sky.bytes;
      for (const m of Object.values(manifest.models)) n += m.file.bytes;
      return n;
    };
    expect(total(resFor(2048))).toBeLessThan(25 * MB);
    expect(total(resFor(1024))).toBeLessThan(total('2k'));
  });
});
