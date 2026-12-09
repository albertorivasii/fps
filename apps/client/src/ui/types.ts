// The N <-> F seam (agreed with track N). N forwards server JSON messages and one LocalFrame per
// render frame; F owns every screen and all lobby/scoreboard/kill-feed bookkeeping.
import type {
  ClassId,
  MatchSettings,
  PlayerId,
  SecondaryId,
  TeamId,
  ServerJsonMessage,
  SpecialWeaponId,
  WeaponId,
} from '@game/shared';
import type { InputSettings } from '../input/inputState';
import type { RadarMate, RadarPing } from './radar';
import type { PresetId } from '../render/presets';

/** What the UI asks the game to do. Track N implements these by sending protocol messages. */
export interface UiActions {
  /** Open the socket and send Join. */
  join(nickname: string, inviteCode: string): void;
  selectClass(cls: ClassId): void;
  /**
   * v15 (s17): the secondary (pistol or revolver) for the next spawn. Optional until main.ts wires
   * it (`net?.send({ t: 'selectSecondary', secondary })`).
   */
  selectSecondary?(secondary: SecondaryId): void;
  /** v7: ask for palette color `color` (index into PLAYER_COLORS). The server grants it only if free. */
  selectColor(color: number): void;
  /**
   * v14 Team Deathmatch: ask to move to `team` (the server checks the balance rule). Optional until
   * main.ts wires it (`net?.send({ t: 'selectTeam', team })`).
   */
  selectTeam?(team: TeamId): void;
  updateSettings(s: MatchSettings): void;
  startMatch(): void;
  kick(playerId: PlayerId): void;
  /** Esc menu "Leave": close the socket. The UI shows the Join screen. */
  leave(): void;
  /** Esc menu "Resume": request pointer lock. */
  resume(): void;
  /** v8 text chat: send a line (already cleaned; the server cleans it again). */
  chat(text: string): void;
}

/** Local, per-frame game state from track N (prediction + own snapshot extras). */
export interface LocalFrame {
  /** Estimated current server tick (match timer, countdown). */
  serverTick: number;
  pingMs: number | null;
  fps: number | null;
  alive: boolean;
  health: number;
  shield: number;
  weapon: WeaponId;
  /** The primary carried this life (state.weapon.primary); can differ from the selected class after a drop swap. */
  cls: ClassId;
  mag: number;
  reserve: number;
  pistolMag: number;
  pistolReserve: number;
  /** v15 (s17): the gun in the secondary slot this life (absent = pistol). */
  secondary?: SecondaryId;
  /**
   * The special-slot gun and its ammo (Rocket Launcher rockets, or the Flamethrower's fuel in `mag`),
   * or null/absent when the player has none. `weapon` absent = the Rocket Launcher.
   */
  special?: { weapon?: SpecialWeaponId; mag: number; reserve: number } | null;
  /** s15: on fire from a flamethrower (screen-edge orange tint). */
  burning?: boolean;
  /** v11 throwables carried (absent = not known, e.g. the offline sandbox). */
  grenades?: number;
  knives?: number;
  /** s17 jetpack fuel, 0..1 of a full tank (absent = not known). */
  jetFuel?: number;
  /** s17: jetpack thrust on this frame. */
  jetting?: boolean;
  /** ADS progress 0..1. */
  adsT: number;
  /** Current spread cone (degrees), from shared currentSpreadDeg. */
  spreadDeg: number;
  /** Current horizontal FOV in degrees including ADS zoom. */
  hfovDeg: number;
  /** View yaw in radians (D35). */
  yaw: number;
  spawnProtected: boolean;
  reloading: boolean;
  /** e.g. "Hold E — swap for SMG", or null. */
  interactPrompt: string | null;
  /**
   * Radar (doc 11): your predicted position (m) and the firing enemies; in TDM (v14) also your living
   * teammates' positions, always shown. No radar when absent.
   */
  radar?: { x: number; z: number; pings: readonly RadarPing[]; mates?: readonly RadarMate[] };
}

/** Saved in localStorage (doc 11 Settings). */
export interface ClientSettings {
  input: InputSettings;
  /** Horizontal FOV at 16:9, 70..110 (D62). */
  fovDeg: number;
  preset: PresetId;
  showFps: boolean;
  showPing: boolean;
  /** Damage numbers next to the hit marker (doc 11), default on. */
  showDamageNumbers: boolean;
  /** Master volume, 0..100 (sound effects, post-v1 audio). */
  masterVolume: number;
  /** Sound-effects volume, 0..100. */
  sfxVolume: number;
}

export interface GameUi {
  /** Forward every JSON message from the server. */
  onServerMessage(msg: ServerJsonMessage): void;
  /** The socket closed (or failed to open). Shows the Join screen with the reason. */
  onDisconnect(reason: string): void;
  setFrame(f: LocalFrame): void;
  /** The 'scoreboard' binding (Tab) is held. */
  setScoreboardHeld(held: boolean): void;
  /** Call when pointer lock is lost during play: opens the Esc menu. */
  openMenu(): void;
  /** Closes the Esc menu without asking for pointer lock (controller Start; doc 07 "Controller"). */
  closeMenu(): void;
  /** The Esc menu (or settings from it) is showing. */
  readonly menuOpen: boolean;
  /** False while any screen or menu needs the mouse. Don't request pointer lock then. */
  readonly wantsPointerLock: boolean;
  readonly settings: ClientSettings;
  onSettingsChange(cb: (s: ClientSettings) => void): () => void;
  destroy(): void;
}
