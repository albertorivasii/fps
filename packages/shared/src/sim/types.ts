// Simulation state. Owned by track C; shape agreed in M0 so client, server, and combat can build against it.
// All timers are absolute server ticks (shared never reads a clock). Angles are radians.
import type {
  ClassId,
  KillWeapon,
  SecondaryId,
  SpecialWeaponId,
  WeaponId,
} from '../config/weapons';
import type { ThrowableKind } from '../config/throwables';
import type { InputCmd, PlayerId } from '../protocol/types';
import type { V3 } from '../math/vec3';

export type { InputCmd };

export type Stance = 'stand' | 'crouch';
/**
 * 'special' = the map-pickup gun (Rocket Launcher or Flamethrower), only while `WeaponState.specialAmmo`
 * is set.
 */
export type ActiveSlot = 'primary' | 'pistol' | 'special';

export interface AmmoState {
  mag: number;
  reserve: number;
}

/** Ammo of the special-slot gun, and which gun it is (s15: the slot holds one of several). */
export interface SpecialAmmo extends AmmoState {
  weapon: SpecialWeaponId;
}

/**
 * Afterburn (s15, `FLAME`): a player the flame touched keeps burning. Server-side; the snapshot only
 * carries "burning" as a player flag.
 */
export interface BurnState {
  /** Who set them on fire last (credited for an afterburn kill). */
  ownerId: PlayerId;
  /** The next afterburn damage tick. */
  nextTick: number;
  /** Burning stops after this tick (refreshed while in the flame). */
  untilTick: number;
}

export interface MantleState {
  startTick: number;
  endTick: number;
  /** Feet position when the mantle started. */
  from: V3;
  /** Feet position standing on the ledge (a window vault: on the floor beyond the window). */
  to: V3;
  /**
   * Window vaults only: feet height while passing over the sill. Absent for a ledge mantle.
   * In-memory only (mantles are not on the wire; both sides simulate them).
   */
  over?: number;
}

export interface WeaponState {
  /** Primary carried this life. Starts as the selected class; changes on a hold-E drop swap. */
  primary: ClassId;
  active: ActiveSlot;
  primaryAmmo: AmmoState;
  /** Ammo of the secondary slot (the slot keeps its old name `pistol`; s17: pistol or revolver). */
  pistolAmmo: AmmoState;
  /** s17: the gun in the secondary (`'pistol'`) slot this life. Set at spawn from `PlayerState.secondary`. */
  secondary: SecondaryId;
  /**
   * The special-slot gun (Rocket Launcher or Flamethrower) and its ammo (flamethrower: fuel), or null
   * when the player doesn't carry one. Given by a map pickup or a special drop; removed once spent.
   */
  specialAmmo: SpecialAmmo | null;
  /** Earliest tick the active gun may fire again (fire interval). */
  nextFireTick: number;
  /** Tick the current reload finishes, or null if not reloading. Applies to `active`. */
  reloadEndTick: number | null;
  /** Tick the current swap finishes, or null. Can't fire or reload during a swap. */
  swapEndTick: number | null;
  /** Can't fire before this tick: set when sprinting stops (sprint-out) and by mantles/ladders. */
  sprintOutEndTick: number;
  /** Earliest tick melee may be used again. */
  meleeReadyTick: number;
  /** ADS progress: 0 = hipfire, 1 = fully aimed. Advances by dt / adsSec. */
  adsT: number;
  /** Total shots fired this life. Seeds spread/recoil via hash(playerId, shotIndex). */
  shotIndex: number;
  /** Consecutive shots without a pause (spread growth). */
  burstCount: number;
  /** Semi/bolt: a buffered early press fires on any tick up to this one (D101a). -1 = none. */
  fireBufferUntilTick: number;
  /** Current recoil offset added to the view (radians). Recovers toward 0. */
  recoilPitch: number;
  recoilYaw: number;
  /**
   * Part of `recoilPitch` the player has already cancelled by pulling the view down (radians,
   * 0..recoilPitch). Recovery stops there, so the view never drops below where it was held.
   */
  recoilComp: number;
  /**
   * Set on the tick recoil settles with `recoilComp` left over: the next step removes this much from
   * `recoilPitch`, and the client adds the same to its look pitch right after predicting this step,
   * so the view stays put and the offset returns to 0 (radians, 0 = nothing pending).
   */
  recoilFold: number;
  /** `PlayerState.pitch` at the previous weapon step (measures the player's own pitch movement). */
  lastPitch: number;
  /** Sticky grenades carried (GRENADE.perLife at spawn). Own snapshot entry (v11). */
  grenades: number;
  /** Throwing knives carried (KNIFE.perLife at spawn, +1 for taking a stuck one back). v11. */
  knives: number;
  /** Earliest tick another throw may happen (THROW.cooldownSec). */
  nextThrowTick: number;
  /**
   * Flame guns (s15): the fuel unit burned last keeps the flame going until this tick (exclusive).
   * The player is flaming at tick T when T < flameEndTick. 0 = not flaming.
   */
  flameEndTick: number;
}

export interface PlayerState {
  id: PlayerId;
  /** Class selected for the next spawn (SelectClass). The current life's gun is `weapon.primary`. */
  cls: ClassId;
  /** s17: secondary selected for the next spawn (SelectSecondary). This life's is `weapon.secondary`. */
  secondary: SecondaryId;
  alive: boolean;
  /** Feet position (bottom of the capsule), meters. */
  pos: V3;
  vel: V3;
  yaw: number;
  pitch: number;
  grounded: boolean;
  stance: Stance;
  sprinting: boolean;
  /**
   * Fraction of top speed currently lost, 0..1 (MOVEMENT.reversalSlow / landingSlow). Recovers every
   * step. Not on the wire: the client predicts it, and a wrong value heals itself as it decays.
   */
  moveSlow: number;
  /**
   * Ticks of slide left (MOVEMENT.slide*), 0 = not sliding. Counts down once per step, so it doesn't
   * depend on which server tick an input lands on. Sent in the own snapshot entry (v9).
   */
  slideTicks: number;
  /** Steps until another slide may start (counts down while not sliding). Own entry (v9). */
  slideCooldownTicks: number;
  /**
   * Jetpack fuel (s17, `JETPACK`), in ticks of thrust: full = `JET_FUEL_TICKS`. Server-authoritative;
   * own snapshot entry (v15).
   */
  jetFuel: number;
  /** Ticks the current jetpack thrust has been held (s18; capped at 255), 0 = not thrusting. Own entry (v15). */
  jetTicks: number;
  /** Steps on the ground before fuel starts refilling (set by every thrust tick). Own entry (v15). */
  jetDelayTicks: number;
  /** Index into `map.ladders`, or -1 when not on a ladder. */
  ladder: number;
  mantle: MantleState | null;
  health: number;
  shield: number;
  /** Tick of the last damage taken (shield regen delay). -Infinity if never. */
  lastDamageTick: number;
  /** Spawn protection ends at this tick (or earlier, when the player fires). */
  spawnProtectedUntilTick: number;
  /** Buttons from the previous processed input, for edge detection (semi-auto, jump, swap). */
  prevButtons: number;
  weapon: WeaponState;
  /** Afterburn (s15): set on fire by a flamethrower, or null. Cleared on spawn and death. */
  burn: BurnState | null;
}

/** One shot produced by stepWeapon. The server resolves it with lag compensation. */
export interface ShotFired {
  weapon: WeaponId;
  shotIndex: number;
  /** Eye position the ray starts from. */
  origin: V3;
  /** Unit direction after spread and recoil. For a pellet gun: the centre of the blast. */
  dir: V3;
  /**
   * Pellet guns only: the unit direction of every pellet (the blast is one ShotFired). The server
   * resolves each one as its own ray; the client draws one tracer per pellet.
   */
  pellets?: V3[];
}

export interface WeaponStepResult {
  shots: ShotFired[];
  /** True on the tick a melee swing happens. The server runs the sweep. */
  melee: boolean;
  reloadStarted: boolean;
  reloadFinished: boolean;
  swapStarted: boolean;
  /** The throwable thrown this step (`stepThrow`), or null. The server spawns the projectile. */
  thrown: ThrowableKind | null;
  /** s15: true on every tick a flame gun is burning (trigger held with fuel). The server burns the cone. */
  flaming: boolean;
}

/** Damage about to be applied. `base` is the body damage after range falloff. */
export interface Damage {
  base: number;
  weapon: KillWeapon;
  tick: number;
}

export interface DamageResult {
  /** Total HP removed (shield + health). Counts toward "damage dealt". */
  dealt: number;
  shieldDealt: number;
  healthDealt: number;
  killed: boolean;
  /** True when this hit took the shield to 0 (shield-break flash). */
  shieldBroken: boolean;
}
