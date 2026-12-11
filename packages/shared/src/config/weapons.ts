// Weapon, melee, ammo, and drop tuning (docs 08 and 09). The runtime source of truth.
// If you change a number here, update the doc in the same commit.
import type { ThrowableKind } from './throwables';

/** Primary classes a player can pick (D19). Wire index = position in this array. */
export const CLASS_IDS = ['sniper', 'ar', 'smg', 'shotgun'] as const; // s13: shotgun is a class
export type ClassId = (typeof CLASS_IDS)[number];

/** Every gun. Wire index (`Snapshot.weapon`) = position in this array. New guns go at the end. */
export const WEAPON_IDS = [
  'sniper',
  'ar',
  'smg',
  'pistol',
  'shotgun',
  'rocket',
  'flamethrower', // s15 (v13)
  'revolver', // s17 (v15): the alternative secondary
] as const;
export type WeaponId = (typeof WEAPON_IDS)[number];

/**
 * Secondaries (s17): the gun in the secondary slot (the `'pistol'` slot in `WeaponState`), picked
 * independently of the class and applied at the next spawn. Wire index (own snapshot entry
 * `secondary`) = position in this array. New ones go at the end.
 */
export const SECONDARY_IDS = ['pistol', 'revolver'] as const;
export type SecondaryId = (typeof SECONDARY_IDS)[number];
export const DEFAULT_SECONDARY: SecondaryId = 'pistol';
/** True for a gun that can sit in the secondary slot. */
export const isSecondaryId = (w: unknown): w is SecondaryId =>
  typeof w === 'string' && (SECONDARY_IDS as readonly string[]).includes(w);

/**
 * Map-pickup weapons: carried in the extra "special" slot next to the class primary and the pistol,
 * never a spawn loadout. The Rocket Launcher (s13; the Super Shotgun until it became a class) and
 * the Flamethrower (s15). The slot holds one of them at a time: taking another replaces it.
 */
export const SPECIAL_WEAPON_IDS = ['rocket', 'flamethrower'] as const;
export type SpecialWeaponId = (typeof SPECIAL_WEAPON_IDS)[number];
/** True for the special-slot (map pickup) guns. */
export const isSpecialWeaponId = (w: string): w is SpecialWeaponId =>
  (SPECIAL_WEAPON_IDS as readonly string[]).includes(w);

/**
 * What a weapon drop can be. Wire index (`Snapshot.drops[].cls`) = position in this array:
 * sniper, ar, smg, shotgun (a class since s13, index unchanged), rocket, flamethrower (v13).
 */
export const DROP_WEAPON_IDS = [...CLASS_IDS, ...SPECIAL_WEAPON_IDS] as const;
export type DropWeaponId = (typeof DROP_WEAPON_IDS)[number];

/** What can appear as the cause of a kill: a gun, melee, or (v11) a throwable. */
export type KillWeapon = WeaponId | 'melee' | ThrowableKind;

/** True for the guns in `WEAPONS` (not melee or a throwable). */
export const isWeaponId = (w: string): w is WeaponId =>
  (WEAPON_IDS as readonly string[]).includes(w);

export const DEFAULT_CLASS: ClassId = 'ar'; // doc 06: "Everyone picks a class in the lobby (default: AR)"

export type FireMode = 'bolt' | 'auto' | 'semi';

export interface Falloff {
  /** Full damage up to this distance (m). */
  startM: number;
  /** Damage reaches `minMult` at this distance (m) and stays there beyond it. Linear in between. */
  endM: number;
  minMult: number;
}

export interface WeaponStats {
  name: string;
  role: 'long' | 'medium' | 'short' | 'sidearm' | 'power';
  fireMode: FireMode;
  /** Minimum seconds between shots (semi: max rate). */
  fireIntervalSec: number;
  bodyDamage: number;
  headMultiplier: number;
  /**
   * Body damage zones (lines in `HITBOX`, measured from the feet; see `bodyZoneMultiplier`).
   * `legMultiplier`: body hits below the waist (`legTop`). Omitted = 1.
   */
  legMultiplier?: number;
  /**
   * Wall penetration (s14): every wall a bullet passes through multiplies its damage by this. Every
   * map wall is penetrable. Omitted = the weapon can't shoot through walls (projectiles never do).
   */
  wallMultiplier?: number;
  /**
   * Body hits below the bottom of the chest (`chestBottom`): stomach, hips and legs (s12). Omitted = 1.
   * When both are set, `legMultiplier` wins below the waist.
   */
  lowerBodyMultiplier?: number;
  falloff: Falloff | null;
  magSize: number;
  spareMags: number;
  reloadSec: number;
  adsSec: number;
  /** FOV is divided by this while fully aimed. */
  adsZoom: number;
  /** Sniper: full-screen scope overlay and hidden viewmodel while aimed. */
  scopeOverlay: boolean;
  /** Cone angle in degrees (full cone diameter is not implied; treat as max deviation from center). */
  hipSpreadDeg: number;
  adsSpreadDeg: number;
  moveSpeedMult: number;
  /** Recoil (proposed by track S, not in doc 08; track C tunes). Vertical kick per shot in degrees. */
  recoilKickDeg: number;
  /** Max seeded horizontal wobble per shot, degrees (proposed). */
  recoilWobbleDeg: number;
  /** Recovery toward original aim once firing stops, degrees per second (proposed). */
  recoilRecoverDegPerSec: number;
  /**
   * Fraction of `recoilRecoverDegPerSec` that still applies while holding auto fire (D101c), so recoil
   * climbs slower than the raw kick. 0 = no recovery until you stop firing.
   */
  recoilRecoverWhileFiringFrac: number;
  /**
   * s21 learnable side pattern: shot n of a held burst also turns the aim sideways by
   * `recoilDriftDeg * cos(2π n / recoilDriftPeriodShots)` (yaw: + = left, − = right). Summed over a burst it sways
   * one way, back through center and the other way, peaking at `recoilDriftDeg * period / 2π`. Omitted = none.
   */
  recoilDriftDeg?: number;
  recoilDriftPeriodShots?: number;
  /** Spread multiplier while walking. Omitted = `SPREAD.movingMult`. */
  spreadMovingMult?: number;
  /** Sustained-fire spread growth per consecutive shot. Omitted = `SPREAD.perShotGrowth`. */
  spreadPerShotGrowth?: number;
  /**
   * Shotguns only. One trigger pull fires this many hitscan pellets inside the spread cone
   * (`sim/shotgun.ts`). `bodyDamage`, `headMultiplier` and `falloff` then apply per pellet, and the
   * cone is fixed: `hipSpreadDeg` → `adsSpreadDeg` by ADS only, no movement or burst growth.
   * Absent = a normal single-ray gun.
   */
  pellets?: number;
  /** Rounds one trigger pull takes from the magazine (both barrels = 2). Default 1. */
  roundsPerShot?: number;
  /**
   * Rocket-style guns: a shot launches a server-simulated projectile of this kind (`ROCKET` in `config/throwables.ts`)
   * instead of a hitscan ray. Absent = hitscan.
   */
  projectile?: 'rocket';
  /**
   * Flame guns (s15): while the trigger is held the gun burns a cone in front of it every tick
   * (`FLAME` in `config/flame.ts`) instead of firing rays. Each "shot" (one per fire interval) only
   * burns one unit of fuel from the magazine. Absent = not a flame gun.
   */
  flame?: boolean;
  /**
   * s17: the gun can't aim down sights (Revolver). The ADS button does nothing: `adsT` stays 0, so no
   * zoom, no ADS spread, no ADS animation, and holding it doesn't turn a sprint into an aimed sprint. `adsSec`/`adsZoom`/`adsSpreadDeg` are then unused.
   */
  noAds?: boolean;
  /** s17: seconds to bring this gun up when swapping to it. Omitted = `HANDLING.swapSec`. */
  swapSec?: number;
  /**
   * A reload may start and keep going while sprinting (SMG, D146). Default false: sprinting cancels
   * a reload and blocks starting one. Firing is blocked while sprinting either way (an aimed sprint,
   * Sprint held while aiming, is not sprinting: the gun is up; s17).
   */
  reloadWhileSprinting?: boolean;
}

export const WEAPONS = {
  sniper: {
    name: 'Sniper Rifle',
    role: 'long',
    fireMode: 'bolt',
    fireIntervalSec: 1.1,
    bodyDamage: 250, // one shot from the bottom of the chest up (150 HP)
    wallMultiplier: 0.85, // s14: 212 through one wall, still a one-shot
    headMultiplier: 1.0,
    lowerBodyMultiplier: 0.5, // 125 below the chest (stomach, hips, legs): two shots (s12; D146 legs only)
    falloff: null,
    magSize: 5,
    spareMags: 3,
    reloadSec: 2.8,
    adsSec: 0.32, // s19: 20% faster (D146 0.4, D100 0.5)
    adsZoom: 4,
    scopeOverlay: true,
    hipSpreadDeg: 8,
    adsSpreadDeg: 0.3, // D100 (was 0)
    moveSpeedMult: 0.92,
    recoilKickDeg: 4,
    recoilWobbleDeg: 0.5,
    recoilRecoverDegPerSec: 8,
    recoilRecoverWhileFiringFrac: 0,
  },
  ar: {
    name: 'Assault Rifle',
    role: 'medium',
    fireMode: 'auto',
    fireIntervalSec: 0.1, // 600 RPM
    wallMultiplier: 0.8, // s14: 30 through one wall (D190)
    bodyDamage: 38, // D190 (D168 34, D167 45, D161 50): 4 body (300 ms) to ~42 m, 3 head (57)
    headMultiplier: 1.5,
    falloff: { startM: 40, endM: 70, minMult: 0.85 }, // D190 (D168 30 -> 60 m, 0.9): 4 body to ~42 m, 5 beyond
    magSize: 30,
    spareMags: 3,
    reloadSec: 2.3,
    adsSec: 0.22,
    adsZoom: 1.3,
    scopeOverlay: false,
    hipSpreadDeg: 1.8, // S5 accuracy pass (was 3.0)
    adsSpreadDeg: 0.1, // was 0.4
    moveSpeedMult: 1.0,
    // s21 archetype: a heavy, steady climb with a learnable sway (right, then back left); little noise.
    recoilKickDeg: 0.32, // s21 (was 0.2): 3.2°/s
    recoilWobbleDeg: 0, // s22: no random side movement (s21 0.06): recoil is all pattern
    recoilDriftDeg: -0.1, // s21: right first, then back left; ±0.48° over a magazine
    recoilDriftPeriodShots: 30,
    recoilRecoverDegPerSec: 10,
    recoilRecoverWhileFiringFrac: 0, // was 0.25: the climb is now just the kick
    spreadMovingMult: 1, // walking and strafing cost no accuracy
    spreadPerShotGrowth: 0, // no bloom: recoil is the only thing to control
  },
  smg: {
    name: 'SMG',
    role: 'short',
    fireMode: 'auto',
    fireIntervalSec: 0.0667, // 900 RPM (66.7 ms)
    wallMultiplier: 0.5, // s14: 20 through one wall
    bodyDamage: 40, // S9 (was 27, D147): 4 body / 3 head (56) on 150 HP; 4 body to ~12 m
    headMultiplier: 1.4,
    falloff: { startM: 12, endM: 25, minMult: 0.6 }, // D190 (D168 10 -> 22 m, 0.5): 5 body to ~20 m, AR wins from ~20 m
    magSize: 32,
    spareMags: 3,
    reloadSec: 1.9,
    adsSec: 0.15,
    adsZoom: 1.15,
    scopeOverlay: false,
    hipSpreadDeg: 1.3, // S5 accuracy pass (was 2.5)
    adsSpreadDeg: 0.3, // was 0.65 (D101b)
    moveSpeedMult: 1.05,
    // s22 archetype: a lighter kick per shot but 900 RPM, and a fast, learnable left-right zig-zag.
    recoilKickDeg: 0.23, // s21 (was 0.17): 3.45°/s
    recoilWobbleDeg: 0, // s22: no random side movement (s21 0.2)
    recoilDriftDeg: 0.3, // s22: left first, a fast learnable zig-zag
    recoilDriftPeriodShots: 10,
    recoilRecoverDegPerSec: 12,
    recoilRecoverWhileFiringFrac: 0, // was 0.25: the climb is now just the kick
    spreadMovingMult: 1, // walking and strafing cost no accuracy
    spreadPerShotGrowth: 0, // no bloom: recoil is the only thing to control
    reloadWhileSprinting: true, // D146
  },
  pistol: {
    name: 'Pistol',
    role: 'sidearm',
    fireMode: 'semi',
    fireIntervalSec: 0.15, // 400 RPM max
    bodyDamage: 30,
    wallMultiplier: 0.5, // s14: 15 through one wall
    headMultiplier: 1.5,
    falloff: { startM: 15, endM: 35, minMult: 0.6 },
    magSize: 12,
    spareMags: 3,
    reloadSec: 1.5,
    adsSec: 0.12,
    adsZoom: 1.1,
    scopeOverlay: false,
    hipSpreadDeg: 2.0,
    adsSpreadDeg: 0.6,
    moveSpeedMult: 1.05,
    recoilKickDeg: 1.2,
    recoilWobbleDeg: 0.3,
    recoilRecoverDegPerSec: 10,
    recoilRecoverWhileFiringFrac: 0,
  },
  // Super Shotgun: a class primary since s13 (a map pickup before). Double barrel: one pull fires both
  // shells as a single 20-pellet blast, then it breaks open to reload. Tuned against 150 HP (50 shield + 100
  // health, S9): a blast centred on the chest always kills out to 10 m (hip or aimed), one aimed at
  // the edge of the body (half a body width off) still does >= 120 there, it never kills past 15 m and
  // is chip damage at 20 m+ (`sim/shotgun.test.ts` pins it; doc 08 has the measured table).
  shotgun: {
    name: 'Super Shotgun',
    role: 'power',
    fireMode: 'semi',
    fireIntervalSec: 0.6, // also how long the empty gun stays in hand after the last blast
    wallMultiplier: 0.5, // s14: per pellet, per wall
    bodyDamage: 18, // per pellet; 20 pellets = 360 point blank. S9 (was 16)
    headMultiplier: 1.0, // pellets get no headshot bonus
    falloff: { startM: 10, endM: 20, minMult: 0.25 }, // per pellet; S9 (was 8 -> 20 x0.3, D147)
    magSize: 2,
    spareMags: 5, // s14: 2 loaded + 10 reserve shells (s13 had 4 spare pairs)
    reloadSec: 1.2, // D147: 20% faster (was 1.5)
    adsSec: 0.2,
    adsZoom: 1.0, // no zoom; aiming only tightens the cone a little
    scopeOverlay: false,
    hipSpreadDeg: 3.0, // the pellet cone (max deviation), fixed; S9 (was 3.5 D147, 4 D146, 6)
    adsSpreadDeg: 2.75, // S9 (was 3.0 D147)
    moveSpeedMult: 1.0,
    recoilKickDeg: 5,
    recoilWobbleDeg: 0.8,
    recoilRecoverDegPerSec: 14,
    recoilRecoverWhileFiringFrac: 0,
    pellets: 20, // s14: one shell (one 20-pellet blast) per trigger pull; was both shells at once
  },
  // Rocket Launcher (s13): the map pickup in the special slot. Each shot launches a rocket projectile
  // (`ROCKET` in `config/throwables.ts`: speed, direct hit, splash); the gun stats here are only handling and ammo.
  rocket: {
    name: 'Rocket Launcher',
    role: 'power',
    fireMode: 'semi',
    fireIntervalSec: 1.0, // also how long the empty launcher stays in hand after the last rocket
    bodyDamage: 0, // damage comes from the rocket (ROCKET.directDamage + splash), not a ray
    headMultiplier: 1.0,
    falloff: null,
    magSize: 1,
    spareMags: 2, // the pickup is 1 loaded + 2 spare = 3 rockets
    reloadSec: 1.6, // s19 (was 2.5)
    adsSec: 0.25,
    adsZoom: 1.5,
    scopeOverlay: false,
    hipSpreadDeg: 0, // rockets fly straight down the crosshair
    adsSpreadDeg: 0,
    moveSpeedMult: 0.9,
    recoilKickDeg: 3,
    recoilWobbleDeg: 0.5,
    recoilRecoverDegPerSec: 10,
    recoilRecoverWhileFiringFrac: 0,
    projectile: 'rocket',
  },
  // Flamethrower (s15): the second special-slot map pickup. The magazine is fuel: 100 units, no spare,
  // no reload; one unit burns every fire interval (3 ticks: 20 per second, 5 s of flame per pickup).
  // Damage comes from the flame cone (`FLAME` in `config/flame.ts`), not from `bodyDamage`.
  flamethrower: {
    name: 'Flamethrower',
    role: 'power',
    fireMode: 'auto',
    fireIntervalSec: 0.05, // one fuel unit per 3 ticks = 20 fuel/s
    bodyDamage: 0, // FLAME.damagePerTick in the cone instead
    headMultiplier: 1.0,
    falloff: null,
    magSize: 100, // fuel
    spareMags: 0, // no reserve, no reload: removed once empty
    reloadSec: 1, // never used (no reserve)
    adsSec: 0.2,
    adsZoom: 1.1,
    scopeOverlay: false,
    hipSpreadDeg: 0,
    adsSpreadDeg: 0,
    moveSpeedMult: 0.95,
    recoilKickDeg: 0,
    recoilWobbleDeg: 0,
    recoilRecoverDegPerSec: 10,
    recoilRecoverWhileFiringFrac: 0,
    flame: true,
  },
  // Revolver (s17): the alternative secondary. One shot kills a full 150 HP player anywhere on the
  // body (head, chest, stomach, arms, legs, feet: no zone multiplier) out to ~38 m, but it is hard to
  // land: no ADS, a 1.5 deg first-shot cone (x1.5 moving, x2.5 in the air), a 0.9 s hammer, a big
  // kick, 6 rounds and a long reload. Doc 08 has the reasoning and the measured hit rates.
  revolver: {
    name: 'Revolver',
    role: 'sidearm',
    fireMode: 'semi',
    fireIntervalSec: 0.9, // a miss costs most of a second
    bodyDamage: 160, // > 150 HP: one shot anywhere on the body, with margin before falloff bites
    wallMultiplier: 0.5, // D187: 80 through one wall, never a one-shot
    headMultiplier: 1.0, // already lethal
    falloff: { startM: 35, endM: 60, minMult: 0.5 }, // one-shot to ~38 m (x0.9375); 80 at 60 m+
    magSize: 6, // cylinder
    spareMags: 3, // 18 reserve: 24 rounds per life
    reloadSec: 2.6, // long: loading six chambers
    adsSec: 0.12, // unused (noAds)
    adsZoom: 1.0, // unused (noAds)
    scopeOverlay: false,
    hipSpreadDeg: 1.5, // its only cone: the first shot is not pinpoint (pistol: hip 2.0, ADS 0.6)
    adsSpreadDeg: 1.5, // unused (noAds); same as hip
    moveSpeedMult: 1.0,
    recoilKickDeg: 6, // big kick; recovers in 0.6 s, before the hammer is back
    recoilWobbleDeg: 1.0,
    recoilRecoverDegPerSec: 10,
    recoilRecoverWhileFiringFrac: 0,
    // Moving x1.5 and airborne x1.5 (s17) come from the shared SPREAD defaults; no burst growth.
    spreadPerShotGrowth: 0,
    noAds: true,
    swapSec: 0.6, // heavier draw than the pistol's 0.35 s
  },
} as const satisfies Record<WeaponId, WeaponStats>;

/** Melee (doc 08, D17). Usable with any weapon held. No headshot multiplier, no lunge. */
export const MELEE = {
  damage: 100,
  rangeM: 2.0,
  cooldownSec: 0.9,
  /** Radius of the short sphere sweep from the eye (proposed by track S; doc 08 says "short sphere sweep"). */
  sweepRadiusM: 0.3,
} as const;

/** Weapon handling shared by all guns (docs 07, 08). */
export const HANDLING = {
  /** Swap time (a gun's `swapSec` overrides it for swaps to that gun). Reloads cancel on swap, keeping ammo. */
  swapSec: 0.35,
  /** Sprinting lowers the weapon. Firing needs this sprint-out delay first. */
  sprintOutSec: 0.2,
  /**
   * s17: once ADS is at least this far in (`adsT`), the sprint-out delay no longer blocks firing, so
   * aiming out of a sprint fires as soon as the sights are half up (AR 0.11 s, sniper 0.2 s).
   */
  adsSkipsSprintOutAt: 0.5,
  /**
   * Semi/bolt: a press this close before the gun is ready is kept and fires on the ready tick (D101a),
   * so a slightly early click isn't lost.
   */
  fireBufferSec: 0.1,
  /** Hold-RMB is the default ADS mode; toggle is a client setting. */
  adsDefaultMode: 'hold',
} as const;

/**
 * Spread modifiers (doc 07/08). Crouch is from doc 07 ("reduces hipfire spread by 25%").
 * The movement/jump/sustained-fire numbers are proposed by track S (doc 08 only says spread grows);
 * track C tunes them.
 */
export const SPREAD = {
  crouchMult: 0.75,
  /** Default; a weapon's `spreadMovingMult` overrides it (AR and SMG: 1). */
  movingMult: 1.5, // proposed
  /**
   * In the air (s17: was 2.5): a little bloom, so a jump shot is viable but never beats standing.
   * Not while jetpack thrust is on: thrusting counts as moving on the ground (`movingMult`).
   */
  airborneMult: 1.5,
  /**
   * Extra spread per consecutive shot, as a fraction of base spread (proposed). Default; a weapon's
   * `spreadPerShotGrowth` overrides it (AR and SMG: 0).
   */
  perShotGrowth: 0.08,
  /** Cap on the sustained-fire growth multiplier (proposed). */
  maxShotGrowthMult: 1.6,
} as const;

/** Ammo rules (doc 09, D23). */
export const AMMO = {
  /**
   * Reserve can never exceed this many mags. Pickups never overfill. A gun that spawns with more
   * spare mags (Super Shotgun class: 4) uses its `spareMags` instead (`reserveCapRounds`).
   */
  reserveCapMags: 3,
  /** Reloading always takes the full reload time (no partial-reload tricks). */
  partialReload: false,
} as const;

/** Weapon drops (doc 09, D24). */
export const DROPS = {
  despawnSec: 30,
  maxDrops: 12,
  /** Walk-over radius for same-class ammo and the pistol mag. */
  pickupRadiusM: 1.0,
  /** The drop gets a soft outline within this distance. */
  outlineRadiusM: 3.0,
  /** Hold E this long to swap for a different-class drop. */
  interactHoldSec: 0.3,
  /** Same as interactHoldSec in server ticks at 60 Hz (doc 09: "held for 18 ticks"). */
  interactHoldTicks: 18,
  /**
   * Every drop carries this many secondary mags, takeable by anyone: a mag of whichever secondary the
   * taker carries (pistol 12 rounds, revolver 6; s17).
   */
  pistolMagsPerDrop: 1,
  /** A primary that died with 0 total ammo still drops with this many mags. */
  minMagsWhenEmpty: 1,
} as const;

export const weaponStats = (id: WeaponId): WeaponStats => WEAPONS[id];

/** Most rounds a gun's reserve may hold: max(AMMO.reserveCapMags, its spareMags) full mags. */
export const reserveCapRounds = (id: WeaponId): number =>
  WEAPONS[id].magSize * Math.max(AMMO.reserveCapMags, WEAPONS[id].spareMags);

/**
 * Map weapon pickups (doc 09): arena-style items at fixed points from the map JSON (`weaponPickups`).
 * Present at match start, taken by walking over them, back `respawnSec` after being taken.
 */
export const PICKUPS = {
  /** Walk-over range: horizontal radius and vertical tolerance from the feet (same as drops). */
  radiusM: 1.0,
  heightM: 1.2,
  /** Snapshots carry pickup presence as a u8 bitmask, so a map can hold at most this many. */
  maxPerMap: 8,
  rocket: { respawnSec: 60 }, // s13: same pad and timer as the Super Shotgun had (D146)
  flamethrower: { respawnSec: 60 }, // s15: its own pad on every map
} as const satisfies { radiusM: number; heightM: number; maxPerMap: number } & Record<
  SpecialWeaponId,
  { respawnSec: number }
>;
