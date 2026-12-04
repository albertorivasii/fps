# 08 — Weapons

**Status: decided (D17, D19, D20, D21, D22). Numbers are proposed tuning values.** Each life you pick one primary: Sniper Rifle (long range), Assault Rifle (medium), or SMG (short). Everyone also carries a Pistol and can melee. All guns are hitscan. Headshots multiply damage, a body shot from the sniper kills, and a melee hit removes 100 HP (a full shield and half the health).

## Stat table (`packages/shared/src/config/weapons.ts`)

Targets are 150 HP (50 shield + 100 health).

| | Sniper | Assault Rifle | SMG | Pistol |
|---|---|---|---|---|
| Role | Long | Medium | Short | Sidearm (all classes) |
| Fire mode | Bolt (1 shot) | Full auto | Full auto | Semi auto |
| Fire interval | 1.10 s | 100 ms (600 RPM) | 66.7 ms (900 RPM) | 150 ms max (400 RPM) |
| Body damage | 250 | 25 | 22 | 30 |
| Headshot multiplier | ×1.0 (already lethal) | ×1.5 | ×1.4 | ×1.5 |
| Shots to kill (body / head) | 1 / 1 | 6 / 4 | 7 / 5 | 5 / 4 |
| TTK at full damage (body / head) | instant | 500 / 300 ms | 400 / 267 ms | 600 / 450 ms |
| Damage falloff | none | 100% to 30 m → 70% at 60 m | 100% to 10 m → 55% at 25 m | 100% to 15 m → 60% at 35 m |
| Magazine | 5 | 30 | 32 | 12 |
| Spare mags at spawn | 3 (15) | 3 (90) | 3 (96) | 3 (36) |
| Reload time | 2.8 s | 2.3 s | 1.9 s | 1.5 s |
| ADS time | 0.35 s | 0.22 s | 0.15 s | 0.12 s |
| ADS zoom (FOV ÷) | 4× scope overlay | 1.3× | 1.15× | 1.1× |
| Hipfire spread | 8° (useless unscoped) | 3.0° | 2.5° | 2.0° |
| ADS spread | 0° | 0.4° | 0.9° | 0.6° |
| Move speed × | 0.92 | 1.00 | 1.05 | 1.05 |

**Design check:** the SMG beats the AR inside about 12 m (400 vs 500 ms). Past about 20 m, SMG falloff means it needs 10+ shots, so the AR wins. The sniper wins whenever it lands the first shot, but its 1.1 s bolt and 0.35 s ADS lose to anyone who closes the distance.

## Melee
- **100 damage**: it breaks a full 50 shield and takes 50 health with it. No headshot multiplier. Two hits kill a full-HP player, and one hit kills anyone who has lost 50 HP.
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

## Measured time-to-kill (150 HP, 2026-12-04)

These numbers come from `apps/server/src/match/ttk.test.ts`. It runs the real sim and real combat on test-box, with the shooter scoped (ADS) and standing still and the target standing still at full HP (50 shield + 100 health). Regenerate with `TTK_OUT=<file> pnpm --filter @game/server exec vitest run src/match/ttk.test.ts`.
- **Controlled** = aim cancels recoil perfectly.
- **No control** = the mouse is held still.
- Each cell is the median / worst of 12 trials, in seconds. "No kill" = no kill within 10 s.

| Weapon | Range | Zone | Ideal | Controlled | No control |
|---|---|---|---|---|---|
| Sniper | 5–30 m | body / head | 1 shot | instant (after the 0.5 s ADS) | instant |
| Sniper | 50 m | body / head | 1 shot | instant / 1.10 (4.40) | same |
| AR | 5 m | body / head | 0.50 / 0.30 | 0.50 / 0.30 | 0.50 / 0.30 |
| AR | 15 m | body / head | 0.50 / 0.30 | 0.50 / 0.30 | 0.50 (0.70) / 5.42 (no kill) |
| AR | 30 m | body / head | 0.50 / 0.30 | 0.50 / 0.90 (1.90) | 5.62 (no kill) / no kill |
| AR | 50 m | body / head | 0.70 / 0.40 | 0.90 (1.30) / 1.80 (5.72) | no kill |
| SMG | 5 m | body / head | 0.40 / 0.27 | 0.40 / 0.27 | 0.40 / 0.27 |
| SMG | 15 m | body / head | 0.53 / 0.33 | 0.47 / 0.60 (0.73) | 0.67 (3.98) / 4.18 (no kill) |
| SMG | 30 m | body / head | 0.80 / 0.53 | 1.13 (1.47) / 4.72 (5.72) | no kill |
| SMG | 50 m | body / head | 0.80 / 0.53 | 3.98 (4.58) / 5.65 (no kill) | no kill |
| Pistol | 5–15 m | body / head | 0.60 / 0.45 | 0.60 / 0.45 | same |
| Pistol | 30 m | body / head | 1.05 / 0.60 | 1.05 / 3.30 (4.95) | same |
| Pistol | 50 m | body / head | 1.20 / 0.75 | 3.30 (3.90) / 4.80 (no kill) | same |

The SMG at 15 m beats its body-shot ideal (0.47 s vs 0.53 s) because recoil carries one shot into the head.

**What changed with tuning (D100/D101, measured at 200 HP; the times in these notes are from that run):**
- **Sniper:** it keeps the body one-shot, but scoping in now takes 0.5 s, so close-range quickscopes no longer beat the SMG (0.60 s). Scoped spread is 0.3°, so 50 m headshots sometimes need a second shot.
- **SMG:** ADS spread is 0.65°. 30 m body kills went from 4.32 s to 1.53 s. It's still clearly short-range.
- **AR recoil:** it recovers 25% while firing (`recoilRecoverWhileFiringFrac`). A 15 m body kill without recoil control went from 5.62 s to 0.80 s. Controlled AR numbers are unchanged.
- **Semi-auto and bolt:** a click up to 100 ms before ready fires on the ready tick (`HANDLING.fireBufferSec`). Pistol tapping reaches the full 400 RPM.
