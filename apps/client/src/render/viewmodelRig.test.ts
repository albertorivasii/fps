// Projects every weapon's real model, sights and arms through the viewmodel camera. Guards the ADS bug
// where the stock filled the screen: aimed, the sights must sit on the screen center with nothing above
// them, and the stock must be out of view. No WebGL: triangles are clipped and projected by hand.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { WEAPON_IDS, WEAPONS } from '@game/shared';
import type { WeaponId, WeaponStats } from '@game/shared';
import { easeAds } from './fpCamera';
import { Viewmodel } from './viewmodel';
import { SHOTGUN_BARRELS_NAME, SHOTGUN_OPEN_RAD, buildShotgunModel } from './shotgunModel';
import { buildRocketModel } from './rocketModel';
import { buildFlamethrowerModel } from './flamethrowerModel';
import { buildRevolverModel } from './revolverModel';
import {
  VIEWMODEL_NEAR,
  VIEWMODEL_VFOV,
  WEAPON_RIGS,
  buildArms,
  buildSights,
  makeRigMaterials,
  restPose,
} from './viewmodelRig';

const ASPECT = 16 / 9;
/** NDC y = Y * F / depth; NDC x = X * F / ASPECT / depth. */
const F = 1 / Math.tan((VIEWMODEL_VFOV * Math.PI) / 360);

type Part = 'gun' | 'sights' | 'arms';
interface Tri {
  /** Camera-space corners (the camera sits at the origin looking down -z). */
  p: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  part: Part;
  material: string;
  mesh: string;
  /** Largest gun-space z of the corners (how far back the triangle reaches). */
  maxGunZ: number;
}
/** A screen point: NDC x and y, plus depth in meters in front of the camera. */
type Ndc = [number, number, number];

const models = new Map<WeaponId, THREE.Object3D>();

beforeAll(async () => {
  // The client project has no Node types, so the fs import is typed by hand.
  const fs = 'node:fs';
  const { readFileSync } = (await import(/* @vite-ignore */ fs)) as {
    readFileSync(path: URL): Uint8Array;
  };
  for (const id of WEAPON_IDS) {
    if (id === 'shotgun') {
      models.set(id, buildShotgunModel()); // procedural: no GLB
      continue;
    }
    if (id === 'rocket') {
      models.set(id, buildRocketModel()); // procedural: no GLB
      continue;
    }
    if (id === 'revolver') {
      models.set(id, buildRevolverModel()); // procedural: no GLB
      continue;
    }
    if (id === 'flamethrower') {
      models.set(id, buildFlamethrowerModel()); // procedural: no GLB
      continue;
    }
    const buf = readFileSync(
      new URL(`../../public/assets/models/weapons/${id}.glb`, import.meta.url),
    );
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(ab, '');
    models.set(id, gltf.scene);
  }
});

/** The same rig the game draws, at rest for an eased ADS amount. */
function buildRig(id: WeaponId, ads: number): THREE.Group {
  const mats = makeRigMaterials();
  const gun = new THREE.Group();
  const model = models.get(id)!.clone();
  model.name = 'gun';
  gun.add(model);
  const sights = buildSights(id, mats);
  if (sights) gun.add(sights);
  gun.add(buildArms(id, mats));
  restPose(id, ads, gun);
  gun.updateMatrixWorld(true);
  return gun;
}

function triangles(gun: THREE.Object3D): Tri[] {
  const out: Tri[] = [];
  const inv = new THREE.Matrix4().copy(gun.matrixWorld).invert();
  const visit = (o: THREE.Object3D, part: Part): void => {
    const here: Part = o.name === 'sights' ? 'sights' : o.name === 'arms' ? 'arms' : part;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      const pos = mesh.geometry.getAttribute('position');
      const index = mesh.geometry.getIndex();
      const count = index ? index.count : pos.count;
      for (let i = 0; i < count; i += 3) {
        const p = [0, 1, 2].map((k) =>
          new THREE.Vector3()
            .fromBufferAttribute(pos, index ? index.getX(i + k) : i + k)
            .applyMatrix4(mesh.matrixWorld),
        ) as Tri['p'];
        out.push({
          p,
          part: here,
          material: (mesh.material as THREE.Material).name,
          mesh: mesh.name,
          maxGunZ: Math.max(...p.map((q) => q.clone().applyMatrix4(inv).z)),
        });
      }
    }
    for (const c of o.children) visit(c, here);
  };
  visit(gun, 'gun');
  return out;
}

/** The part of a triangle in front of the near plane, projected. Empty when it's all behind. */
function project(t: Tri): Ndc[] {
  const out: Ndc[] = [];
  const push = (q: THREE.Vector3): void => {
    out.push([(q.x * F) / ASPECT / -q.z, (q.y * F) / -q.z, -q.z]);
  };
  for (let k = 0; k < 3; k++) {
    const a = t.p[k]!;
    const b = t.p[(k + 1) % 3]!;
    const aIn = a.z < -VIEWMODEL_NEAR;
    const bIn = b.z < -VIEWMODEL_NEAR;
    if (aIn) push(a);
    if (aIn !== bIn) push(a.clone().lerp(b, (-VIEWMODEL_NEAR - a.z) / (b.z - a.z)));
  }
  return out;
}

/** Where the near plane cuts a triangle (the edge the player would see as a hole), projected. */
function nearCut(t: Tri): Ndc[] {
  const out: Ndc[] = [];
  for (let k = 0; k < 3; k++) {
    const a = t.p[k]!;
    const b = t.p[(k + 1) % 3]!;
    if (a.z < -VIEWMODEL_NEAR === b.z < -VIEWMODEL_NEAR) continue;
    const q = a.clone().lerp(b, (-VIEWMODEL_NEAR - a.z) / (b.z - a.z));
    out.push([(q.x * F) / ASPECT / VIEWMODEL_NEAR, (q.y * F) / VIEWMODEL_NEAR, VIEWMODEL_NEAR]);
  }
  return out;
}

/** Does a projected convex polygon (or segment) overlap the screen? Separating axes vs the NDC square. */
function onScreen(poly: Ndc[]): boolean {
  if (poly.length < 2) return false;
  if (poly.every((p) => p[0] > 1) || poly.every((p) => p[0] < -1)) return false;
  if (poly.every((p) => p[1] > 1) || poly.every((p) => p[1] < -1)) return false;
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const nx = b[1] - a[1];
    const ny = a[0] - b[0];
    const side = (x: number, y: number): number => (x - a[0]) * nx + (y - a[1]) * ny;
    const polySide = poly.map((p) => side(p[0], p[1]));
    const cornerSide = corners.map((c) => side(c[0], c[1]));
    const eps = 1e-12;
    if (
      (polySide.every((s) => s <= eps) && cornerSide.every((s) => s > eps)) ||
      (polySide.every((s) => s >= -eps) && cornerSide.every((s) => s < -eps))
    ) {
      return false;
    }
  }
  return true;
}

/** The nearest triangle drawn at an NDC point, or null when the world shows through. */
function hit(tris: Tri[], x: number, y: number): { tri: Tri; depth: number } | null {
  let best: { tri: Tri; depth: number } | null = null;
  for (const tri of tris) {
    const poly = project(tri);
    for (let k = 1; k + 1 < poly.length; k++) {
      const [a, b, c] = [poly[0]!, poly[k]!, poly[k + 1]!];
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(area) < 1e-14) continue;
      const wa = ((b[0] - x) * (c[1] - y) - (c[0] - x) * (b[1] - y)) / area;
      const wb = ((c[0] - x) * (a[1] - y) - (a[0] - x) * (c[1] - y)) / area;
      const wc = 1 - wa - wb;
      if (wa < 0 || wb < 0 || wc < 0) continue;
      const depth = 1 / (wa / a[2] + wb / b[2] + wc / c[2]);
      if (!best || depth < best.depth) best = { tri, depth };
    }
  }
  return best;
}

/** NDC of a gun-space point for a posed gun. */
function ndcOf(gun: THREE.Object3D, x: number, y: number, z: number): Ndc {
  const q = new THREE.Vector3(x, y, z).applyMatrix4(gun.matrixWorld);
  return [(q.x * F) / ASPECT / -q.z, (q.y * F) / -q.z, -q.z];
}

/** Guns that can aim (s17: the Revolver can't, so it never leaves the hip pose). */
const AIMED: WeaponId[] = WEAPON_IDS.filter((id) => !(WEAPONS[id] as WeaponStats).noAds);
const IRON: WeaponId[] = AIMED.filter((id) => !WEAPONS[id].scopeOverlay);
const ADS_STEPS = [0, 0.25, 0.5, 0.75, 1];
/** A gun that can't aim is only ever drawn at the hip. */
const adsSteps = (id: WeaponId): number[] => (AIMED.includes(id) ? ADS_STEPS : [0]);

describe('viewmodel ADS pose', () => {
  it.each(AIMED)('%s: the sight line is the camera axis', (id) => {
    const rig = WEAPON_RIGS[id];
    const gun = buildRig(id, 1);
    for (const z of [rig.rearZ, rig.frontZ]) {
      const [x, y, depth] = ndcOf(gun, 0, rig.sightY, z);
      expect(Math.abs(x)).toBeLessThan(1e-9);
      expect(Math.abs(y)).toBeLessThan(1e-9);
      expect(depth).toBeGreaterThan(0.04); // the rear sight is not in the player's eye
    }
  });

  it.each(IRON)('%s: nothing rises above the sight line, so the target stays visible', (id) => {
    const tris = triangles(buildRig(id, 1));
    let top = -Infinity;
    for (const t of tris) for (const p of project(t)) top = Math.max(top, p[1]);
    // 0.012 NDC is 6 px at 1080p: at most the tip of a sight.
    expect(top).toBeLessThan(0.012);
    // And the view just above the center, out to the sides, is clear.
    for (const x of [-0.6, -0.3, -0.1, 0, 0.1, 0.3, 0.6]) {
      expect(hit(tris, x, 0.02)).toBeNull();
    }
  });

  it.each(IRON)('%s: the front sight shows at the screen center through the rear sight', (id) => {
    const rig = WEAPON_RIGS[id];
    const tris = triangles(buildRig(id, 1));
    const frontDepth = rig.eyeZ - rig.frontZ;
    // Just under the center: the top of the front post, not the back of the rear sight or a stock.
    const h = hit(tris, 0, -0.002 * (F / frontDepth) * 1.0);
    expect(h).not.toBeNull();
    expect(Math.abs(h!.depth - frontDepth)).toBeLessThan(0.03);
  });

  it.each(IRON.filter((id) => WEAPON_RIGS[id].sights))(
    '%s: the rear notch frames the front post',
    (id) => {
      const rig = WEAPON_RIGS[id];
      const s = rig.sights!;
      const tris = triangles(buildRig(id, 1));
      const rearDepth = rig.eyeZ - rig.rearZ;
      const frontDepth = rig.eyeZ - rig.frontZ;
      const yEar = (-0.002 * F) / rearDepth;
      for (const side of [-1, 1]) {
        // Each ear of the rear sight is drawn (nothing nearer hides it)...
        const xEar = (side * (s.notchW / 2 + s.earW / 2) * F) / ASPECT / rearDepth;
        const ear = hit(tris, xEar, yEar);
        expect(ear?.tri.part).toBe('sights');
        expect(Math.abs(ear!.depth - rearDepth)).toBeLessThan(0.01);
        // ...and there is daylight in the notch between the ear and the post.
        const postEdge = ((s.postW / 2) * F) / ASPECT / frontDepth;
        const notchEdge = ((s.notchW / 2) * F) / ASPECT / rearDepth;
        expect(notchEdge).toBeGreaterThan(postEdge * 2);
        expect(hit(tris, (side * (postEdge + notchEdge)) / 2, yEar)).toBeNull();
      }
    },
  );

  it('sniper: the scope is centered and fills the middle of the view before the overlay', () => {
    const tris = triangles(buildRig('sniper', 1));
    const glass = tris.filter((t) => t.material === 'Glass');
    expect(glass.length).toBeGreaterThan(0);
    const center = hit(tris, 0, 0);
    expect(center?.tri.material).toBe('Glass');
    // The eyepiece is the nearest lens: its rim is centered on the screen.
    const rig = WEAPON_RIGS.sniper;
    const rear = glass
      .flatMap((t) => project(t))
      .filter((p) => Math.abs(p[2] - (rig.eyeZ - rig.rearZ)) < 0.01);
    const ys = rear.map((p) => p[1]);
    const xs = rear.map((p) => p[0]);
    expect(Math.abs(Math.max(...ys) + Math.min(...ys))).toBeLessThan(0.02);
    expect(Math.abs(Math.max(...xs) + Math.min(...xs))).toBeLessThan(0.02);
    expect(Math.max(...ys)).toBeGreaterThan(0.3);
  });

  it.each(AIMED)('%s: no stock in view when aimed', (id) => {
    const rig = WEAPON_RIGS[id];
    const tris = triangles(buildRig(id, 1)).filter(
      (t) => t.part === 'gun' && t.maxGunZ > rig.stockZ,
    );
    if (WEAPON_RIGS[id].stockZ !== Infinity) expect(tris.length).toBeGreaterThan(0);
    for (const t of tris) expect(onScreen(project(t))).toBe(false);
  });

  // Guards the Super Shotgun bug where the back of the receiver, a few centimeters from the eye, was a
  // black block a third of the screen wide from the crosshair to the bottom edge. Aimed, a gun is a
  // narrow wedge under the screen center: bounded in width on every row, and in total area.
  it.each(IRON)('%s: aimed, the gun is a narrow wedge below the center', (id) => {
    const all = triangles(buildRig(id, 1));
    const gun = all.filter((t) => t.part !== 'arms');
    const STEP = 0.02;
    for (let y = -0.05; y > -1; y -= 0.05) {
      let half = 0;
      for (let x = 0; x <= 0.6; x += STEP) {
        if (hit(gun, x, y) || hit(gun, -x, y)) half = x + STEP;
      }
      // 0.17 of the half width just under the crosshair, 0.27 anywhere (the AR and SMG reach 0.25).
      expect(half, `${id} row ${y.toFixed(2)}`).toBeLessThanOrEqual(y > -0.3 ? 0.17 : 0.27);
    }
    // Gun, sights and arms together cover a small share of the screen.
    const W = 48;
    const H = 27;
    let covered = 0;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        if (hit(all, ((i + 0.5) / W) * 2 - 1, 1 - ((j + 0.5) / H) * 2)) covered++;
      }
    }
    expect(covered / (W * H)).toBeLessThan(0.15);
  });

  it('the old shared pose would fail these checks (the bug this guards against)', () => {
    // Before: every gun at (0, -0.07, -0.36) with the model pushed 0.12 m forward.
    const gun = buildRig('ar', 1);
    gun.position.set(0, -0.07, -0.36 - 0.12);
    gun.updateMatrixWorld(true);
    const tris = triangles(gun);
    const stock = tris.filter((t) => t.part === 'gun' && t.maxGunZ > WEAPON_RIGS.ar.stockZ);
    expect(stock.some((t) => onScreen(project(t)))).toBe(true);
    expect(hit(tris, 0, 0.02)).not.toBeNull();
  });
});

describe('viewmodel arms', () => {
  it.each(WEAPON_IDS)('%s: nothing is cut by the near plane on screen, hip to aimed', (id) => {
    for (const ads of adsSteps(id)) {
      for (const t of triangles(buildRig(id, easeAds(ads)))) {
        expect(onScreen(nearCut(t)), `${t.part} ${t.mesh} at ads ${ads}`).toBe(false);
      }
    }
  });

  it.each(WEAPON_IDS)('%s: the open elbow ends of the sleeves stay out of view', (id) => {
    for (const ads of adsSteps(id)) {
      const gun = buildRig(id, easeAds(ads));
      const sleeves: THREE.Mesh[] = [];
      gun.traverse((o) => {
        if (o.name === 'sleeve') sleeves.push(o as THREE.Mesh);
      });
      expect(sleeves).toHaveLength(WEAPON_RIGS[id].left ? 2 : 1); // the Revolver is one-handed
      for (const sleeve of sleeves) {
        const pos = sleeve.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          if (pos.getY(i) <= 0) continue; // the wrist end
          const q = new THREE.Vector3()
            .fromBufferAttribute(pos, i)
            .applyMatrix4(sleeve.matrixWorld);
          const behind = q.z >= -VIEWMODEL_NEAR;
          const x = (q.x * F) / ASPECT / -q.z;
          const y = (q.y * F) / -q.z;
          expect(behind || Math.abs(x) > 1 || Math.abs(y) > 1, `${id} ads ${ads}`).toBe(true);
        }
      }
    }
  });

  it.each(WEAPON_IDS)('%s: at the hip the gun and the support hand are on screen', (id) => {
    const rig = WEAPON_RIGS[id];
    const gun = buildRig(id, 0);
    const tris = triangles(gun);
    expect(tris.some((t) => t.part === 'gun' && onScreen(project(t)))).toBe(true);
    // One-handed guns (the Revolver) have no support hand.
    if (rig.left) {
      const [x, y] = ndcOf(gun, ...rig.left.pos);
      expect(Math.abs(x)).toBeLessThan(1);
      expect(Math.abs(y)).toBeLessThan(1);
    }
    // The hip gun leaves the center of the screen clear.
    expect(hit(tris, 0, 0)).toBeNull();
  });
});

describe('one-handed Revolver (s23)', () => {
  it('has a right arm only; every other gun keeps both', () => {
    for (const id of WEAPON_IDS) {
      const arms = buildArms(id, makeRigMaterials());
      expect(arms.getObjectByName('arm-right'), id).toBeDefined();
      expect(arms.getObjectByName('arm-left') !== undefined, id).toBe(id !== 'revolver');
    }
  });
});

describe('Viewmodel.update', () => {
  const still = { speed: 0, grounded: true, sprinting: false, time: 0 };
  const sun = new THREE.Vector3(0, -1, 0);

  it.each(AIMED)('%s: fully aimed and still, the gun rests on the ADS pose', (id) => {
    const vm = new Viewmodel();
    vm.attachModel(id, models.get(id)!.clone());
    vm.update({ ...still, weapon: id, adsT: 1 }, sun, 1 / 60);
    const rig = WEAPON_RIGS[id];
    const g = vm.gunGroup(id);
    expect(g.position.x).toBeCloseTo(0, 6);
    expect(g.position.y).toBeCloseTo(-rig.sightY, 6);
    expect(g.position.z).toBeCloseTo(-rig.eyeZ, 6);
    expect(Math.abs(g.rotation.x) + Math.abs(g.rotation.y) + Math.abs(g.rotation.z)).toBeLessThan(
      1e-6,
    );
    // D84: the scope overlay replaces the sniper's viewmodel.
    expect(g.visible).toBe(!WEAPONS[id].scopeOverlay);
  });

  it('sniper: the scope is already on the eye in the last frame before the overlay', () => {
    const vm = new Viewmodel();
    vm.attachModel('sniper', models.get('sniper')!.clone());
    vm.update({ ...still, weapon: 'sniper', adsT: 0.85 }, sun, 1 / 60);
    const g = vm.gunGroup('sniper');
    expect(g.visible).toBe(true);
    expect(
      g.position.distanceTo(
        new THREE.Vector3(0, -WEAPON_RIGS.sniper.sightY, -WEAPON_RIGS.sniper.eyeZ),
      ),
    ).toBeLessThan(1e-6);
    vm.update({ ...still, weapon: 'sniper', adsT: 0.86 }, sun, 1 / 60);
    expect(g.visible).toBe(false);
  });

  it('kicks back on a new shot and settles', () => {
    const vm = new Viewmodel();
    const s = { ...still, weapon: 'ar' as const, adsT: 0, shotIndex: 0 };
    vm.update(s, sun, 1 / 60);
    const rest = vm.gunGroup('ar').position.z;
    vm.update({ ...s, shotIndex: 1 }, sun, 1 / 60);
    expect(vm.gunGroup('ar').position.z).toBeGreaterThan(rest + 0.005);
    for (let i = 0; i < 60; i++) vm.update({ ...s, shotIndex: 1 }, sun, 1 / 60);
    expect(vm.gunGroup('ar').position.z).toBeCloseTo(rest, 4);
  });

  it('shotgun: kicks harder than any other gun, and breaks open while it reloads', () => {
    for (const id of WEAPON_IDS) {
      if (id === 'shotgun') continue;
      expect(WEAPON_RIGS.shotgun.kickBack).toBeGreaterThan(WEAPON_RIGS[id].kickBack);
      expect(WEAPON_RIGS.shotgun.kickRise).toBeGreaterThan(WEAPON_RIGS[id].kickRise);
    }
    // The constructor already attached the procedural model (there is nothing to load).
    const vm = new Viewmodel();
    const g = vm.gunGroup('shotgun');
    const barrels = g.getObjectByName(SHOTGUN_BARRELS_NAME)!;
    expect(barrels).toBeDefined();
    // The support arm rides on the barrels; the trigger arm stays with the stock.
    expect(barrels.getObjectByName('arm-left')).toBeDefined();
    expect(barrels.getObjectByName('arm-right')).toBeUndefined();
    expect(g.getObjectByName('arm-right')).toBeDefined();
    const s = { ...still, weapon: 'shotgun' as const, adsT: 0, shotIndex: 0 };
    vm.update(s, sun, 1 / 60);
    expect(g.visible).toBe(true);
    expect(barrels.rotation.x).toBeCloseTo(0, 6);
    const muzzle = (): THREE.Vector3 => {
      g.updateMatrixWorld(true);
      return barrels.localToWorld(new THREE.Vector3(0, 0.026, -0.51));
    };
    const closed = muzzle();
    const rest = g.position.z;
    vm.update({ ...s, shotIndex: 1 }, sun, 1 / 60);
    expect(g.position.z).toBeGreaterThan(rest + 0.05);
    for (let i = 0; i < 45; i++) vm.update({ ...s, shotIndex: 1, reloading: true }, sun, 1 / 60);
    expect(barrels.rotation.x).toBeLessThan(-SHOTGUN_OPEN_RAD * 0.9);
    // Open, the muzzle hangs well below where it was.
    expect(muzzle().y).toBeLessThan(closed.y - 0.15);
    for (let i = 0; i < 60; i++) vm.update({ ...s, shotIndex: 1 }, sun, 1 / 60);
    expect(barrels.rotation.x).toBeCloseTo(0, 3);
    expect(muzzle().distanceTo(closed)).toBeLessThan(0.002);
  });

  it('raises a newly held gun from below, and dips for a reload', () => {
    const vm = new Viewmodel();
    const s = { ...still, weapon: 'ar' as const, adsT: 0 };
    vm.update(s, sun, 1 / 60);
    const arRest = vm.gunGroup('ar').position.y;
    vm.update({ ...s, weapon: 'pistol' }, sun, 1 / 60);
    expect(vm.gunGroup('ar').visible).toBe(false);
    const low = vm.gunGroup('pistol').position.y;
    for (let i = 0; i < 60; i++) vm.update({ ...s, weapon: 'pistol' }, sun, 1 / 60);
    expect(vm.gunGroup('pistol').position.y).toBeGreaterThan(low + 0.2);
    vm.update(s, sun, 1 / 60);
    for (let i = 0; i < 60; i++) vm.update({ ...s, reloading: true }, sun, 1 / 60);
    expect(vm.gunGroup('ar').position.y).toBeLessThan(arRest - 0.04);
  });

  it('revolver (s17, noAds): an aimed adsT still draws it on the hip pose', () => {
    expect(WEAPONS.revolver.noAds).toBe(true);
    const vm = new Viewmodel();
    vm.attachModel('revolver', models.get('revolver')!.clone());
    const hip = new THREE.Group();
    restPose('revolver', 0, hip);
    vm.update({ ...still, weapon: 'revolver', adsT: 1 }, sun, 1 / 60);
    const g = vm.gunGroup('revolver');
    expect(g.visible).toBe(true);
    expect(g.position.x).toBeCloseTo(hip.position.x, 6);
    expect(g.position.y).toBeCloseTo(hip.position.y, 6);
    expect(g.position.z).toBeCloseTo(hip.position.z, 6);
  });
});
