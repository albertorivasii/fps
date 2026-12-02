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
