import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { maps } from '@game/shared';
import type { ArtManifest } from './assets';
import {
  ENV_LOOKS,
  elevationOf,
  envLookFor,
  fitSunShadow,
  skyWarp,
  warpElevation,
  warpEquirectRows,
} from './environment';

import manifestJson from '../../public/assets/manifest.json';

const manifest = manifestJson as unknown as ArtManifest;
const DEG = Math.PI / 180;

describe('environment looks', () => {
  it('gives each environment its own mood, and unknown ids the clear-day default', () => {
    expect(envLookFor('nope')).toBe(ENV_LOOKS.desert_noon);
    const overcast = envLookFor('overcast_city');
    const sunset = envLookFor('harbor_sunset');
    // Overcast: no visible sun, more fill light, softer shadows, nothing to line up.
    expect(overcast.sunDisc).toBe(0);
    expect(overcast.matchSunElevation).toBe(false);
    expect(overcast.hemi).toBeGreaterThan(ENV_LOOKS.desert_noon!.hemi);
    expect(overcast.shadowRadius).toBeGreaterThan(ENV_LOOKS.desert_noon!.shadowRadius);
    // Sunset: a warm sun (more red than blue).
    const c = new THREE.Color(sunset.sunColor);
    expect(c.r).toBeGreaterThan(c.b * 2);
    expect(ENV_LOOKS.desert_noon!.matchSunElevation).toBe(true);
  });
});

describe('sky warp (HDRI sun elevation -> map sun elevation)', () => {
  it('puts the desert HDRI sun exactly at the desert map sun', () => {
    const env = maps['desert-outpost'].environment;
    const mapEl = elevationOf(env.sun.dir.map((v) => -v));
    const hdriEl = elevationOf(manifest.env[env.hdri]!.sunDir);
    // The mismatch D97 recorded: about 67° on the map, 47° in the image.
    expect(mapEl / DEG).toBeCloseTo(66.7, 0);
    expect(hdriEl / DEG).toBeCloseTo(46.6, 0);
    const w = skyWarp(mapEl, hdriEl);
    expect(warpElevation(mapEl, w)).toBeCloseTo(hdriEl, 9);
  });

  it('brings the harbor HDRI sun onto, or within a few degrees of, the Drydock map sun', () => {
    expect(ENV_LOOKS.harbor_sunset!.matchSunElevation).toBe(true);
    const env = maps.drydock.environment;
    expect(env.hdri).toBe('harbor_sunset');
    const mapEl = elevationOf(env.sun.dir.map((v) => -v));
    const hdriEl = elevationOf(manifest.env[env.hdri]!.sunDir);
    expect(hdriEl / DEG).toBeCloseTo(10.1, 0);
    // Exact for a map sun up to twice the image's elevation (20.2°); the stretch limit covers the rest of
    // the way to within 7° for the sun as first authored (26.7°).
    const w = skyWarp(mapEl, hdriEl);
    const shownAt = (hdriEl * w.view) / w.image; // view elevation where the image's sun appears
    expect(shownAt).toBeLessThanOrEqual(mapEl + 1e-9);
    expect((mapEl - shownAt) / DEG).toBeLessThan(7);
    const exact = skyWarp(20 * DEG, hdriEl);
    expect(warpElevation(20 * DEG, exact)).toBeCloseTo(hdriEl, 9);
  });

  it('keeps the horizon, the zenith and everything below the horizon in place, and never folds', () => {
    for (const [m, h] of [
      [67, 47],
      [47, 67],
      [15, 4],
      [8, 30],
      [89.9, 1],
      [0.1, 80],
    ] as const) {
      const w = skyWarp(m * DEG, h * DEG);
      expect(warpElevation(0, w)).toBe(0);
      expect(warpElevation(-0.4, w)).toBe(-0.4);
      expect(warpElevation(Math.PI / 2, w)).toBeCloseTo(Math.PI / 2, 9);
      let prev = 0;
      for (let e = 0.5; e <= 90; e += 0.5) {
        const s = warpElevation(e * DEG, w);
        const slope = (s - prev) / (0.5 * DEG);
        expect(slope).toBeGreaterThan(0.5 - 1e-6);
        expect(slope).toBeLessThan(2 + 1e-6);
        prev = s;
      }
    }
  });

  it('moves the sun only part of the way when the two are too far apart to stretch cleanly', () => {
    const w = skyWarp(20 * DEG, 4 * DEG);
    expect(w.image / DEG).toBeCloseTo(10, 6); // limited to a 2x stretch
    expect(skyWarp(30 * DEG, 30 * DEG)).toEqual({ view: 30 * DEG, image: 30 * DEG });
  });

  it('resamples equirect rows the same way, for the image-based light', () => {
    // 1 px wide, 180 rows (1° each, row 0 = top), one channel; a bright row at 47° elevation.
    const H = 180;
    const rowOf = (el: number) => Math.round(H / 2 - el - 0.5);
    const src = new Float32Array(H);
    src[rowOf(47)] = 100;
    for (let r = H / 2; r < H; r++) src[r] = r; // ground: must not move
    const out = warpEquirectRows(src, 1, H, skyWarp(67 * DEG, 47 * DEG));
    let peak = 0;
    for (let r = 0; r < H / 2; r++) if (out[r]! > out[peak]!) peak = r;
    expect(peak).toBe(rowOf(67));
    for (let r = H / 2; r < H; r++) expect(out[r]).toBe(r);
    expect(src[rowOf(47)]).toBe(100); // input untouched

    // Half-float data goes through decode/encode.
    const half = new Uint16Array(H);
    half[rowOf(47)] = THREE.DataUtils.toHalfFloat(8);
    const out16 = warpEquirectRows(
      half,
      1,
      H,
      skyWarp(67 * DEG, 47 * DEG),
      THREE.DataUtils.fromHalfFloat,
      THREE.DataUtils.toHalfFloat,
    );
    expect(THREE.DataUtils.fromHalfFloat(out16[rowOf(67)]!)).toBeGreaterThan(4);
    expect(out16[rowOf(47)]).toBe(0);
  });
});

describe('fitSunShadow', () => {
  const box = new THREE.Box3(new THREE.Vector3(-28, -1.5, -35), new THREE.Vector3(28, 12, 35));

  for (const dir of [
    [-0.4, -1, -0.3],
    [0, -1, 0],
    [0.7, -0.3, 0.1],
  ] as const) {
    it(`contains every AABB corner for sun dir ${dir.join(',')}`, () => {
      const d = new THREE.Vector3(...dir);
      const fit = fitSunShadow(box, d, 0);
      const cam = new THREE.OrthographicCamera(
        fit.left,
        fit.right,
        fit.top,
        fit.bottom,
        fit.near,
        fit.far,
      );
      cam.position.copy(fit.position);
      if (Math.abs(d.clone().normalize().y) > 0.99) cam.up.set(0, 0, 1); // same up as fitSunShadow
      cam.lookAt(fit.target);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      // Light shines along `dir`.
      const look = cam.getWorldDirection(new THREE.Vector3());
      expect(look.dot(d.clone().normalize())).toBeCloseTo(1);
      const p = new THREE.Vector3();
      for (let i = 0; i < 8; i++) {
        p.set(
          i & 1 ? box.max.x : box.min.x,
          i & 2 ? box.max.y : box.min.y,
          i & 4 ? box.max.z : box.min.z,
        );
        p.project(cam);
        for (const v of [p.x, p.y, p.z]) {
          expect(v).toBeGreaterThanOrEqual(-1 - 1e-6);
          expect(v).toBeLessThanOrEqual(1 + 1e-6);
        }
      }
    });
  }

  it('is tighter than a bounding sphere', () => {
    const fit = fitSunShadow(box, new THREE.Vector3(0, -1, 0), 0);
    const area = (fit.right - fit.left) * (fit.top - fit.bottom);
    const r = box.getSize(new THREE.Vector3()).length() / 2;
    expect(area).toBeLessThan((2 * r) ** 2 * 0.6);
    expect(area).toBeCloseTo(56 * 70, 0);
  });
});
