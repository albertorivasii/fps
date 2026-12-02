// Offline sandbox (`/?offline`): runs the shared sim locally at 60 Hz with no server, for M1 and for
// testing maps and movement. Uses track C's `stepMovement` / `stepWeapon` once they are implemented
// (detected at startup), and client-only stand-ins until then.
import * as THREE from 'three';
import {
  Button,
  CLASS_IDS,
  DEG2RAD,
  TICK_DT,
  WEAPONS,
  clonePlayerState,
  createPhysicsWorld,
  createPlayerState,
  hasButton,
  heldWeapon,
  initPhysics,
  pressed,
  spawnPlayer,
  stepMovement,
  stepWeapon,
  v3,
} from '@game/shared';
import type { ClassId, MapData, PlayerState } from '@game/shared';
import { InputState, attachInput, createPointerLock } from '../../input';
import { setupEnvironment } from '../environment';
import { FirstPersonCamera, zoomLookScale } from '../fpCamera';
import { FpsCounter } from '../fpsCounter';
import { buildMap } from '../mapBuilder';
import { PlayerAvatars } from '../players';
import { PRESETS } from '../presets';
import type { PresetId } from '../presets';
import { createRenderer } from '../renderer';
import { Viewmodel } from '../viewmodel';
import { fallbackStepMovement } from './fallbackMovement';
import { probeSharedSim } from './simProbe';

export interface SandboxOptions {
  container: HTMLElement;
  /** Text overlay for debug info (the page's #hud element). */
  hud: HTMLElement | null;
  map: MapData;
  preset: PresetId;
  cls: ClassId;
  /** Force a movement implementation (`?sim=shared|fallback`). */
  forceSim?: 'shared' | 'fallback';
  /** Extra status line (e.g. server ping) shown in the overlay. */
  status?: () => string;
}

export interface Sandbox {
  dispose(): void;
}

const PRESET_ORDER: PresetId[] = ['low', 'medium', 'high'];

/** Client-only ADS progress and slot switching, used until track C's stepWeapon is implemented. */
function fallbackStepWeapon(s: PlayerState, buttons: number, dt: number): void {
  const w = s.weapon;
  if (pressed(buttons, s.prevButtons, Button.SelectPrimary)) w.active = 'primary';
  if (pressed(buttons, s.prevButtons, Button.SelectPistol)) w.active = 'pistol';
  if (pressed(buttons, s.prevButtons, Button.SwitchWeapon))
    w.active = w.active === 'primary' ? 'pistol' : 'primary';
  const aiming = hasButton(buttons, Button.Ads) && !s.sprinting && s.ladder < 0;
  const step = dt / WEAPONS[heldWeapon(s)].adsSec;
  w.adsT = Math.max(0, Math.min(1, w.adsT + (aiming ? step : -step)));
}

export async function startSandbox(opts: SandboxOptions): Promise<Sandbox> {
  const { map } = opts;
  await initPhysics();
  const world = createPhysicsWorld(map);
  const support = probeSharedSim(map, world);
  const useShared =
    opts.forceSim === 'shared' || (opts.forceSim !== 'fallback' && support.movement);
  const sharedWeapons = support.weapons;

  const gr = createRenderer(opts.container, opts.preset);
  const scene = new THREE.Scene();
  const built = buildMap(map);
  scene.add(built.root);
  const lighting = setupEnvironment(scene, gr.three, map.environment, built.aabb, gr.preset);

  // Reference dummies on every other spawn, to judge scale and sightlines.
  const avatars = new PlayerAvatars();
  scene.add(avatars.group);
  avatars.sync(
    map.spawns.slice(1).map((sp, i) => ({
      id: i + 1,
      x: sp.pos[0],
      y: sp.pos[1],
      z: sp.pos[2],
      yaw: sp.yaw * DEG2RAD,
      pitch: 0,
      crouching: i % 3 === 2,
      alive: true,
    })),
  );

  const fp = new FirstPersonCamera();
  const viewmodel = new Viewmodel();
  viewmodel.setEnvironment(scene.environment);
  const offResize = gr.onResize((w, h) => {
    fp.setAspect(w / h);
    viewmodel.setAspect(w / h);
  });

  // Crosshair dot (track F replaces this with the real HUD).
  const dot = document.createElement('div');
  dot.style.cssText =
    'position:fixed;left:50%;top:50%;width:4px;height:4px;margin:-2px 0 0 -2px;border-radius:50%;' +
    'background:#fff;box-shadow:0 0 2px #000;pointer-events:none';
  document.body.appendChild(dot);

  // Player.
  let cls: ClassId = opts.cls;
  const player = createPlayerState(0, cls);
  let spawnIndex = 0;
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
    }
  };
  const lock = createPointerLock(gr.canvas);
  const detachInput = attachInput(input, lock, { clickTarget: gr.canvas, onDebugKey });

  // Fixed-step sim, interpolated rendering.
  let tick = 0;
  let seq = 0;
  let acc = 0;
  let prev = clonePlayerState(player);
  let last = performance.now();
  let time = 0;
  const fps = new FpsCounter();
  const sunDirView = new THREE.Vector3();
  const invQ = new THREE.Quaternion();
  let raf = 0;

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
      // Both steps see the same previous buttons for edge detection, whichever of them updates it.
      const prevButtons = player.prevButtons;
      if (useShared) stepMovement(player, cmd, world, TICK_DT);
      else fallbackStepMovement(player, cmd, map, TICK_DT);
      player.prevButtons = prevButtons;
      if (sharedWeapons) stepWeapon(player, cmd, tick);
      else fallbackStepWeapon(player, cmd.buttons, TICK_DT);
      player.prevButtons = cmd.buttons;
      if (player.pos.y < built.aabb.min.y - 20) respawn(); // fell out of the map
    }
    tick++;
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.25);
    last = now;
    time += dt;
    acc += dt;
    while (acc >= TICK_DT) {
      simTick();
      acc -= TICK_DT;
    }
    const alpha = acc / TICK_DT;
    const weapon = heldWeapon(player);
    const zoom = WEAPONS[weapon].adsZoom;
    const adsT = player.weapon.adsT;

    fp.update(
      {
        x: prev.pos.x + (player.pos.x - prev.pos.x) * alpha,
        y: prev.pos.y + (player.pos.y - prev.pos.y) * alpha,
        z: prev.pos.z + (player.pos.z - prev.pos.z) * alpha,
        // Look uses the latest mouse input, not the last tick: no added latency.
        yaw: input.yaw,
        pitch: input.pitch,
        crouching: player.stance === 'crouch',
        adsT,
        zoom,
      },
      dt,
    );
    input.setLookScale(
      zoomLookScale(fp.fovSetting, fp.effectiveZoom(adsT, zoom)) *
        (adsT > 0 ? 1 + (input.currentSettings.adsSensitivityMult - 1) * adsT : 1),
    );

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
      },
      sunDirView,
      dt,
    );

    gr.three.render(scene, fp.camera);
    // Read stats before the viewmodel pass resets them.
    const worldCalls = gr.three.info.render.calls;
    const worldTris = gr.three.info.render.triangles;
    if (!noclip) viewmodel.render(gr.three);

    if (fps.tick(dt) && opts.hud) {
      const p = player.pos;
      opts.hud.textContent =
        `${map.name}  |  ${fps.fps.toFixed(0)} fps (${fps.frameMs.toFixed(1)} ms)  |  ${worldCalls} draws, ${(worldTris / 1000).toFixed(1)}k tris  |  preset ${gr.preset.id}\n` +
        `sim: movement ${useShared ? 'shared' : 'FALLBACK'}, weapons ${sharedWeapons ? 'shared' : 'FALLBACK'}${noclip ? '  |  NOCLIP' : ''}` +
        `${opts.status ? `  |  ${opts.status()}` : ''}\n` +
        `pos ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)}  speed ${Math.hypot(player.vel.x, player.vel.z).toFixed(2)}  ` +
        `${player.grounded ? 'ground' : 'air'} ${player.stance}${player.sprinting ? ' sprint' : ''}${player.ladder >= 0 ? ' ladder' : ''}  ` +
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
      detachInput();
      lock.dispose();
      offResize();
      dot.remove();
      viewmodel.dispose();
      avatars.dispose();
      lighting.dispose();
      built.dispose();
      gr.dispose();
    },
  };
}
