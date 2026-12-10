// Online game loop (doc 03): local prediction at 60 Hz with reconciliation, remote players and drops
// interpolated 100 ms behind, local shot effects, and one LocalFrame per render frame for the HUD.
// The scene is built from the lobby's map and rebuilt if a match starts on another map.
import * as THREE from 'three';
import {
  DEFAULT_SECONDARY,
  DEG2RAD,
  FLAME,
  RAD2DEG,
  WEAPONS,
  createPlayerState,
  createWorld,
  currentSpreadDeg,
  disposePhysicsWorld,
  eyeHeight,
  getMap,
  heldWeapon,
  hitboxesAt,
  isFlaming,
  isJetting,
  isSpecialWeaponId,
  JET_FUEL_TICKS,
  isVaulting,
  pelletDirections,
  raycastHitboxes,
  raycastWorld,
  viewDir,
  spawnPlayer,
  v3,
  weaponStats,
} from '@game/shared';
import type {
  ClassId,
  SecondaryId,
  InputCmd,
  MapData,
  PhysicsWorld,
  PlayerId,
  PlayerState,
  ServerJsonMessage,
  Snapshot,
  SnapshotPlayer,
  SnapshotShot,
  V3,
} from '@game/shared';
import { GameAudio, getAudioEngine } from '../audio';
import {
  AIM_ASSIST,
  AimAssist,
  InputState,
  RecoilView,
  attachInput,
  createPointerLock,
} from '../input';
import type { InputSettings, PointerLock } from '../input';
import { setupEnvironment } from '../render/environment';
import type { MapLighting } from '../render/environment';
import { FirstPersonCamera, zoomLookScale } from '../render/fpCamera';
import { FpsCounter } from '../render/fpsCounter';
import { FlameEffects, defaultNozzle, ownStreamEmitter } from '../render/flames';
import type { FlameEmitter } from '../render/flames';
import { buildMap } from '../render/mapBuilder';
import { MaterialLibrary } from '../render/materials';
import { PickupsView } from '../render/pickupsView';
import { CameraShake, ProjectilesView, shakeStrength } from '../render/projectiles';
import { PlayerAvatars } from '../render/players';
import { FLING_CAM, deathCamShove, flingForKill, flingLaunch } from '../render/fling';
import { PRESETS } from '../render/presets';
import type { PresetId } from '../render/presets';
import { createRenderer } from '../render/renderer';
import type { GameRenderer } from '../render/renderer';
import { Viewmodel } from '../render/viewmodel';
import type { LocalFrame } from '../ui';
import { TeamView } from './teams';
import { RadarPings } from '../ui/radar';
import { DropsView } from './dropsView';
import { ShotEffects } from './effects';
import type { NetClient } from './netClient';
import { CorrectionSmoother, Predictor } from './prediction';
import { ProjectileCues } from './projectileCues';
import type { InterpFrame } from './snapshotBuffer';

export interface OnlineHooks {
  /** One per render frame. */
  frame?(f: LocalFrame): void;
  /** Tab held or released. */
  scoreboardHeld?(held: boolean): void;
  /** Pointer lock was lost while playing (open the Esc menu). */
  lockLost?(): void;
  /** Return false while a screen needs the mouse: clicks then don't grab the pointer. */
  canLock?(): boolean;
}

export interface OnlineOptions {
  container: HTMLElement;
  net: NetClient;
  preset: PresetId;
  /** Debug overlay (#hud), or null. */
  hud: HTMLElement | null;
  hooks?: OnlineHooks;
  /** Dev: render at most this many frames per second (`?maxfps=`), e.g. for automated runs. */
  maxFps?: number;
}

/** Drop swap prompt range (doc 09, D track): horizontal / vertical meters. */
const INTERACT_RADIUS_M = 1.0;
const INTERACT_HEIGHT_M = 1.2;
const FALLBACK_MAP = 'test-box';

/** Everything that depends on the map. */
interface MapView {
  map: MapData;
  world: PhysicsWorld;
  scene: THREE.Scene;
  lighting: MapLighting;
  materials: MaterialLibrary;
  dispose(): void;
}

export class OnlineGame {
  readonly input = new InputState();
  private readonly gr: GameRenderer;
  private readonly fp = new FirstPersonCamera();
  private readonly viewmodel = new Viewmodel();
  private readonly avatars = new PlayerAvatars();
  private artRequested = false;
  private readonly drops = new DropsView();
  private readonly pickups = new PickupsView();
  /** Thrown grenades and knives (v11), their cues (sounds, explosion flash) and the blast shake. */
  private readonly projectiles: ProjectilesView;
  private readonly projectileCues = new ProjectileCues();
  /** Flamethrower streams and burning players (s15). */
  private readonly flames: FlameEffects;
  private readonly shake = new CameraShake();
  /** Own health last frame (-1 while dead), to hear health pack pickups. */
  private healthSeen = -1;
  private readonly smoother = new CorrectionSmoother();
  /** Recoil shown on the camera, so the crosshair is where the shots go. */
  private readonly recoil = new RecoilView();
  /** Controller aim assist (doc 07): slowdown + tracking on the pad's look, never the mouse's. */
  private readonly aimAssist = new AimAssist();
  private readonly fps = new FpsCounter();
  /** Sound effects (post-v1 audio): the page's one AudioEngine, unlocked by main.ts. */
  private readonly sound = getAudioEngine();
  private readonly audio = new GameAudio(this.sound);
  private readonly lock: PointerLock;
  private readonly cleanups: (() => void)[] = [];

  private view: MapView | null = null;
  private loadingMap: string | null = null;
  private effects: ShotEffects | null = null;
  private predictor: Predictor | null = null;
  private myCls: ClassId = 'ar';
  /** v15: our selected secondary (LobbyState), used for the predicted spawn loadout. */
  private mySecondary: SecondaryId = DEFAULT_SECONDARY;
  /** Each player's palette color from the latest lobby state (v7, unique per player). */
  private readonly colors = new Map<PlayerId, number>();
  /** v14 Team Deathmatch: teams from the latest lobby state (nameplates, markers, radar). */
  private readonly teams = new TeamView();
  private ownEntry: SnapshotPlayer | null = null;
  private lastAck = 0;
  private interp: InterpFrame | null = null;

  private seq = 0;
  private lastPredTick = -1;
  private acc = 0;
  private last = performance.now();
  private time = 0;
  private raf = 0;
  private prevPos = v3();
  private deadCam: { x: number; y: number; z: number } | null = null;
  /** s19: our own shotgun death shoves the death camera back along the blast. */
  private deathShove: {
    dirX: number;
    dirZ: number;
    near: number;
    room: number;
    at: number;
  } | null = null;
  private corrections = 0;
  private maxCorrection = 0;
  private correctionLog: { tick: number; err: number; pending: number }[] = [];
  /** Other players' shots (v5), drawn when the interpolated view reaches their snapshot tick. */
  private remoteShots: { tick: number; shot: SnapshotShot }[] = [];
  private remoteBlastSeed = 0;
  /** HUD radar: firing enemies (doc 11), recorded with the remote shots below. */
  private readonly radarPings = new RadarPings();
  private scoreboard = false;
  private releasing = false;
  private disposed = false;

  constructor(private readonly opts: OnlineOptions) {
    this.gr = createRenderer(opts.container, opts.preset);
    // The explosion light only above Low; decided once (adding a light later recompiles shaders).
    this.projectiles = new ProjectilesView({ light: opts.preset !== 'low' });
    this.flames = new FlameEffects({ lights: opts.preset !== 'low' });
    this.cleanups.push(
      this.gr.onResize((w, h) => {
        this.fp.setAspect(w / h);
        this.viewmodel.setAspect(w / h);
      }),
    );
    const raw = createPointerLock(this.gr.canvas);
    // Gate clicks-to-lock on the UI (track F decides when the mouse is free).
    this.lock = {
      get locked() {
        return raw.locked;
      },
      get raw() {
        return raw.raw;
      },
      request: () => ((opts.hooks?.canLock?.() ?? true) ? raw.request() : Promise.resolve()),
      exit: () => raw.exit(),
      onChange: (cb) => raw.onChange(cb),
      dispose: () => raw.dispose(),
    };
    this.cleanups.push(attachInput(this.input, this.lock, { clickTarget: this.gr.canvas }));
    this.cleanups.push(
      this.lock.onChange((locked) => {
        if (!locked && !this.releasing && this.predictor?.state.alive) opts.hooks?.lockLost?.();
        this.releasing = false;
      }),
    );
    this.cleanups.push(
      opts.net.listen({
        json: (m) => this.onJson(m),
        snapshot: (s) => this.onSnapshot(s),
      }),
    );
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Debug numbers (net overlay, automation). */
  stats() {
    const s = this.predictor?.state;
    return {
      alive: s?.alive ?? false,
      pos: s ? { ...s.pos } : null,
      corrections: this.corrections,
      maxCorrection: this.maxCorrection,
      pending: this.predictor?.pendingCount ?? 0,
      remotes: this.interp?.players.filter((p) => p.id !== this.myId).length ?? 0,
      drops: this.interp?.drops.length ?? 0,
      ping: this.opts.net.pingMs,
      log: [...this.correctionLog],
    };
  }

  /** Esc menu "Resume". */
  requestLock(): void {
    this.lock.request().catch((err) => console.warn('pointer lock failed', err));
  }

  applySettings(s: { input: InputSettings; fovDeg: number; preset: PresetId }): void {
    this.input.updateSettings(s.input);
    this.fp.setFov(s.fovDeg);
    if (s.preset !== this.gr.preset.id) {
      this.gr.setPreset(s.preset);
      this.view?.lighting.applyPreset(PRESETS[s.preset]);
      void this.view?.materials.setTextureSize(PRESETS[s.preset].textureSize);
    }
  }

  private get myId(): PlayerId | null {
    return this.opts.net.playerId;
  }

  // -------------------------------------------------------------------------------------------
  // Server messages
  // -------------------------------------------------------------------------------------------

  private onJson(m: ServerJsonMessage): void {
    switch (m.t) {
      case 'welcome':
        this.updateMyClass(m.lobby.players);
        this.updateColors(m.lobby.players);
        this.teams.update(m.lobby, m.playerId);
        void this.loadMap(m.lobby.settings.map);
        break;
      case 'lobbyState':
        this.updateMyClass(m.players);
        this.updateColors(m.players);
        this.teams.update(m, this.myId);
        if (m.phase === 'lobby') void this.loadMap(m.settings.map);
        break;
      case 'matchStart':
        void this.loadMap(m.map);
        break;
      case 'event':
        if (m.kind === 'spawn' && m.playerId === this.myId) {
          const [x, y, z] = m.pos;
          this.respawn({ x, y, z }, m.yaw);
        } else if (m.kind === 'kill' && m.killerId !== m.victimId && flingForKill(m.weapon)) {
          this.onFlingKill(m.killerId, m.victimId);
        }
        break;
    }
  }

  /**
   * s19: a Super Shotgun kill. A remote victim's body is flung back from the killer (where the killer is
   * drawn now: our predicted position, or their interpolated one); our own death shoves the camera.
   */
  private onFlingKill(killerId: PlayerId, victimId: PlayerId): void {
    const pred = this.predictor;
    const posOf = (id: PlayerId) =>
      id === this.myId && pred
        ? pred.state.pos
        : (this.interp?.players.find((p) => p.id === id)?.pos ?? null);
    const shooter = posOf(killerId);
    if (victimId !== this.myId) {
      this.avatars.queueFling(victimId, shooter ? { ...shooter } : null);
      return;
    }
    if (!pred) return;
    const me = pred.state.pos;
    const l = flingLaunch({ victim: me, shooter, yaw: this.input.yaw });
    const eye = { x: me.x, y: me.y + 1.2, z: me.z };
    const world = this.view?.world;
    const hit = world ? raycastWorld(world, eye, { x: l.dirX, y: 0, z: l.dirZ }, 3) : null;
    this.deathShove = {
      dirX: l.dirX,
      dirZ: l.dirZ,
      near: l.near,
      room: hit ? hit.dist - FLING_CAM.wallGapM : 3,
      at: this.time,
    };
    this.shake.add(0.5 + 0.5 * l.near);
  }

  private updateMyClass(
    players: readonly { id: PlayerId; cls: ClassId; secondary?: SecondaryId }[],
  ): void {
    const me = players.find((p) => p.id === this.myId);
    if (me) {
      this.myCls = me.cls;
      this.mySecondary = me.secondary ?? DEFAULT_SECONDARY;
    }
  }

  private updateColors(players: readonly { id: PlayerId; color: number }[]): void {
    this.colors.clear();
    for (const p of players) this.colors.set(p.id, p.color);
  }

  private onSnapshot(s: Snapshot): void {
    for (const shot of s.shots ?? []) this.remoteShots.push({ tick: s.tick, shot });
    this.projectileCues.push(s);
    const own = s.players.find((p) => p.own);
    if (!own) return;
    this.ownEntry = own;
    this.lastAck = s.lastProcessedSeq;
    const pred = this.predictor;
    if (!pred) return;
    // Alive on the server but dead here: we missed (or haven't got) the spawn event.
    if (own.alive && !pred.state.alive) this.respawn(own.pos, own.yaw);
    const wasAlive = pred.state.alive;
    const r = pred.reconcile(own, s.lastProcessedSeq);
    // Only a living player's prediction can be wrong; a dead one just follows the server.
    if (wasAlive && own.alive) {
      const err = Math.hypot(r.error.x, r.error.y, r.error.z);
      if (err > 1e-6) {
        this.corrections++;
        this.maxCorrection = Math.max(this.maxCorrection, err);
        this.correctionLog.push({ tick: s.tick, err, pending: r.replayed });
        if (this.correctionLog.length > 20) this.correctionLog.shift();
      }
      this.smoother.add(r);
    }
    if (!own.alive && !this.deadCam) {
      const p = pred.state.pos;
      this.deadCam = { x: p.x, y: p.y + 1.2, z: p.z };
    }
  }

  private respawn(pos: { x: number; y: number; z: number }, yaw: number): void {
    const pred = this.predictor;
    const id = this.myId;
    if (!pred || id === null) return;
    const s = spawnPlayer(
      createPlayerState(id, this.ownEntry?.cls ?? this.myCls, this.mySecondary),
      pos,
      yaw,
      0,
    );
    // Inputs sent before the spawn was processed are dropped from prediction; any difference is
    // corrected by the next snapshot.
    pred.reset(s, this.lastAck);
    this.smoother.clear();
    this.input.setLook(yaw, 0);
    this.recoil.reset();
    this.aimAssist.reset();
    this.prevPos = { ...s.pos };
    this.deadCam = null;
    this.deathShove = null;
  }

  // -------------------------------------------------------------------------------------------
  // Map loading
  // -------------------------------------------------------------------------------------------

  private async loadMap(id: string): Promise<void> {
    const want = getMap(id) ? id : FALLBACK_MAP;
    if (this.view?.map.id === want || this.loadingMap === want) return;
    this.loadingMap = want;
    const map = getMap(want)!;
    const world = await createWorld(map);
    if (this.disposed || this.loadingMap !== want) {
      disposePhysicsWorld(world);
      return;
    }
    this.avatars.setRay((o, d, max) => raycastWorld(world, o, d, max));
    this.deathShove = null;
    this.loadingMap = null;
    this.view?.dispose();
    this.effects?.dispose();
    this.audio.reset();
    this.projectiles.clear();
    this.projectileCues.clear();
    this.flames.clear();
    this.shake.reset();

    const scene = new THREE.Scene();
    const materials = new MaterialLibrary();
    const built = buildMap(map, materials, {
      detail: this.gr.preset.id === 'low' ? 'low' : 'full',
    });
    scene.add(built.root);
    // Art (track I) streams in after the map is up: flat colors / box guns / capsules until then.
    void materials.loadTextures(this.gr.three, this.gr.preset.textureSize);
    if (!this.artRequested) {
      this.artRequested = true;
      void this.avatars.loadModels(this.gr.three);
      void this.viewmodel.loadModels(this.gr.three);
    }
    const lighting = setupEnvironment(
      scene,
      this.gr.three,
      map.environment,
      built.aabb,
      this.gr.preset,
    );
    this.viewmodel.setEnvironment(scene.environment, lighting.look.viewmodelIbl);
    this.gr.setPostLook(lighting.look.post);
    void lighting.ready.then(() => {
      if (this.view?.scene === scene)
        this.viewmodel.setEnvironment(scene.environment, lighting.look.viewmodelIbl);
    });
    this.pickups.setMap(map);
    scene.add(
      this.avatars.group,
      this.drops.group,
      this.pickups.group,
      this.projectiles.group,
      this.flames.group,
    );
    const effects = new ShotEffects(world, this.rayHitsRemotePlayer);
    scene.add(effects.group);
    this.effects = effects;

    this.view = {
      map,
      world,
      scene,
      lighting,
      materials,
      dispose: () => {
        lighting.dispose();
        built.dispose();
        disposePhysicsWorld(world);
      },
    };
    // A fresh predictor on this world; the player is dead until the server spawns us.
    const dead = createPlayerState(this.myId ?? 0, this.myCls, this.mySecondary);
    dead.alive = false;
    const sp = map.spawns[0];
    if (sp) dead.pos = v3(sp.pos[0], sp.pos[1], sp.pos[2]);
    this.predictor = new Predictor(world, dead);
    this.predictor.reset(dead, this.lastAck);
    this.deadCam = { x: dead.pos.x, y: dead.pos.y + 1.6, z: dead.pos.z };
    // Already alive (joined mid-match, or map rebuilt): take the server's position.
    if (this.ownEntry?.alive) this.respawn(this.ownEntry.pos, this.ownEntry.yaw);
  }

  // -------------------------------------------------------------------------------------------
  // Frame loop
  // -------------------------------------------------------------------------------------------

  private simTick(now: number): void {
    const net = this.opts.net;
    const pred = this.predictor;
    // Lag compensation: the tick remote players are actually shown at.
    const renderTick = Math.max(0, Math.floor(this.interp?.tick ?? net.renderTick(now)));
    const cmd: InputCmd = this.input.sample(++this.seq, renderTick);
    // The server sees yaw/pitch as f32; predict with exactly those values.
    cmd.yaw = Math.fround(cmd.yaw);
    cmd.pitch = Math.fround(cmd.pitch);
    net.sendInput(cmd);
    if (!pred || !pred.state.alive) return;

    const tick = Math.max(this.lastPredTick + 1, Math.round(net.clock.predictedArrivalTick(now)));
    this.lastPredTick = tick;
    this.prevPos = { ...pred.state.pos };
    const res = pred.predict(cmd, tick);
    this.recoil.step(pred.state, this.input);
    for (const shot of res.shots) {
      // A flamethrower "shot" only burns fuel: the flame is drawn per frame (`flameEmitters`).
      if (weaponStats(shot.weapon).flame) continue;
      // A rocket gets a muzzle flash but no tracer: the rocket itself comes from the snapshots.
      this.effects?.shot(shot, now, {
        adsT: pred.state.weapon.adsT,
        shooterId: this.myId,
        tracer: !weaponStats(shot.weapon).projectile,
      });
      this.audio.localShot(shot.weapon);
    }
    if (res.reloadStarted) this.audio.localReloadStart(heldWeapon(pred.state));
    if (res.melee) this.audio.localMelee();
    if (res.thrown) this.audio.localThrow();
  }

  private readonly frame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    // Frame cap: skipped frames leave time to accumulate, so the 60 Hz sim catches up next frame.
    const cap = this.opts.maxFps;
    if (cap && now - this.last < 1000 / cap - 1) return;
    const net = this.opts.net;
    const dt = Math.min((now - this.last) / 1000, 0.25);
    this.last = now;
    this.time += dt;
    net.clock.update(now);
    net.interpDelay.update(now);

    if (net.clock.synced) this.interp = net.snapshots.sample(net.renderTick(now));
    this.drawRemoteShots(now);

    this.acc += dt;
    let steps = 0;
    while (this.acc >= 1 / 60) {
      this.acc -= 1 / 60;
      if (net.phase === 'joined' && net.clock.synced && steps++ < 8) this.simTick(now);
    }
    this.smoother.update(dt);

    // A UI screen took over (results, death class picker...): give the mouse back.
    if (this.lock.locked && this.opts.hooks?.canLock && !this.opts.hooks.canLock()) {
      this.releasing = true;
      this.lock.exit();
    }

    const held = this.input.isHeld('scoreboard');
    if (held !== this.scoreboard) {
      this.scoreboard = held;
      this.opts.hooks?.scoreboardHeld?.(held);
    }

    const view = this.view;
    const pred = this.predictor;
    if (!view || !pred) {
      this.gr.three.clear();
      return;
    }

    // Remote players and drops at the render tick.
    if (this.interp) {
      const me = this.myId;
      this.avatars.sync(
        this.interp.players
          .filter((p) => p.id !== me)
          .map((p) => ({
            id: p.id,
            x: p.pos.x,
            y: p.pos.y,
            z: p.pos.z,
            yaw: p.yaw,
            pitch: p.pitch,
            crouching: p.crouching,
            alive: p.alive,
            vx: p.vel.x,
            vz: p.vel.z,
            weapon: p.weapon,
            color: this.colors.get(p.id),
            team: this.teams.teamOf(p.id),
            nameplate: this.teams.nameplate(p.id),
          })),
      );
      this.avatars.update(dt);
      this.audio.remotes(
        dt,
        this.interp.players.filter((p) => p.id !== me),
      );
      this.drops.sync(this.interp.drops, this.time);
      this.pickups.sync(this.interp.pickups, this.time);
      this.projectiles.sync(this.interp.projectiles, this.time);
      this.playProjectileCues(this.interp.tick);
    }
    this.effects?.update(now);
    this.projectiles.update(this.time);

    const s = pred.state;
    const alive = s.alive;
    const weapon = heldWeapon(s);
    const zoom = WEAPONS[weapon].adsZoom;
    const adsT = alive ? s.weapon.adsT : 0;
    const alpha = this.acc * 60;
    const o = this.smoother.offset;
    this.stepAimAssist(s, alpha, adsT, dt);
    let look: { yaw: number; pitch: number } = alive
      ? this.recoil.view(this.input, alpha)
      : this.input;
    const sh = this.shake.sample(dt);
    let base = alive
      ? {
          x: this.prevPos.x + (s.pos.x - this.prevPos.x) * alpha + o.x,
          y: this.prevPos.y + (s.pos.y - this.prevPos.y) * alpha + o.y,
          z: this.prevPos.z + (s.pos.z - this.prevPos.z) * alpha + o.z,
        }
      : (this.deadCam ?? s.pos);
    const shove = this.deathShove;
    if (!alive && shove) {
      const c = deathCamShove(this.time - shove.at, shove.near, shove.room);
      base = {
        x: base.x + shove.dirX * c.back,
        y: base.y - c.drop,
        z: base.z + shove.dirZ * c.back,
      };
      look = { yaw: look.yaw, pitch: Math.min(look.pitch + c.tilt, Math.PI / 2 - 0.05) };
    }
    const camPos = { x: base.x + sh.x, y: base.y + sh.y, z: base.z + sh.z };
    this.fp.update(
      {
        ...camPos,
        yaw: look.yaw + sh.yaw,
        pitch: look.pitch + sh.pitch,
        crouching: alive && s.stance === 'crouch',
        adsT,
        zoom,
        sliding: alive && s.slideTicks > 0,
        vaulting: alive && isVaulting(s),
      },
      dt,
    );
    this.sound.setListener(this.fp.camera.position, look.yaw, look.pitch);
    this.audio.localMove(
      dt,
      alive
        ? {
            speed: Math.hypot(s.vel.x, s.vel.z),
            grounded: s.grounded,
            crouching: s.stance === 'crouch',
            sprinting: s.sprinting,
            sliding: s.slideTicks > 0,
            ads: s.weapon.adsT > 0.5,
            onLadder: s.ladder >= 0,
            vy: s.vel.y,
          }
        : null,
    );
    if (!alive || s.weapon.reloadEndTick === null) this.audio.localReloadCancel();
    const flaming = alive && isFlaming(s, this.lastPredTick);
    this.audio.localFlaming(flaming);
    this.audio.localJetting(alive && isJetting(s)); // s18: held thrust loop
    // Health never regenerates, so a rise while alive is a health pack (D169); respawns reset it.
    if (alive && this.healthSeen >= 0 && s.health > this.healthSeen + 0.5) this.audio.localHeal();
    this.healthSeen = alive ? s.health : -1;
    const effZoom = this.fp.effectiveZoom(adsT, zoom);
    this.input.setLookScale(
      zoomLookScale(this.fp.fovSetting, effZoom) *
        (adsT > 0 ? 1 + (this.input.currentSettings.adsSensitivityMult - 1) * adsT : 1),
    );

    if (alive) {
      const invQ = new THREE.Quaternion().copy(this.fp.camera.quaternion).invert();
      const sun = new THREE.Vector3(...view.map.environment.sun.dir)
        .normalize()
        .applyQuaternion(invQ);
      this.viewmodel.update(
        {
          weapon,
          adsT,
          speed: Math.hypot(s.vel.x, s.vel.z),
          grounded: s.grounded,
          sprinting: s.sprinting,
          time: this.time,
          yaw: look.yaw,
          pitch: look.pitch,
          shotIndex: s.weapon.shotIndex,
          reloading: s.weapon.reloadEndTick !== null,
          meleeReadyTick: s.weapon.meleeReadyTick,
          flaming,
        },
        sun,
        dt,
      );
    }
    // After the viewmodel is posed: our own stream starts at its nozzle (s18).
    this.flames.update(
      dt,
      this.flameEmitters(view.world, flaming, look, now, alive && isJetting(s) ? base : null),
    );
    const { calls } = this.gr.renderFrame(
      view.scene,
      this.fp.camera,
      alive ? () => this.viewmodel.render(this.gr.three) : undefined,
    );

    const fpsUpdated = this.fps.tick(dt);
    this.opts.hooks?.frame?.(this.localFrame(now, effZoom));
    if (fpsUpdated && this.opts.hud) {
      const i = this.interp;
      this.opts.hud.textContent =
        `${view.map.name} | ${this.fps.fps.toFixed(0)} fps | ${calls} draws | ` +
        `ping ${net.pingMs?.toFixed(0) ?? '?'} ms | pending ${pred.pendingCount} | ` +
        `corrections ${this.corrections} (max ${this.maxCorrection.toFixed(2)} m) | interp ${net.interpDelay.delayMs.toFixed(0)} ms (late ${net.interpDelay.latenessMs.toFixed(0)})${i?.extrapolated ? ' EXTRAP' : ''} | ` +
        `tick ${net.clock.serverTick(now).toFixed(0)}`;
    }
  };

  /**
   * Controller aim assist for this frame (doc 07): picks the enemy nearest the crosshair from the
   * interpolated players, sets the right-stick slowdown (used by the pad's look next frame) and adds
   * the tracking rotation to the look angles. Pure math in input/aimAssist.ts.
   */
  private stepAimAssist(s: PlayerState, alpha: number, adsT: number, dt: number): void {
    const lookStick = this.input.takePadLook();
    const world = this.view?.world;
    if (!s.alive || !world) {
      this.aimAssist.reset();
      this.input.setPadAssistScale(1);
      return;
    }
    const pad = this.input.currentSettings.pad;
    const me = this.myId;
    const eye = {
      x: this.prevPos.x + (s.pos.x - this.prevPos.x) * alpha,
      y:
        this.prevPos.y +
        (s.pos.y - this.prevPos.y) * alpha +
        eyeHeight(s.stance === 'crouch' ? 'crouch' : 'stand'),
      z: this.prevPos.z + (s.pos.z - this.prevPos.z) * alpha,
    };
    const r = this.aimAssist.update({
      enabled: pad.aimAssist,
      strength: pad.aimAssistStrength / 100,
      usingPad: this.input.usingPad,
      eye,
      yaw: this.input.yaw,
      pitch: this.input.pitch,
      ads: adsT >= AIM_ASSIST.adsThreshold,
      lookStick,
      moveStick: this.input.padMoveMag,
      dt,
      // v14: never assist onto a teammate.
      targets: this.interp?.players.filter((p) => p.id !== me && !this.teams.isMate(p.id)) ?? [],
      visible: (from, to) => {
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const dz = to.z - from.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 1e-3) return true;
        const hit = raycastWorld(world, from, { x: dx / dist, y: dy / dist, z: dz / dist }, dist);
        return !hit || hit.dist >= dist - 0.05;
      },
    });
    this.input.setPadAssistScale(r.lookScale);
    if (r.dYaw !== 0 || r.dPitch !== 0)
      this.input.setLook(this.input.yaw + r.dYaw, this.input.pitch + r.dPitch);
  }

  /**
   * Cosmetic pellet stop: distance to the first remote player (as drawn, at the interpolated tick)
   * that a ray hits, skipping `ignore` and ourselves. Hits and damage still come from the server.
   */
  private readonly rayHitsRemotePlayer = (
    origin: V3,
    dir: V3,
    maxDist: number,
    ignore: PlayerId | null,
  ): number | null => {
    let best: number | null = null;
    for (const p of this.interp?.players ?? []) {
      if (!p.alive || p.id === ignore || p.id === this.myId) continue;
      const h = raycastHitboxes(
        origin,
        dir,
        hitboxesAt(p.pos, p.crouching ? 'crouch' : 'stand'),
        best ?? maxDist,
      );
      if (h) best = h.dist;
    }
    return best;
  };

  /**
   * Throwable sounds and the explosion flash for projectile cues the view has reached (v11). Our
   * own throws already played their whoosh from prediction; everything after that (stick, hit,
   * explosion) is the server's and positional.
   */
  private playProjectileCues(viewTick: number): void {
    for (const c of this.projectileCues.take(viewTick)) {
      const { p } = c;
      if (c.type === 'thrown') {
        // A rocket's launch sound comes with its shot entry; only throws whoosh.
        if (p.ownerId !== this.myId && p.kind !== 'rocket') this.audio.remoteThrow(p.pos);
      } else if (c.type === 'stuck') {
        if (p.kind === 'grenade') this.audio.grenadeStick(p.pos);
        else this.audio.knifeHit(p.pos);
      } else if (p.kind === 'knife') {
        this.audio.knifeHit(p.pos);
      } else {
        this.audio.grenadeExplosion(p.pos);
        this.projectiles.explode(p.pos, this.time);
        const me = this.predictor?.state;
        if (me?.alive) {
          const d = Math.hypot(p.pos.x - me.pos.x, p.pos.y - me.pos.y - 1, p.pos.z - me.pos.z);
          this.shake.add(shakeStrength(d));
        }
      }
    }
  }

  /**
   * Flame emitters for this frame (s15): our own stream out of the first-person nozzle, every remote
   * player with the `flaming` bit (from their eye along their aim), and a burning body for every
   * remote player on fire. Streams stop at the first wall (one ray each). Flaming enemies ping the
   * radar like firing ones. Jetpack plumes (s17): every remote player with the `jetting` bit, and our
   * own (from `jetFeet`, our feet while thrusting; it sits behind and below the camera, so we only
   * see it looking down).
   */
  private flameEmitters(
    world: PhysicsWorld,
    ownFlaming: boolean,
    look: { yaw: number; pitch: number },
    now: number,
    jetFeet: V3 | null = null,
  ): FlameEmitter[] {
    const out: FlameEmitter[] = [];
    const jet = (key: string, feet: V3, yaw: number, crouching: boolean) => {
      // From the small of the back: 0.25 m behind the body axis, exhaust down and a little back.
      const bx = Math.sin(yaw) * 0.25;
      const bz = Math.cos(yaw) * 0.25;
      out.push({
        key,
        kind: 'jet',
        origin: { x: feet.x + bx, y: feet.y + (crouching ? 0.6 : 0.95), z: feet.z + bz },
        dir: { x: bx * 1.2, y: -0.95, z: bz * 1.2 },
      });
    };
    if (jetFeet) jet('jet:me', jetFeet, look.yaw, false);
    const stream = (key: string, from: V3, yaw: number, pitch: number) => {
      const dir = viewDir(yaw, pitch);
      // From the nozzle: a little right of and below the eye, out in front.
      const origin = defaultNozzle(from, yaw, dir);
      const hit = raycastWorld(world, origin, dir, FLAME.rangeM);
      out.push({ key, kind: 'stream', origin, dir, maxDist: hit ? hit.dist : FLAME.rangeM });
    };
    if (ownFlaming) {
      // s18: from the real eye (the camera; `camPos` is the feet, which put the stream under the
      // floor) and out of the first-person nozzle, to the wall or FLAME.rangeM from the eye.
      const cam = this.fp.camera.position;
      const eye = { x: cam.x, y: cam.y, z: cam.z };
      const dir = viewDir(look.yaw, look.pitch);
      const nozzle =
        this.viewmodel.muzzleWorld(this.fp.camera) ?? defaultNozzle(eye, look.yaw, dir);
      const hit = raycastWorld(world, eye, dir, FLAME.rangeM);
      out.push(ownStreamEmitter('stream:me', eye, dir, nozzle, hit ? hit.dist : FLAME.rangeM));
    }
    for (const p of this.interp?.players ?? []) {
      if (p.id === this.myId || !p.alive) continue;
      const stance = p.crouching ? 'crouch' : 'stand';
      if (p.flaming) {
        stream(
          `stream:${p.id}`,
          { x: p.pos.x, y: p.pos.y + eyeHeight(stance), z: p.pos.z },
          p.yaw,
          p.pitch,
        );
        if (!this.teams.isMate(p.id)) this.radarPings.record(p.id, p.pos.x, p.pos.z, now);
      }
      if (p.jetting) jet(`jet:${p.id}`, p.pos, p.yaw, p.crouching);
      if (p.burning)
        out.push({
          key: `burn:${p.id}`,
          kind: 'burn',
          origin: { x: p.pos.x, y: p.pos.y + eyeHeight(stance) * 0.55, z: p.pos.z },
          dir: { x: 0, y: 1, z: 0 },
        });
    }
    return out;
  }

  /** Tracers for queued remote shots whose snapshot tick the interpolated view has reached. */
  private drawRemoteShots(now: number): void {
    const frame = this.interp;
    if (!frame || this.remoteShots.length === 0) return;
    // Shots more than a second behind the view (e.g. a stall) are dropped, not replayed in a burst.
    this.remoteShots = this.remoteShots.filter((q) => q.tick > frame.tick - 60);
    while (this.remoteShots.length > 0 && this.remoteShots[0]!.tick <= frame.tick) {
      const { shot } = this.remoteShots.shift()!;
      const shooter = frame.players.find((p) => p.id === shot.shooterId);
      // Radar pings are for enemies only; teammates are always on the radar anyway (v14).
      if (shooter && !this.teams.isMate(shot.shooterId))
        this.radarPings.record(shot.shooterId, shooter.pos.x, shooter.pos.z, now);
      if (!shooter || !this.effects) continue;
      const origin = {
        x: shooter.pos.x,
        y: shooter.pos.y + eyeHeight(shooter.crouching ? 'crouch' : 'stand'),
        z: shooter.pos.z,
      };
      // A pellet gun: the wire carries the blast's centre only. The pattern is the sim's own
      // (`pelletDirections`, hip or aimed cone from the shooter's ADS flag) with a cosmetic seed
      // (the shooter's shotIndex isn't sent), so it looks right without being the exact rays the
      // server resolved.
      const stats = weaponStats(shot.weapon);
      if (stats.projectile) {
        // A rocket launch: the sound only; the rocket is drawn from the projectile block.
        this.audio.remoteShot(shot.weapon, origin);
        continue;
      }
      const pellets = stats.pellets
        ? pelletDirections(
            shot.shooterId,
            this.remoteBlastSeed++,
            shot.yaw,
            shot.pitch,
            shooter.ads ? stats.adsSpreadDeg : stats.hipSpreadDeg,
            stats.pellets,
          )
        : undefined;
      this.effects.shot({ origin, dir: viewDir(shot.yaw, shot.pitch), pellets }, now, {
        playerHitDist: shot.hitDist,
        flash: false,
        shooterId: shot.shooterId,
      });
      this.audio.remoteShot(shot.weapon, origin);
    }
  }

  private localFrame(now: number, effZoom: number): LocalFrame {
    const s = this.predictor!.state;
    const own = this.ownEntry;
    const net = this.opts.net;
    const primary = s.weapon.primaryAmmo;
    const pistol = s.weapon.pistolAmmo;
    const hfov = 2 * Math.atan(Math.tan((this.fp.fovSetting * DEG2RAD) / 2) / effZoom) * RAD2DEG;
    return {
      serverTick: net.clock.synced ? net.clock.serverTick(now) : 0,
      pingMs: net.pingMs,
      fps: this.fps.fps || null,
      alive: s.alive,
      health: s.health,
      shield: s.shield,
      weapon: heldWeapon(s),
      cls: s.weapon.primary,
      mag: primary.mag,
      reserve: primary.reserve,
      pistolMag: pistol.mag,
      pistolReserve: pistol.reserve,
      secondary: s.weapon.secondary,
      special: s.weapon.specialAmmo ? { ...s.weapon.specialAmmo } : null,
      burning: s.alive && (own?.burning ?? false),
      grenades: s.weapon.grenades,
      knives: s.weapon.knives,
      jetFuel: s.jetFuel / JET_FUEL_TICKS,
      jetting: isJetting(s),
      adsT: s.alive ? s.weapon.adsT : 0,
      spreadDeg: currentSpreadDeg(s),
      hfovDeg: hfov,
      yaw: this.input.yaw,
      spawnProtected: own?.spawnProtected ?? false,
      reloading: s.weapon.reloadEndTick !== null,
      interactPrompt: this.interactPrompt(s),
      radar: { x: s.pos.x, z: s.pos.z, pings: this.radarPings.list, mates: this.radarMates() },
    };
  }

  /** v14 TDM: living teammates at the interpolated view, for the radar (empty in FFA). */
  private radarMates(): { id: PlayerId; x: number; z: number }[] {
    if (!this.teams.active || !this.interp) return [];
    return this.interp.players
      .filter((p) => p.alive && this.teams.isMate(p.id))
      .map((p) => ({ id: p.id, x: p.pos.x, z: p.pos.z }));
  }

  /**
   * "Hold E" prompt for a different-class drop in reach (same rule as the server's swap), or a
   * warning while someone's sticky grenade is stuck to us.
   */
  private interactPrompt(s: PlayerState): string | null {
    if (!s.alive || !this.interp) return null;
    if (this.interp.projectiles.some((p) => p.stuckTo === this.myId && !p.ended))
      return 'Sticky grenade on you!';
    for (const d of this.interp.drops) {
      if (d.cls === s.weapon.primary || isSpecialWeaponId(d.cls)) continue; // walk-over, no prompt
      const h = Math.hypot(d.pos.x - s.pos.x, d.pos.z - s.pos.z);
      if (h <= INTERACT_RADIUS_M && Math.abs(d.pos.y - s.pos.y) <= INTERACT_HEIGHT_M)
        return `Hold E — swap for ${WEAPONS[d.cls as ClassId].name}`;
    }
    return null;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    for (const c of this.cleanups) c();
    this.audio.reset();
    this.lock.dispose();
    this.view?.dispose();
    this.effects?.dispose();
    this.viewmodel.dispose();
    this.avatars.dispose();
    this.drops.dispose();
    this.pickups.dispose();
    this.projectiles.dispose();
    this.flames.dispose();
    this.gr.dispose();
  }
}
