// Offline sandbox (`/?offline`): runs the shared sim (`stepPlayer`) locally at 60 Hz with no server,
// for M1 and for testing maps and movement. The Flamethrower pickup (s15) works here too, but its
// flames are only drawn and heard locally (there are no other players to burn).
import * as THREE from 'three';
import {
  Button,
  CLASS_IDS,
  DEG2RAD,
  FLAME,
  PICKUPS,
  HEALTH_PACK_BIT0,
  TICK_DT,
  WEAPON_IDS,
  WEAPONS,
  activeAmmo,
  clonePlayerState,
  createPlayerState,
  createWorld,
  currentSpreadDeg,
  disposePhysicsWorld,
  fullSpecialAmmo,
  giveSpecialAmmo,
  hasButton,
  heldWeapon,
  isFlaming,
  isJetting,
  isVaulting,
  raycastWorld,
  secToTicks,
  spawnPlayer,
  stepPlayer,
  v3,
  viewDir,
  weaponStats,
} from '@game/shared';
import type { ClassId, MapData, SecondaryId, WeaponId } from '@game/shared';
import { GameAudio, getAudioEngine } from '../../audio';
import { InputState, RecoilView, attachInput, createPointerLock } from '../../input';
import { setupEnvironment } from '../environment';
import { FirstPersonCamera, zoomLookScale } from '../fpCamera';
import { FpsCounter } from '../fpsCounter';
import { FlameEffects, defaultNozzle, ownStreamEmitter } from '../flames';
import { buildMap } from '../mapBuilder';
import { MaterialLibrary } from '../materials';
import { PickupsView } from '../pickupsView';
import { PlayerAvatars } from '../players';
import { PRESETS } from '../presets';
import type { PresetId } from '../presets';
import { createRenderer } from '../renderer';
import { Viewmodel } from '../viewmodel';

export interface SandboxOptions {
  container: HTMLElement;
  /** Text overlay for debug info (the page's #hud element). */
  hud: HTMLElement | null;
  map: MapData;
  preset: PresetId;
  cls: ClassId;
  /** s17: the secondary (`?secondary=revolver`); default Pistol. */
  secondary?: SecondaryId;
  /** Extra status line (e.g. server ping) shown in the overlay. */
  status?: () => string;
}

export interface Sandbox {
  dispose(): void;
}

const PRESET_ORDER: PresetId[] = ['low', 'medium', 'high'];

function parseVmFlag(flag: string | null): { weapon: WeaponId; adsT: number } | null {
  if (!flag) return null;
  const [id, t] = flag.split(':');
  if (!(WEAPON_IDS as readonly string[]).includes(id ?? '')) return null;
  const adsT = Number(t ?? 0);
  return {
    weapon: id as WeaponId,
    adsT: Number.isFinite(adsT) ? Math.max(0, Math.min(1, adsT)) : 0,
  };
}

export async function startSandbox(opts: SandboxOptions): Promise<Sandbox> {
  const { map } = opts;
  const world = await createWorld(map);

  const gr = createRenderer(opts.container, opts.preset);
  const scene = new THREE.Scene();
  const materials = new MaterialLibrary();
  const built = buildMap(map, materials, { detail: gr.preset.id === 'low' ? 'low' : 'full' });
  scene.add(built.root);
  const lighting = setupEnvironment(scene, gr.three, map.environment, built.aabb, gr.preset);
  gr.setPostLook(lighting.look.post);
  // Art (track I) streams in after the first frame; flat colors and box guns until then.
  void materials.loadTextures(gr.three, gr.preset.textureSize);

  // Dev: `?spawn=N` starts at spawn N (P still cycles), to look around a map without pointer lock.
  let spawnIndex = Math.max(
    0,
    Math.floor(Number(new URLSearchParams(location.search).get('spawn')) || 0),
  );

  // Reference dummies on every other spawn, to judge scale and sightlines.
  // Dev: `?dummy=<pitchDeg>[,<weapon>]` makes them aim up or down and hold that gun.
  const dummyFlag = new URLSearchParams(location.search).get('dummy')?.split(',') ?? [];
  const dummyPitch = (Number(dummyFlag[0]) || 0) * DEG2RAD;
  const dummyWeapon = (WEAPON_IDS as readonly string[]).includes(dummyFlag[1] ?? '')
    ? (dummyFlag[1] as WeaponId)
    : undefined;
  const avatars = new PlayerAvatars();
  scene.add(avatars.group);
  void avatars.loadModels(gr.three);
  avatars.sync(
    map.spawns
      .map((sp, i) => ({ sp, i }))
      .filter(({ i }) => i !== spawnIndex % Math.max(1, map.spawns.length))
      .map(({ sp, i }) => ({
        id: i + 1,
        x: sp.pos[0],
        y: sp.pos[1],
        z: sp.pos[2],
        yaw: sp.yaw * DEG2RAD,
        pitch: dummyPitch,
        crouching: i % 3 === 2,
        alive: true,
        weapon: dummyWeapon,
      })),
  );

  // Map weapon pickups (doc 09), with the server's rules run locally: walk over to take, back on the
  // pad `respawnSec` later.
  const pickups = new PickupsView();
  const sandboxHealthBits = (map.healthPacks ?? []).reduce(
    (bits, _p, i) => bits | (1 << (HEALTH_PACK_BIT0 + i)),
    0,
  );
  pickups.setMap(map);
  scene.add(pickups.group);
  const flames = new FlameEffects({ lights: gr.preset.id !== 'low' });
  scene.add(flames.group);
  const physics = world;
  const pickupBackAt = (map.weaponPickups ?? []).map(() => 0);

  const fp = new FirstPersonCamera();
  const viewmodel = new Viewmodel();
  viewmodel.setEnvironment(scene.environment, lighting.look.viewmodelIbl);
  void viewmodel.loadModels(gr.three);
  void lighting.ready.then(() =>
    viewmodel.setEnvironment(scene.environment, lighting.look.viewmodelIbl),
  );
  const offResize = gr.onResize((w, h) => {
    fp.setAspect(w / h);
    viewmodel.setAspect(w / h);
  });

  // Spread-reactive crosshair ring (track F replaces this with the real HUD).
  const dot = document.createElement('div');
  dot.style.cssText =
    'position:fixed;left:50%;top:50%;border:1.5px solid rgba(255,255,255,0.85);border-radius:50%;' +
    'box-shadow:0 0 2px #000;pointer-events:none;transform:translate(-50%,-50%)';
  document.body.appendChild(dot);

  // Player.
  let cls: ClassId = opts.cls;
  const player = createPlayerState(0, cls, opts.secondary);
  const input = new InputState();
  const respawn = () => {
    const sp = map.spawns[spawnIndex % Math.max(1, map.spawns.length)];
    const pos = sp ? v3(sp.pos[0], sp.pos[1], sp.pos[2]) : v3(0, 0, 0);
    const yaw = sp ? sp.yaw * DEG2RAD : 0;
    player.cls = cls;
    spawnPlayer(player, pos, yaw, 0);
    input.setLook(yaw, 0);
  };
  respawn();
  // Dev: `?at=x,y,z,yawDeg[,pitchDeg]` stands the player at a point (optionally looking up or down),
  // to look at one place without pointer lock.
  const at = new URLSearchParams(location.search).get('at')?.split(',').map(Number);
  if (at && (at.length === 4 || at.length === 5) && at.every(Number.isFinite)) {
    spawnPlayer(player, v3(at[0]!, at[1]!, at[2]!), at[3]! * DEG2RAD, 0);
    input.setLook(at[3]! * DEG2RAD, (at[4] ?? 0) * DEG2RAD);
  }

  // Dev: `?vm=<weapon>:<adsT>` (e.g. `vm=ar:1`) pins the viewmodel's weapon and ADS progress, so poses
  // can be checked (and screenshotted headlessly) without pointer lock.
  let vmForce = parseVmFlag(new URLSearchParams(location.search).get('vm'));
  if (vmForce) {
    // `__vm('smg:0.5')` in the console re-pins it without a reload.
    (window as unknown as { __vm?: (flag: string) => void }).__vm = (flag) => {
      vmForce = parseVmFlag(flag);
    };
  }

  let noclip = false;
  const onDebugKey = (code: string) => {
    if (code === 'KeyP') {
      spawnIndex++;
      respawn();
    } else if (code === 'KeyN') {
      noclip = !noclip;
      player.vel = v3();
    } else if (code === 'KeyL') {
      cls = CLASS_IDS[(CLASS_IDS.indexOf(cls) + 1) % CLASS_IDS.length]!;
      respawn();
    } else if (code === 'KeyO') {
      const next = PRESET_ORDER[(PRESET_ORDER.indexOf(gr.preset.id) + 1) % PRESET_ORDER.length]!;
      gr.setPreset(next);
      lighting.applyPreset(PRESETS[next]);
      void materials.setTextureSize(PRESETS[next].textureSize);
    }
  };
  // Dev: `?nolock` takes input without pointer lock (headless browsers cannot lock the pointer).
  const realLock = createPointerLock(gr.canvas);
  const lock: typeof realLock = new URLSearchParams(location.search).has('nolock')
    ? Object.create(realLock, { locked: { get: () => true } })
    : realLock;
  const detachInput = attachInput(input, lock, { clickTarget: gr.canvas, onDebugKey });

  // Fixed-step sim, interpolated rendering.
  let tick = 0;
  let seq = 0;
  let acc = 0;
  let prev = clonePlayerState(player);
  // Recoil shown on the camera, so the crosshair is where the shots go.
  const recoil = new RecoilView();
  // Dev: `?slow=0.1` runs the sandbox (sim and viewmodel) at a fraction of real time, so short
  // animations can be looked at frame by frame in a slow headless browser.
  const slow = Number(new URLSearchParams(location.search).get('slow'));
  const timeScale = slow > 0 && slow <= 1 ? slow : 1;
  let last = performance.now();
  let time = 0;
  const fps = new FpsCounter();
  const sunDirView = new THREE.Vector3();
  const invQ = new THREE.Quaternion();
  let raf = 0;
  // Sound effects (our own gun, reloads, melee and footsteps; main.ts unlocks the context).
  const audio = new GameAudio(getAudioEngine());

  const simTick = () => {
    const cmd = input.sample(seq++, tick);
    prev = clonePlayerState(player);
    if (noclip) {
      // Free flight for inspecting maps: look direction + Space/C for up/down.
      const sp = 15 * TICK_DT;
      const f = {
        x: -Math.sin(cmd.yaw) * Math.cos(cmd.pitch),
        y: Math.sin(cmd.pitch),
        z: -Math.cos(cmd.yaw) * Math.cos(cmd.pitch),
      };
      const r = { x: Math.cos(cmd.yaw), z: -Math.sin(cmd.yaw) };
      const mz = cmd.moveZ / 127,
        mx = cmd.moveX / 127;
      const up =
        (hasButton(cmd.buttons, Button.Jump) ? 1 : 0) -
        (hasButton(cmd.buttons, Button.Crouch) ? 1 : 0);
      player.pos.x += (f.x * mz + r.x * mx) * sp;
      player.pos.y += (f.y * mz + up) * sp;
      player.pos.z += (f.z * mz + r.z * mx) * sp;
      player.yaw = cmd.yaw;
      player.pitch = cmd.pitch;
      player.prevButtons = cmd.buttons;
    } else {
      const res = stepPlayer(player, cmd, world, tick);
      for (const shot of res.shots)
        if (!weaponStats(shot.weapon).flame) audio.localShot(shot.weapon);
      if (res.reloadStarted) audio.localReloadStart(heldWeapon(player));
      if (res.melee) audio.localMelee();
      audio.localJetting(isJetting(player)); // s18 jetpack thrust loop
      recoil.step(player, input);
      if (player.pos.y < built.aabb.min.y - 20) respawn(); // fell out of the map
      (map.weaponPickups ?? []).forEach((p, i) => {
        if (tick < pickupBackAt[i]!) return;
        const dy = player.pos.y - p.pos[1];
        if (Math.hypot(player.pos.x - p.pos[0], player.pos.z - p.pos[2]) > PICKUPS.radiusM) return;
        if (Math.abs(dy) > PICKUPS.heightM) return;
        if (giveSpecialAmmo(player, fullSpecialAmmo(p.weapon), tick) > 0)
          pickupBackAt[i] = tick + secToTicks(PICKUPS[p.weapon].respawnSec);
      });
    }
    tick++;
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.25) * timeScale;
    last = now;
    time += dt;
    acc += dt;
    while (acc >= TICK_DT) {
      simTick();
      acc -= TICK_DT;
    }
    const alpha = acc / TICK_DT;
    const weapon = vmForce?.weapon ?? heldWeapon(player);
    const zoom = WEAPONS[weapon].adsZoom;
    const adsT = vmForce?.adsT ?? player.weapon.adsT;
    const look = noclip ? input : recoil.view(input, alpha);

    fp.update(
      {
        x: prev.pos.x + (player.pos.x - prev.pos.x) * alpha,
        y: prev.pos.y + (player.pos.y - prev.pos.y) * alpha,
        z: prev.pos.z + (player.pos.z - prev.pos.z) * alpha,
        // Look uses the latest mouse input, not the last tick: no added latency.
        yaw: look.yaw,
        pitch: look.pitch,
        crouching: player.stance === 'crouch',
        adsT,
        zoom,
        sliding: player.slideTicks > 0,
        vaulting: isVaulting(player),
      },
      dt,
    );
    audio.localMove(
      dt,
      noclip
        ? null
        : {
            speed: Math.hypot(player.vel.x, player.vel.z),
            grounded: player.grounded,
            crouching: player.stance === 'crouch',
            sprinting: player.sprinting,
            sliding: player.slideTicks > 0,
            ads: player.weapon.adsT > 0.5,
            onLadder: player.ladder >= 0,
            vy: player.vel.y,
          },
    );
    if (player.weapon.reloadEndTick === null) audio.localReloadCancel();
    // Our own flamethrower (s15): see below, after the viewmodel is posed.
    const flaming = !noclip && isFlaming(player, tick - 1);
    audio.localFlaming(flaming);
    input.setLookScale(
      zoomLookScale(fp.fovSetting, fp.effectiveZoom(adsT, zoom)) *
        (adsT > 0 ? 1 + (input.currentSettings.adsSensitivityMult - 1) * adsT : 1),
    );

    // Ring radius = spread cone projected to the screen.
    const halfH = gr.canvas.clientHeight / 2;
    const tanHalf = Math.tan((fp.camera.fov * DEG2RAD) / 2);
    const ring = Math.max(2, (Math.tan(currentSpreadDeg(player) * DEG2RAD) / tanHalf) * halfH);
    dot.style.width = dot.style.height = `${(ring * 2).toFixed(1)}px`;
    dot.style.display = WEAPONS[weapon].scopeOverlay && adsT > 0.85 ? 'none' : 'block';

    invQ.copy(fp.camera.quaternion).invert();
    sunDirView
      .set(...map.environment.sun.dir)
      .normalize()
      .applyQuaternion(invQ);
    viewmodel.update(
      {
        weapon,
        adsT,
        speed: Math.hypot(player.vel.x, player.vel.z),
        grounded: player.grounded,
        sprinting: player.sprinting,
        time,
        yaw: look.yaw,
        pitch: look.pitch,
        shotIndex: player.weapon.shotIndex,
        reloading: player.weapon.reloadEndTick !== null,
        meleeReadyTick: player.weapon.meleeReadyTick,
        flaming,
      },
      sunDirView,
      dt,
    );
    // s18: our stream leaves the first-person nozzle and stops at the first wall (or FLAME.rangeM).
    if (flaming) {
      const dir = viewDir(look.yaw, look.pitch);
      const c = fp.camera.position;
      const eye = { x: c.x, y: c.y, z: c.z };
      const nozzle = viewmodel.muzzleWorld(fp.camera) ?? defaultNozzle(eye, look.yaw, dir);
      const hit = raycastWorld(physics, eye, dir, FLAME.rangeM);
      flames.update(dt, [ownStreamEmitter('me', eye, dir, nozzle, hit ? hit.dist : FLAME.rangeM)]);
    } else flames.update(dt, []);

    avatars.update(dt);
    pickups.sync(
      pickupBackAt.reduce((bits, at, i) => (tick >= at ? bits | (1 << i) : bits), 0) |
        sandboxHealthBits, // nothing hurts you offline: health packs just sit there
      time,
    );
    const world = gr.renderFrame(
      scene,
      fp.camera,
      noclip ? undefined : () => viewmodel.render(gr.three),
    );
    const worldCalls = world.calls;
    const worldTris = world.triangles;

    if (fps.tick(dt) && opts.hud) {
      const p = player.pos;
      opts.hud.textContent =
        `${map.name}  |  ${fps.fps.toFixed(0)} fps (${fps.frameMs.toFixed(1)} ms)  |  ${worldCalls} draws, ${(worldTris / 1000).toFixed(1)}k tris  |  preset ${gr.preset.id}\n` +
        `tick ${tick}  |  ammo ${activeAmmo(player).mag}/${activeAmmo(player).reserve}${noclip ? '  |  NOCLIP' : ''}` +
        `${opts.status ? `  |  ${opts.status()}` : ''}\n` +
        `pos ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)}  speed ${Math.hypot(player.vel.x, player.vel.z).toFixed(2)}  ` +
        `${player.grounded ? 'ground' : 'air'} ${player.stance}${player.sprinting ? ' sprint' : ''}${player.slideTicks > 0 ? ' slide' : ''}${player.ladder >= 0 ? ' ladder' : ''}  ` +
        `${WEAPONS[weapon].name} ads ${adsT.toFixed(2)}\n` +
        (lock.locked
          ? `${lock.raw ? 'raw mouse' : 'mouse (no raw input)'}  |  P next spawn · L class · N noclip · O preset · Esc release`
          : 'Click to play');
    }
  };
  raf = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(raf);
      audio.reset();
      detachInput();
      lock.dispose();
      offResize();
      dot.remove();
      viewmodel.dispose();
      avatars.dispose();
      pickups.dispose();
      flames.dispose();
      lighting.dispose();
      built.dispose();
      disposePhysicsWorld(world);
      gr.dispose();
    },
  };
}
