# 08 — Weapons

**Status: decided (D17, D19, D20, D21, D22). Numbers are proposed tuning values.** Each life you pick one primary: Sniper Rifle (long range), Assault Rifle (medium), or SMG (short). Everyone also carries a Pistol and can melee. All guns are hitscan. Headshots multiply damage, a body shot from the sniper kills, and a melee hit removes 100 HP (one full shield).

## Stat table (`packages/shared/src/config/weapons.ts`)

Targets are 200 HP (100 shield + 100 health).

| | Sniper | Assault Rifle | SMG | Pistol |
|---|---|---|---|---|
| Role | Long | Medium | Short | Sidearm (all classes) |
| Fire mode | Bolt (1 shot) | Full auto | Full auto | Semi auto |
| Fire interval | 1.10 s | 100 ms (600 RPM) | 66.7 ms (900 RPM) | 150 ms max (400 RPM) |
| Body damage | 250 | 25 | 22 | 30 |
| Headshot multiplier | ×1.0 (already lethal) | ×1.5 | ×1.4 | ×1.5 |
| Shots to kill (body / head) | 1 / 1 | 8 / 6 | 10 / 7 | 7 / 5 |
| TTK at full damage (body / head) | instant | 700 / 500 ms | 600 / 400 ms | 900 / 600 ms |
| Damage falloff | none | 100% to 30 m → 70% at 60 m | 100% to 10 m → 55% at 25 m | 100% to 15 m → 60% at 35 m |
| Magazine | 5 | 30 | 32 | 12 |
| Spare mags at spawn | 3 (15) | 3 (90) | 3 (96) | 3 (36) |
| Reload time | 2.8 s | 2.3 s | 1.9 s | 1.5 s |
| ADS time | 0.35 s | 0.22 s | 0.15 s | 0.12 s |
| ADS zoom (FOV ÷) | 4× scope overlay | 1.3× | 1.15× | 1.1× |
| Hipfire spread | 8° (useless unscoped) | 3.0° | 2.5° | 2.0° |
| ADS spread | 0° | 0.4° | 0.9° | 0.6° |
| Move speed × | 0.92 | 1.00 | 1.05 | 1.05 |

**Design check:** the SMG beats the AR inside about 12 m (600 vs 700 ms). Past about 20 m, SMG falloff means it needs 13+ shots, so the AR wins. The sniper wins whenever it lands the first shot, but its 1.1 s bolt and 0.35 s ADS lose to anyone who closes the distance.

## Melee
- **100 damage** (exactly one full shield). No headshot multiplier. Two hits kill a full-HP player, and one hit kills a player whose shield is already broken.
- Range 2.0 m, short sphere sweep from the eye. 0.9 s cooldown. Can be used with any weapon held. No lunge in v1.

## Weapon swap
- Primary ↔ pistol takes 0.35 s. Reloads cancel on swap, keeping the ammo state.
- Sprinting lowers the weapon. Firing needs a 0.2 s sprint-out first.

## ADS (D22: recommendation for the browser)

ADS works well in the browser. It feels clunky when the transition is slow or the sensitivity jumps, not because of the browser itself. Rules:
- **All guns can ADS.** Hold RMB by default, with a toggle option in settings.
- Short transitions (table above). Zoom changes only the FOV, with no slow camera animation.
- **ADS sensitivity multiplier** in settings (default 1.0, scaled by zoom so 360° distance feels the same).
- Pointer Lock with `unadjustedMovement: true` for raw mouse input. This matters more for aiming feel than anything else.
- Sniper: full-screen scope overlay with a black vignette and a hidden viewmodel. Unscoped hipfire is deliberately unreliable.

## Recoil and spread
- **Spread:** a random cone angle per shot from the seeded RNG (see [03](03-netcode.md)), so client and server agree.
- **Recoil:** a fixed vertical kick per shot plus a small seeded horizontal wobble. It recovers back toward the original aim at a fixed rate once you stop firing. The same pattern every time, so it can be learned.
- Spread grows while you're moving, jumping, or have fired several shots in a row, and shrinks when you're crouched or ADS.

## Hit detection
- Hitscan raycast against the lag-compensated hitboxes (head sphere, body capsule) and static world collision. The first thing hit stops the shot. No wallbang in v1.
- Headshot = the ray hits the head sphere first.

## Measured time-to-kill (after tuning D100/D101, 2026-12-02)

These numbers come from `apps/server/src/match/ttk.test.ts`. It runs the real sim and real combat on test-box, with the shooter scoped (ADS) and standing still and the target standing still at full HP (100 shield + 100 health). Regenerate with `TTK_OUT=<file> pnpm --filter @game/server exec vitest run src/match/ttk.test.ts`.
- **Controlled** = aim cancels recoil perfectly.
- **No control** = the mouse is held still.
- Each cell is the median / worst of 12 trials, in seconds. "No kill" = no kill within 10 s.

| Weapon | Range | Zone | Ideal | Controlled | No control |
|---|---|---|---|---|---|
| Sniper | 5–30 m | body / head | 1 shot | instant (after the 0.5 s ADS) | instant |
| Sniper | 50 m | body / head | 1 shot | instant / 1.10 (4.40) | same |
| AR | 5 m | body / head | 0.70 / 0.50 | 0.70 / 0.50 | 0.70 / 0.50 (5.32) |
| AR | 15 m | body / head | 0.70 / 0.50 | 0.70 / 0.50 | 0.80 (5.42) / no kill |
| AR | 30 m | body / head | 0.70 / 0.50 | 0.70 / 1.30 (2.10) | no kill |
| AR | 50 m | body / head | 0.90 / 0.60 | 1.20 (1.90) / 2.80 (6.82) | no kill |
| SMG | 5 m | body / head | 0.60 / 0.40 | 0.60 / 0.40 | 0.60 / 0.40 (0.53) |
| SMG | 15 m | body / head | 0.67 / 0.47 | 0.67 / 0.93 (1.53) | 4.05 / no kill |
| SMG | 30 m | body / head | 1.07 / 0.73 | 1.53 (4.12) / 5.25 | no kill |
| SMG | 50 m | body / head | 1.07 / 0.73 | 4.72 (5.85) / 9.37 | no kill |
| Pistol | 5–15 m | body / head | 0.90 / 0.60 | 0.90 / 0.60 | same |
| Pistol | 30 m | body / head | 1.35 / 0.90 | 1.35 / 4.05 (7.80) | same |
| Pistol | 50 m | body / head | 1.65 / 1.05 | 3.90 (4.50) / 7.95 | same |

**What changed with tuning:**
- **Sniper:** it keeps the body one-shot, but scoping in now takes 0.5 s, so close-range quickscopes no longer beat the SMG (0.60 s). Scoped spread is 0.3°, so 50 m headshots sometimes need a second shot.
- **SMG:** ADS spread is 0.65°. 30 m body kills went from 4.32 s to 1.53 s. It's still clearly short-range.
- **AR recoil:** it recovers 25% while firing (`recoilRecoverWhileFiringFrac`). A 15 m body kill without recoil control went from 5.62 s to 0.80 s. Controlled AR numbers are unchanged.
- **Semi-auto and bolt:** a click up to 100 ms before ready fires on the ready tick (`HANDLING.fireBufferSec`). Pistol tapping reaches the full 400 RPM.

## Super Shotgun (map pickup)

A fifth gun that no class owns: it is picked up on the map (see [09](09-ammo-and-pickups.md)) and sits in a third **special** slot next to the primary and the pistol. It is a separate entry in `WEAPONS` with its own optional fields (`pellets`, `roundsPerShot`, `autoReload`); the other four weapons don't set them and behave as before.

| Stat | Value |
|---|---|
| Pellets per blast | 20, each its own hitscan ray (lag-compensated like any shot) |
| Damage per pellet | 16 (320 if every pellet lands) |
| Cone | 6° half-angle from the hip, 5° aimed. Fixed: moving, jumping, crouching and firing don't change it |
| Falloff | full damage to 5 m, falling in a line to ×0.3 at 15 m and beyond |
| Headshots | none: multiplier 1.0, and a blast is never reported as a headshot |
| Shells | 2 in the gun, one pull fires both. 1 spare pair. So **2 blasts** per pickup |
| Reload | 1.5 s break-open, starts by itself after each blast. Cancelled by a swap like any reload |
| Fire interval | 0.6 s (only matters as the time the empty gun stays in hand before it is removed) |
| ADS | 0.2 s, no zoom (×1.0) |
| View kick | 5° up per blast, 0.8° random yaw, recovers at 14°/s |
| Move speed | ×1.00 |

**Pellet pattern.** The pellets are laid out on a jittered sunflower spiral inside the cone, so every blast fills the cone evenly instead of clumping. The pattern is seeded from `hash(playerId, shotIndex)` plus the pellet index (`sim/shotgun.ts`), so the client's tracers and the server's rays are the same rays.

**Damage by range** (measured: blast aimed at the chest of a standing player, 2,400 seeds per range):

| Range | Mean | Lowest | Highest | Result against a full-HP player |
|---|---|---|---|---|
| 3 m | 320 | 304 | 320 | dead |
| 4 m | 270 | 240 | — | dead |
| 5 m | 208 | 160 | — | dead (every sampled blast ≥ 150) |
| 6 m | 161 | — | — | dead about 9 times in 10 |
| 7 m | 126 | — | — | usually survives |
| 8 m | 98 | 64 | 141 | survives |
| 10 m | 56 | — | — | |
| 12 m | 31 | — | — | |
| 15 m | 12 | — | 25 | chip damage |
| 25 m | 4 | — | 14 | chip damage |

The kill line is tuned against **150** total HP (shields are being cut to 50). The tests read the limit from `TOTAL_HP` and cap it at 150, so they hold before and after that change. With today's 200 HP the guaranteed kill ends at about 4 m.

**Feedback.** One blast counts as one shot fired and, if any pellet lands, one hit, for accuracy stats. Each victim gets one `damaged` event and the shooter one `hitConfirm` per victim with the summed damage: never one message per pellet.
