# 08 — Weapons

**Status: decided (D17, D19, D20, D21, D22). Numbers are proposed tuning values.** Each life you pick one primary: Sniper Rifle (long range), Assault Rifle (medium), SMG (short), or Super Shotgun (close; a class since s13). Everyone also carries a secondary, picked separately from the class: the Pistol (default) or (s17) the Revolver. Everyone can melee, and spawns with one sticky grenade and one throwing knife (see Throwables below). All guns are hitscan except the two special map pickups: the Rocket Launcher fires a server-simulated rocket, and the Flamethrower burns a short cone in front of it (s15). Headshots multiply damage, a sniper shot from the bottom of the chest up kills, and a melee hit removes 100 HP (a full shield and half the health).

## Stat table (`packages/shared/src/config/weapons.ts`)

Targets are 150 HP (50 shield + 100 health).

| | Sniper | Assault Rifle | SMG | Pistol | Revolver (s17) |
|---|---|---|---|---|---|
| Role | Long | Medium | Short | Sidearm (all classes) | Sidearm, alternative to the Pistol |
| Fire mode | Bolt (1 shot) | Full auto | Full auto | Semi auto | Semi auto |
| Fire interval | 1.10 s | 100 ms (600 RPM) | 66.7 ms (900 RPM) | 150 ms max (400 RPM) | 0.9 s |
| Body damage | 250 | 38 (D190) | 40 (D161) | 30 | 160 |
| Headshot multiplier | ×1.0 (already lethal) | ×1.5 | ×1.4 | ×1.5 | ×1.0 (already lethal) |
| Lower-body multiplier (below the chest) | ×0.5 (125: two shots) | ×1.0 | ×1.0 | ×1.0 | ×1.0 (no zones: legs and feet kill too) |
| Shots to kill (body / head) | 1 / 1 (below the chest 2) | 5 / 3 (5 body at every range) | 4 / 3 | 5 / 4 | 1 / 1 to ~38 m, 2 beyond |
| TTK at full damage (body / head) | instant | 400 / 200 ms | 200 / 133 ms | 600 / 450 ms | instant |
| Damage falloff | none | 100% to 40 m → 85% at 70 m (D190; D168 30 → 60 m at 90%) | 100% to 12 m → 60% at 25 m (D190; D168 10 → 22 m at 50%) | 100% to 15 m → 60% at 35 m | 100% to 35 m → 50% at 60 m (one-shot to ~38 m; 80 from 60 m) |
| Magazine | 5 | 30 | 32 | 12 | 6 (cylinder) |
| Spare mags at spawn | 3 (15) | 3 (90) | 3 (96) | 3 (36) | 3 (18) |
| Reload time | 2.8 s | 2.3 s | 1.9 s (works while sprinting) | 1.5 s | 2.6 s |
| ADS time | 0.32 s (s19, was 0.4) | 0.22 s | 0.15 s | 0.12 s | **no ADS** |
| ADS zoom (FOV ÷) | 4× scope overlay | 1.3× | 1.15× | 1.1× | none |
| Hipfire spread | 8° (useless unscoped) | 1.8° | 1.3° | 2.0° | 1.5° (its only cone) |
| ADS spread | 0.3° | 0.1° | 0.3° | 0.6° | n/a |
| Recoil climb per shot | 4° | 0.32° (3.2°/s; s21, was 0.20°) | 0.23° (3.45°/s; s21, was 0.17°) | 1.2° | 6° |
| Recoil side wobble per shot (max, random) | 0.5° | **none** (s22) | **none** (s22) | 0.3° | 1.0° |
| Recoil side pattern (fixed, learnable) | none | slow sway: right then back left, ±0.48° per magazine | fast zig-zag: left, right, left every 10 shots, ±0.48° | none | none |
| Move speed × | 0.92 | 1.00 | 1.05 | 1.05 | 1.00 |

**Design check (D190):** the AR takes 4 body shots (300 ms) to 42 m and 5 beyond, and 3 head shots (200 ms). The SMG kills in 4 body shots to 14 m (200 ms), 5 to 20 m (267 ms), 6 to 24 m (333 ms) and 7 beyond (400 ms): it wins inside 20 m, the AR from 21 m, and past 42 m (longer than any lane) they tie on paper while the SMG's spread loses. The sniper wins whenever it lands the first shot, but its 1.1 s bolt and 0.4 s ADS lose to anyone who closes the distance.

## Melee
- **100 damage**: it breaks a full 50 shield and takes 50 health with it. No headshot multiplier. Two hits kill a full-HP player, and one hit kills anyone who has lost 50 HP.
- Range 2.0 m, short sphere sweep from the eye. 0.9 s cooldown. Can be used with any weapon held. No lunge in v1.
- Default keys **V** and mouse 4. The held gun does a quick bash (forward and across, 0.35 s) every time a melee goes off, hit or miss, so a press is always visible (D147).

## Weapon swap
- Primary ↔ pistol takes 0.35 s. Bringing up the Revolver takes 0.6 s (`swapSec`, s17); swapping away from it is the normal 0.35 s. Reloads cancel on swap, keeping the ammo state.
- Sprinting lowers the weapon. Firing needs a 0.2 s sprint-out first, unless you aim: once ADS is half in (`HANDLING.adsSkipsSprintOutAt` 0.5) the rest of the sprint-out is skipped (s17), so aiming out of a sprint fires after 0.11 s with the AR and about 0.16 s with the sniper (s19: its scope-in is 0.32 s). Jetpack thrust also skips it (s19): you can fire the moment you take off.

## ADS (D22: recommendation for the browser)

ADS works well in the browser. It feels clunky when the transition is slow or the sensitivity jumps, not because of the browser itself. Rules:
- **Every gun can ADS except the Revolver** (s17, `noAds`): with it the ADS button does nothing (no zoom, no ADS spread, no ADS animation, no `ads` snapshot flag). `weaponCanAds` in `sim/state.ts` is the one place both movement and the weapon step ask. Hold RMB by default, with a toggle option in settings.
- **Aim anywhere (s17):** ADS works in the air (jumping, falling, jetpack) and while Sprint is held. Aiming with Sprint held is an **aimed sprint**: you are not `sprinting` (the gun is up and fires), and you move at sprint speed ×0.75 at full ADS (5.6 m/s, against 3.3 m/s for an aimed walk; doc 07). Let go of aim and you are back in a full sprint. On the controller, aiming no longer ends a toggled sprint.
- Short transitions (table above). Zoom changes only the FOV, with no slow camera animation.
- **ADS sensitivity multiplier** in settings (default 1.0, scaled by zoom so 360° distance feels the same).
- Pointer Lock with `unadjustedMovement: true` for raw mouse input. This matters more for aiming feel than anything else.
- Sniper: full-screen scope overlay with a black vignette and a hidden viewmodel. Unscoped hipfire is deliberately unreliable.

## Recoil and spread
- **Spread:** a random cone angle per shot from the seeded RNG (see [03](03-netcode.md)), so client and server agree.
- **Recoil:** a fixed vertical kick per shot plus a small seeded horizontal wobble. The sim adds it to the aim of every shot (`aimAngles`), and **the camera shows the same offset** (`viewRecoil`, client `input/recoilView.ts`), so the crosshair and the sights are always where the next bullet goes. Pulling the mouse down cancels it.
- **Recovery:** once you stop firing the view comes back down at `recoilRecoverDegPerSec`, but only by the part you did not pull down against (`WeaponState.recoilComp`). The part you did cancel is folded into your look pitch (`recoilFold`: the sim drops it from the offset and the client adds it to the look input on the same tick), so the view never sinks below where you held it. A client that ignores the fold gets plain recovery to zero.
- **AR and SMG archetypes (s21–s22, D222–D223):** all AR and SMG recoil is a **fixed pattern, identical for every player and every magazine**: no random side movement, so it can be learned and mastered (a skill gap). Shot *n* of a held burst kicks up by `recoilKickDeg` and turns the aim sideways by `recoilDriftDeg` × cos(2π n / `recoilDriftPeriodShots`) (yaw + = left). The **AR** is the heavy, steady rifle: the biggest climb per shot (0.32°, 3.2°/s) and a slow sway (−0.1°, 30 shots): right about 0.48° by shot 8, back through center around shot 15, then left. Pull down and a little left, then ease right. The **SMG** kicks less per shot but fires 900 RPM (0.23°, 3.45°/s) and zig-zags fast (+0.3°, 10 shots): left, right, left again about every 10 shots, ±0.48°. It is harder to track; its range is limited by its 0.3° aimed spread and its damage falloff.
- **AR and SMG (accuracy pass):** recoil is the only thing to control. Aimed spread is close to nil (0.1° / 0.3°), walking and strafing cost no accuracy (`spreadMovingMult: 1`), and holding the trigger does not widen the cone (`spreadPerShotGrowth: 0`). The climb is steady (the rates above, s21); a rough pull-down that also follows the side pattern holds over 90% of a magazine on a body at 20 m with either gun. They no longer recover while firing (`recoilRecoverWhileFiringFrac: 0`): the climb is just the kick. Hipfire is a fixed 1.8° / 1.3° cone.
- **Other guns** (and the defaults for any new one): spread grows ×1.5 while moving and by 8% per consecutive shot up to ×1.6 (`SPREAD`). Every gun: ×1.5 in the air (s17, was ×2.5: a jump shot is viable but never beats standing still), ×0.75 crouched. Jetpack thrust (doc 07) counts as moving on the ground, not as airborne: you are as accurate flying as walking.
- The viewmodel's own muzzle rise is cosmetic and is cut by 92% when aimed, so the sights stay on the screen centre.

## Measured accuracy (AR and SMG)

From `apps/server/src/combat/accuracy.test.ts`: the share of one held magazine that lands on a standing player (real hitboxes, aim at the chest), through the real weapon sim. **Pull-down** = a steady pull at the gun's average climb rate, wrong by −30% to +30% (five players); the same player also follows the side pattern with the same error. **Pulls down only** = the same pull-down but ignoring the side pattern: the gap to "pattern learned" is the skill gap. **No control** = the mouse is held still. Mean of 24 spread seeds. Regenerate with `ACCURACY_OUT=<file> pnpm --filter @game/server exec vitest run src/combat/accuracy.test.ts`. The test pins the bands (s22): aimed with the pattern learned ≥ 97% at 10 m for both, at 20 m ≥ 90% (AR) / ≥ 80% (SMG), at 35 m ≥ 70% / ≥ 50%; learning the side pattern is worth ≥ 15 points at 35 m aimed for both guns, and neither gun has random side movement; aimed with no control 10–50% at 20 m; strafing within 3 points of standing; hipfire ≥ 90% at 10 m, the SMG ahead from the hip.

| Weapon | Range | Aim | Pattern learned, standing | Pattern learned, strafing | Pulls down only, standing | No control, standing | No control, strafing |
|---|---|---|---|---|---|---|---|
| Assault Rifle | 10 m | ADS | 99% | 99% | 98% | 38% | 38% |
| Assault Rifle | 20 m | ADS | 93% | 93% | 88% | 15% | 15% |
| Assault Rifle | 35 m | ADS | 77% | 77% | 57% | 8% | 8% |
| Assault Rifle | 10 m | hip | 93% | 93% | 89% | 28% | 28% |
| Assault Rifle | 20 m | hip | 45% | 45% | 42% | 8% | 8% |
| Assault Rifle | 35 m | hip | 19% | 19% | 19% | 4% | 4% |
| SMG | 10 m | ADS | 100% | 100% | 100% | 52% | 52% |
| SMG | 20 m | ADS | 98% | 98% | 93% | 21% | 21% |
| SMG | 35 m | ADS | 81% | 81% | 59% | 7% | 7% |
| SMG | 10 m | hip | 98% | 98% | 97% | 42% | 42% |
| SMG | 20 m | hip | 67% | 67% | 64% | 14% | 14% |
| SMG | 35 m | hip | 31% | 31% | 32% | 5% | 5% |

Before this pass the same test gave, aimed at 20 m: AR 85% standing / 80% strafing with pull-down and 18% with no control; SMG 82% / 59% and 18%. Hipfire with pull-down at 10 m was 37% (AR) and 47% (SMG). Those pull-down numbers were also out of reach in play, because the camera did not show the recoil.

## Hit detection
- Hitscan raycast against the lag-compensated hitboxes (head sphere, body capsule) and static world collision. The nearest player along the ray takes the shot, and **every wall is penetrable** (D187, supersedes D76's no-wallbang): each wall the bullet passes through multiplies its damage by the weapon's `wallMultiplier` — Sniper ×0.85 (a chest shot through a wall still kills), AR ×0.8, SMG ×0.5, Pistol ×0.5, Revolver ×0.5 (80 through one wall: never a one-shot, s17), Super Shotgun ×0.5 per pellet. Flush brushes within 5 cm count as one wall. Rockets, grenades and knives are projectiles and never go through walls.
- Headshot = the ray hits the head sphere first.

## Measured time-to-kill (150 HP, 2026-12-04)

These numbers come from `apps/server/src/match/ttk.test.ts`. It runs the real sim and real combat on test-box, with the shooter scoped (ADS) and standing still and the target standing still at full HP (50 shield + 100 health). Regenerate with `TTK_OUT=<file> pnpm --filter @game/server exec vitest run src/match/ttk.test.ts`.
- **Controlled** = aim cancels recoil perfectly.
- **No control** = the mouse is held still.
- Each cell is the median / worst of 12 trials, in seconds. "No kill" = no kill within 10 s.

| Weapon | Range | Zone | Ideal | Controlled | No control |
|---|---|---|---|---|---|
| Sniper | 5–30 m | chest / head | 1 shot | instant (after the 0.32 s ADS) | instant |
| Sniper | 50 m | chest / head | 1 shot | instant / 1.10 (4.40) | same |
| AR | 5 m | body / head | 0.30 / 0.20 | 0.30 / 0.20 | 0.30 / 0.20 |
| AR | 15 m | body / head | 0.30 / 0.20 | 0.30 / 0.20 | 0.30 / 5.32 |
| AR | 30 m | body / head | 0.30 / 0.20 | 0.30 / 0.20 | 5.32 (5.52) / no kill |
| AR | 50 m | body / head | 0.40 / 0.20 | 0.40 / 0.20 | no kill / no kill |
| SMG | 5 m | body / head | 0.20 / 0.13 | 0.20 / 0.13 | 0.20 / 0.13 |
| SMG | 15 m | body / head | 0.27 / 0.13 | 0.27 / 0.13 | 0.27 (0.33) / 3.98 |
| SMG | 30 m | body / head | 0.40 / 0.27 | 0.40 / 0.27 | 7.97 (no kill) / no kill |
| SMG | 50 m | body / head | 0.40 / 0.27 | 0.40 / 0.67 (1.13) | no kill / no kill |
| Pistol | 5–15 m | body / head | 0.60 / 0.45 | 0.60 / 0.45 | same |
| Pistol | 30 m | body / head | 1.05 / 0.60 | 1.05 / 3.17 (4.82) | same |
| Pistol | 50 m | body / head | 1.20 / 0.75 | 3.17 (3.77) / 4.52 (no kill) | same |
| Revolver | 5 m | body / head | instant / instant | instant / instant | same |
| Revolver | 15 m | body / head | instant / instant | instant (0.90) / 0.90 (7.13) | same |
| Revolver | 30 m | body / head | instant / instant | 0.90 (2.70) / 2.70 (no kill) | same |
| Revolver | 50 m | body / head | 0.90 / 0.90 | no kill / no kill | same |

Re-measured after D190 (AR 38 falling to 85% at 70 m from 40 m, SMG 40 falling to 60% at 25 m from 12 m; 2026-12-08); AR and SMG no-control columns re-measured after the s22 recoil patterns (2026-12-11): an uncontrolled AR now only kills reliably inside 15 m. The Revolver rows (s17, 2026-12-09) are hipfire: it can't aim, so the test's ADS input does nothing; its misses are spread, not recoil (6° of kick is gone 0.6 s later, before the hammer is back).

**What changed with the accuracy pass (2026-12-04):** with perfect control the AR and SMG now kill at the ideal time at every range except SMG headshots at 50 m; range is limited by damage falloff, not by spread. With no control, a first body kill on a standing 150 HP target still works to about 30 m with the AR (6 shots is only 1.2° of climb) and about 15 m with the SMG; past that, and on any longer spray, the climb leaves the target.

**What changed with tuning (D100/D101, measured at 200 HP; the times in these notes are from that run):**
- **Sniper:** it keeps the body one-shot, but scoping in now takes 0.5 s, so close-range quickscopes no longer beat the SMG (0.60 s). Scoped spread is 0.3°, so 50 m headshots sometimes need a second shot.
- **SMG:** ADS spread went 0.9° → 0.65° (now 0.3°, see above).
- **AR recoil:** it recovered 25% while firing (`recoilRecoverWhileFiringFrac`; now 0, with a smaller kick instead).
- **Semi-auto and bolt:** a click up to 100 ms before ready fires on the ready tick (`HANDLING.fireBufferSec`). Pistol tapping reaches the full 400 RPM.

## Body zones and the sniper (D146, s12)

The body capsule has two zone lines, measured from the feet at the bullet's impact point (`HITBOX.*`):

| Line | Standing | Crouched | Weapon field (default 1) |
|---|---|---|---|
| `chestBottom`: bottom of the rib cage | 1.12 m | 0.62 m | `lowerBodyMultiplier`: body hits below it (stomach, hips, legs) |
| `legTop`: the waist | 0.85 m | 0.45 m | `legMultiplier`: body hits below it (legs) |

The chest line sits 45% of the way from the waist to the shoulders (`bodyTop`) in both stances. A weapon may set either field; the lowest zone a hit is in that the weapon sets wins (`bodyZoneMultiplier` in `sim/damage.ts`, applied by the server on top of falloff). Head hits never take a zone multiplier.

**Sniper (s12, was legs only in D146):** `lowerBodyMultiplier` ×0.5. From the bottom of the chest up (chest, shoulders, head) one shot kills a full 150 HP player; stomach, hips and legs take 125, so two shots. No other gun sets a zone, so AR, SMG, pistol and shotgun do the same damage anywhere on the body. The hit marker and kill feed come from the server's `hitConfirm` / `kill` events, so the client needs no zone logic (no protocol change). The sniper's ADS time is 0.4 s (D146, was 0.5 s).

**Reloading (D146).** Every gun starts reloading by itself as soon as the magazine can't fire, as long as you aren't sprinting. If you run dry and sprint, it starts on the tick the sprint ends. The SMG (`reloadWhileSprinting`) can start and finish a reload while sprinting; the other guns still cancel a reload when you sprint.

## Super Shotgun (class)

The fourth class (s13; it was the map pickup in the special slot before, D140). Pick it like any primary: it spawns in the primary slot with 2 shells loaded and **10 reserve shells** (D188), fires **one shell per trigger pull** (12 blasts per life), reloads both barrels at once and refills from same-class drops like any primary (reserve cap 10 shells), runs dry to the pistol, and drops on death as a class drop ([09](09-ammo-and-pickups.md)). Its damage and cone are unchanged (D162). It has its own optional fields in `WEAPONS` (`pellets`; `roundsPerShot` is supported but no longer set, so one pull = one shell); the other guns don't set them.

| Stat | Value |
|---|---|
| Pellets per blast | 20, each its own hitscan ray (lag-compensated like any shot) |
| Damage per pellet | 18 (360 if every pellet lands; D162, was 16) |
| Cone | 3° half-angle from the hip, 2.75° aimed (D162; D147 3.5° / 3°, D146 4° / 3.5°, before that 6° / 5°). Fixed: moving, jumping, crouching and firing don't change it |
| Falloff | full damage to 10 m, falling in a line to ×0.25 at 20 m and beyond (D162; D147 8 → 20 m at ×0.3) |
| Headshots | none: multiplier 1.0, and a blast is never reported as a headshot |
| Shells | 2 in the gun, **one pull fires one shell** (D188; was both). 10 reserve shells at spawn. So **12 blasts** per life before drops |
| Reload | 1.2 s break-open (D147; was 1.5 s), starts by itself after each blast. Cancelled by a swap like any reload |
| Fire interval | 0.6 s (the break-open reload is what limits it) |
| ADS | 0.2 s, no zoom (×1.0) |
| View kick | 5° up per blast, 0.8° random yaw, recovers at 14°/s |
| Move speed | ×1.00 |

**Pellet pattern.** The pellets are laid out on a jittered sunflower spiral inside the cone, so every blast fills the cone evenly instead of clumping. The pattern is seeded from `hash(playerId, shotIndex)` plus the pellet index (`sim/shotgun.ts`), so your own blast's streaks and the server's rays are the same rays. Remote blasts are redrawn with the same pattern function but a cosmetic seed (the shot index isn't on the wire), using the aimed cone when the shooter's `ads` flag is set.

**Damage by range** (D162; measured against the real hitboxes, 1,200 blasts per cell, aimed at chest height; each cell is mean (min–max, share of blasts that kill 150 HP); "edge" = aimed half a body width, 0.32 m, off centre):

| Range | Centred, hip | Centred, aimed | Edge, hip | Edge, aimed |
|---|---|---|---|---|
| 3–5 m | 360 (360–360, 100%) | 360 (360–360, 100%) | 178 (144–216, 98%) | 178 (144–216, 98%) |
| 8 m | 307 (270–342, 100%) | 330 (288–360, 100%) | 171 (126–216, 90%) | 173 (144–216, 92%) |
| 10 m | 237 (198–288, 100%) | 262 (234–306, 100%) | 166 (126–216, 80%) | 168 (126–216, 85%) |
| 11 m | 201 (153–254, 100%) | 221 (187–254, 100%) | 154 (119–203, 76%) | 156 (119–203, 79%) |
| 12 m | 168 (125–203, 92%) | 185 (141–233, 100%) | 141 (94–187, 29%) | 142 (109–187, 30%) |
| 13 m | 141 (100–185, 26%) | 155 (114–185, 66%) | 124 (86–170, 1%) | 129 (86–170, 3%) |
| 14 m | 117 (78–154, 0%) | 129 (90–167, 7%) | 105 (65–141, 0%) | 113 (77–142, 0%) |
| 15 m | 96 (69–127, 0%) | 107 (70–149, 0%) | 89 (58–127, 0%) | 96 (69–127, 0%) |
| 20 m | 26 (14–38, 0%) | 30 (19–43, 0%) | 25 (14–38, 0%) | 29 (15–43, 0%) |
| 25 m | 15 (5–27, 0%) | 18 (9–32, 0%) | 15 (5–27, 0%) | 18 (9–32, 0%) |

A centred blast always kills to 10 m; an edge-of-body blast does at least 126 to 10 m and usually kills; kills fade out at 12–14 m and never happen from 15 m (pinned in `sim/shotgun.test.ts`).

**Pellet streaks (D163):** each pellet is drawn as a 110 ms streak (two crossed quads, wider and brighter with distance, near end sliding toward the hit) plus a spark puff where it hits a wall (260 ms). One merged mesh + one Points object per blast, pool of 4 blasts (`render/pelletBlast.ts`). Streaks stop on players' drawn hitboxes (cosmetic).

The kill line is tuned against **150** total HP (shields are being cut to 50). The tests read the limit from `TOTAL_HP` and cap it at 150, so they hold before and after that change. With today's 200 HP the guaranteed kill ends at about 4 m.

**Feedback.** One blast counts as one shot fired and, if any pellet lands, one hit, for accuracy stats. Each victim gets one `damaged` event and the shooter one `hitConfirm` per victim with the summed damage: never one message per pellet.

**Kill fling (s19, cosmetic, client-only).** A Super Shotgun kill (kill event weapon `shotgun`; every other weapon keeps the plain death clip in place) throws the victim's body back, away from the killer, in an "almost ragdoll" arc. No server physics and no protocol change: the client takes the killer's position when the `kill` event arrives (our predicted position, or the killer's interpolated one) and starts the fling when the interpolated view shows the victim die (a kill event up to 0.3 s late still flings). `render/fling.ts`, numbers in `FLING`:

- **Launch** along the killer → victim line (horizontal; straight back from the victim's facing if the killer is unknown). Proximity 1 at ≤ 2 m to 0 at ≥ 12 m sets the speed: 6.6 → 4 m/s back and 4.9 → 3.4 m/s up (apex 1.2 → 0.6 m, first landing after 1.0 → 0.7 s; s21, was 5 → 3.2 and 3.4 → 2.2). Gravity 9.81.
- **Landing:** bounces keep 42% of the fall speed (none under 0.8 m/s), each impact keeps 65% of the horizontal speed, then it slides at 7 m/s². Total travel on flat ground (s21): **8.8 m at point blank, 7.8 m at 4 m, 6.6 m at 6 m, 4.6 m at 10 m, 3.7 m at 12 m+** (was 4.3 → 1.7 m).
- **Body:** the root turns (critically damped, 14 rad/s) so the back leads, and the death clip, which falls backward, plays 1.8× faster (s21, was 1.6×) so the body is laid out flat in mid-air. 14 limb channels (upper/lower arms and legs, neck, chest) flail on under-damped springs (10 rad/s, ζ 0.3) layered on the clip: a seeded kick at launch (chest and neck whip back), a loose spread in the air, a kick per landing, then they settle onto the clip pose (s21: launch kick 11 rad/s, landing kick 1.4 per m/s, clamped ±2 rad; was 7, 1.1, ±1.6). Seeded by the victim id, fixed 60 Hz steps: the same fling at any frame rate.
- **Map:** three raycasts per step against the shared physics world: the motion (body radius 0.25 m; walls reflect 10% and keep 30% of the speed), head clearance along the throw (grows from 0.25 to 1.45 m as the clip lies the body down, so the head never ends inside a wall), and the floor (steps up onto low ledges, falls off high ones). Stops after 4 s at most; the corpse then stays until the respawn as before.
- **Own death:** if a shotgun kills you, the death camera eases 1 → 2.2 m back along the blast (stopped 0.3 m short of a wall), drops 0.7 m and tips up 0.45 rad over 0.55 s (s21, was 0.5 → 1.1 m, 0.5 m, 0.3 rad, 0.45 s), with a camera shake of 0.5–1.

## Revolver (secondary, s17)

The alternative secondary: pick **Pistol** or **Revolver** independently of the class, in the lobby, on the death screen (keys 5 / 6) or in the Esc menu (any time, also while alive). The choice applies at your **next spawn** and the client remembers it (localStorage `fps.secondary`, default Pistol); the server validates it (protocol v15 `selectSecondary`, [04](04-protocol.md)). It takes the secondary slot (key 2, the old pistol slot), so a life carries either the Pistol or the Revolver, never both. `WEAPONS.revolver` holds every number.

**The idea: one shot anywhere on the body, but hard to land.**

| Stat | Value | Why |
|---|---|---|
| Damage | **160**, head ×1.0, no body zones | One hit on any hitbox kills a full 150 HP player: head, chest, arms (the body capsule), stomach, legs, feet. 160 leaves a margin so a tiny falloff doesn't save anyone |
| Falloff | full to **35 m**, linear to ×0.5 (80) at 60 m | One-shot out to ~38 m (×0.9375); a 40 m hit does 144, 50 m 128: long range is a two-shot, not a free kill |
| Walls (D187) | ×0.5 per wall | 80 through one wall: never a one-shot through cover |
| Fire | semi, **0.9 s** between shots | A miss costs most of a second; against an SMG (200 ms TTK) you get one try |
| Spread | **1.5°** hip cone, no ADS to tighten it; ×1.5 moving (2.25°), ×1.5 in the air (2.25°, s17; jetting counts as moving), ×0.75 crouched; no burst growth | The first shot is not pinpoint: certain at 10 m, a coin flip at 20–30 m, poor on the move or jumping (table below). Uses the shared `SPREAD` multipliers, no special code |
| ADS | **none** (`noAds`) | The ADS button does nothing: no zoom, no tighter cone, no ADS move speed |
| Recoil | 6° kick, ±1° wobble, recovers at 10°/s | A big visible flip; back on target in 0.6 s, before the hammer is ready |
| Cylinder | **6** rounds + 18 spare (3 reloads), reserve cap 18 | Few shots per life |
| Reload | **2.6 s** (pistol 1.5 s) | Six chambers; long enough to punish emptying it |
| Draw | **0.6 s** to bring it up (pistol 0.35 s) | Can't be a quick finisher after the primary runs dry |
| Move speed | ×1.00 | |

**First-shot hit rate** on a standing player, aimed dead centre on the chest (1.1 m), real stand hitboxes, 2,000 spread seeds (`packages/shared/src/sim/revolver.test.ts` pins the bands):

| Shooter | 10 m | 20 m | 30 m |
|---|---|---|---|
| Standing (1.5°) | 100% | 63% | 39% |
| Moving (2.25°) | 84% | 39% | 21% |
| Airborne (2.25°, ×1.5 since s17; same as moving) | 84% | 39% | 21% |
| Crouched (1.13°) | 100% | 84% | 56% |
| Pistol, aimed (0.6°), for comparison | 100% | 100% | 100% |

**TTK note:** a hit is an instant kill (inside ~38 m), so the revolver's TTK is "time to land one shot". Up close it beats everything that needs several hits; at 20–30 m it misses about half of its first shots standing still, and each miss costs 0.9 s, by which time the AR (300 ms) or SMG (200–270 ms) has usually killed. Measured hipfire TTKs are in the table above (median 0.90 s at 30 m: one miss on average).

**Feel and look (client).** No ADS animation: the viewmodel always stays on its hip pose, and the crosshair keeps showing the hip cone (it widens when moving or jumping). Procedural model from primitives (`render/revolverModel.ts`: blued frame, six-shot cylinder, long barrel with a rib and a front blade, hammer, wooden grip; vertex colours, one mesh, about 300 triangles), held **one-handed** (s23, D224: right hand only) in first person and by remote players, whose left arm hangs relaxed at the side. Heavy viewmodel kick. Synthesized magnum shot (sharper crack and a deeper, longer boom than the pistol, heard further), and a reload of cylinder out, three shell clicks, cylinder shut. Kill feed `Killer [Revolver] Victim` (kill weapon `revolver`).

**Drops.** Like the pistol, the revolver is never dropped. Every death drop carries one secondary mag (stored as 12 pistol rounds): a Pistol carrier takes 12 pistol rounds, a Revolver carrier one revolver mag (6 rounds), up to their reserve cap ([09](09-ammo-and-pickups.md)).

## Rocket Launcher (map pickup, s13)

The map pickup in the third **special** slot (key `3`, joins the Q cycle), replacing the Super Shotgun there: same pads, same 60 s respawn ([09](09-ammo-and-pickups.md)). `WEAPONS.rocket` holds the handling; `ROCKET` in `config/throwables.ts` holds the rocket.

| Stat | Value |
|---|---|
| Rockets | 1 loaded + 2 spare = **3** per pickup; removed 1 s after the last |
| Reload | 1.6 s (s19, was 2.5 s), starts by itself when empty |
| Fire interval | 1 s (semi) |
| ADS | 0.25 s, zoom ×1.5, iron sights over the tube |
| Spread | none: the rocket leaves along the crosshair |
| View kick | 3° per shot |
| Move speed | ×0.9 |

**The rocket** is a server-simulated projectile (the throwables system, kind `rocket` on the wire since protocol v12): launched from the eye along the aim at **35 m/s**, no gravity and no inherited velocity, swept every 60 Hz tick against the map and the current hitboxes grown by 0.15 m (no lag compensation, like throwables; never the shooter). It explodes on the first wall, floor or player it touches, or in the air after **3 s**.

- **Direct hit:** the player it touches takes **150** (a kill from a full 150 HP) **plus** the splash, as one hit.
- **Splash** (D202; D191 was 150 within 1.5 m → 60 at 5 m of the core): radius **5.5 m**, **175** (a full-HP kill with margin) within **2 m**, linear to **75** at 5.5 m, measured to the **surface of the body** (distance to the body core minus the body radius, so a rocket at someone's toes is ~0 m and a floor hit up to ~1.8 m short of their feet still kills). Occlusion: no damage only when the lines from the blast to the body centre, head **and** feet are all blocked, also checked from 0.5 m above the impact (`ROCKET.losLiftM`), so a rocket into a step or ledge face below someone still reaches them.
- **Self-damage:** the shooter takes **50%** of the splash they are in (a rocket at your own feet: 87.5). A self-kill is a death with no credit. No knockback (no rocket jumping).
- Kill feed `Killer [Rocket] Victim` (kill weapon `rocket`). A rocket is one shot fired, and one hit if it hurts anyone but the shooter.

**Look and sound (client).** Launcher: a low-poly olive tube with a flared muzzle, pistol grip and front grip from primitives (`render/rocketModel.ts`, vertex colours, one mesh; no asset or texture), held by remote players, floating on the pad and lying as a drop. Rocket: a dark body with an additive glowing tail, no smoke. No tracer: the muzzle flash only, then the rocket from the snapshots. The explosion is the grenade's flash, light pulse, camera shake and sound. Launch: a synthesized pop, thump and hiss, louder than any gun. The offline sandbox gives and fires the launcher but has no rockets (it doesn't simulate projectiles).

## Flamethrower (map pickup, s15)

The second **special** pickup, on its own pad on every map ([09](09-ammo-and-pickups.md)). It shares the special slot with the Rocket Launcher: you carry at most one special, and picking up the other replaces it. `WEAPONS.flamethrower` holds the handling; `FLAME` in `config/flame.ts` holds the flame.

| Stat | Value |
|---|---|
| Fuel | **100** per pickup, no reserve, no reload; burns **20 fuel/s** (5 s of flame); removed when empty |
| Fire | auto, held: one fuel unit every 0.05 s (`fireIntervalSec`) keeps the flame lit |
| ADS | 0.2 s, zoom ×1.1 (barely: no real sights, a blade on the nozzle) |
| Spread / view kick | none |
| Move speed | ×0.95 |

**Damage (server).** Every 60 Hz tick the flame is lit, the server checks every other living player against the lag-compensated hitboxes:

- **Range 8 m** (to the surface of the body capsule) and inside a **12° half-angle cone** around the aim (the body's radius widens the cone a little at close range).
- **Line of sight** from the eye to the body centre or the head; walls stop the flame (no penetration, unlike bullets).
- **6 per tick** (360/s) at the muzzle, falling linearly to **50%** (3 per tick) at 8 m. Several players in the cone all burn.
- **Afterburn:** every player the flame touches is set on fire for **1.5 s**: **4** damage every **0.5 s** (12 in total). Being touched again refreshes the 2 s and the owner (it never stacks). Damage is credited to the player who lit it, also after they die; a kill by fire reads `Killer [Flamethrower] Victim` (kill weapon `flamethrower`). A burning player who respawns is no longer burning.
- **No self-damage**, and the flame doesn't hurt you through your own afterburn.
- **Kill times (s18, D214):** the flame itself does the killing now, the afterburn only finishes someone off. A 150 HP player held in the flame dies in about **0.42 s** at the muzzle, **0.55 s** at 4 m and **0.82 s** at 8 m (was 0.55 / 0.73 / 1.0 s with the old 240/s flame and 80-damage afterburn). Someone who breaks contact takes at most 12 more (was 80), so escaping the flame now actually saves you.
- All of it goes through the same `applyDamage`/`hit()` path as bullets (shield first, damage numbers, assists). The `damaged` and `hitConfirm` events are **batched per victim**: at most one every 0.1 s (6 ticks) with the summed damage; a kill sends its batch at once. Flame ticks don't count as shots fired or hits for accuracy.

**Look and sound (client).** Gun: a red fuel tank under a steel wand with a flared nozzle, pistol and front grip and a blue pilot light, from primitives (`render/flamethrowerModel.ts`, vertex colours, one mesh). Flame: pooled additive point sprites (`render/flames.ts`), at most **64 particles per emitter** and one draw call each, travelling 16 m/s for about the 8 m range and stopped by the first wall (one ray per stream per frame). Your own stream (s18, D215) leaves the nozzle of the first-person gun: the nozzle is mapped from the viewmodel camera to the world camera at the same pixel and depth (`viewmodelToWorld`), the stream runs along your aim and ends where the server's flame does (the first wall, or 8 m from the eye), and a small flickering additive glow sits on the nozzle while it burns (one sprite in the viewmodel pass); above the Low preset up to two small orange point lights flicker with the streams. Burning players get small rising flames on their body, and your own screen gets an orange flickering edge while you burn. Sound: a synthesized ignition whump and a looping roar (see [11](11-hud-ui-audio.md)). The snapshot's per-player `flaming` and `burning` bits drive all of it for other players ([04](04-protocol.md)). The offline sandbox gives the flamethrower and draws and plays its flame locally (it hurts nobody).

## Throwables (sticky grenade, throwing knife)

Every life starts with **1 sticky grenade and 1 throwing knife** (`GRENADE.perLife`, `KNIFE.perLife` in `config/throwables.ts`). Nothing resupplies them during a life: no pickup, drop or health pack gives more. They are thrown on the key press (G grenade, F knife; pad LB / D-pad right; buttons 12–13 in protocol v11) and the server simulates the flight; the client only predicts the count going down and the whoosh.

**Throwing.** From the eye, along the aim (view + recoil, the crosshair), at the kind's speed plus **half the thrower's velocity**. Not while dead, on a ladder or mantling, and not within **0.15 s** of another throw (`THROW.cooldownSec`). A throw **cancels a reload** (ammo kept, like a swap) and the gun can't fire for the same 0.15 s; sprinting, aiming and swapping don't block it. Throwing ends spawn protection, like firing. Both keys on one tick: the grenade goes.

**Flight (server, 60 Hz).** Gravity 9.81 m/s² × the kind's multiplier, then the segment moved this tick is swept against the map (a Rapier raycast) and against every other living player's current hitboxes grown by 0.1 m (no lag compensation for projectiles). The thrower's own hitboxes are never hit. The snapshot carries each live projectile (protocol v11, [04](04-protocol.md)); clients interpolate them like drops.

| | Sticky grenade | Throwing knife |
|---|---|---|
| Speed | 18 m/s | 30 m/s |
| Gravity | ×1 | ×0.5 (flatter arc) |
| Hit radius vs players | 0.1 m | 0.1 m |
| On a player | sticks to them at the hit point and rides along | **kills** (any body part; goes through the shield), then is gone |
| On the map | sticks where it hit | sticks for **20 s**; only its thrower takes it back by walking within **1.2 m** (+1 knife, never over 1) |
| Timer | explodes **1.6 s** after it sticks; **4 s** after the throw if it never touches anything | removed after 5 s in the air (thrown off the map) |

**Explosion.** Radius **5 m**: **200** damage within 1.5 m, falling in a line to **20** at 5 m, nothing beyond. The distance is measured to the nearest point of the target's body core (bottom of the body capsule to the head centre). The map blocks it: a target takes nothing when both the line from the blast to their body centre **and** the line to their head are blocked (so a head over a low wall still gets hit). The player a grenade is stuck to **always dies** (`GRENADE.stuckDamage` 1000). Damage goes through `applyDamage` (shield first) with no headshot multiplier; spawn protection still protects. The thrower can hurt and kill themselves: that's a death with no kill, no damage credit and no hit marker (FFA never scores a suicide). A grenade stuck to a player who dies of something else stays where they fell; one stuck to a player who leaves stays in place; a thrower who leaves takes their projectiles with them. Everything thrown is cleared at match start and end. At most 48 projectiles exist at once (the oldest stuck knife goes first).

**Kill feed:** `Killer [Grenade] Victim`, `Killer [Knife] Victim` (kill event `weapon` is `grenade` / `knife`).

**Feedback (client).** Grenade: a small dark-green sphere that blinks red once stuck; knife: a 2-box blade and handle that tumbles in flight. Explosion: an additive flash sphere growing to 2.6 m and fading over **0.4 s**, a point-light pulse (Medium and High; the light is always in the scene at intensity 0, so no shader recompiles), and camera shake for the local player within **8 m** (stronger closer). Sounds (synthesized): throw swish, stick thunk + armed beep, explosion, knife thud (stuck in a wall or hitting a player). While a grenade is stuck to you the HUD says "Sticky grenade on you!". The offline sandbox doesn't simulate projectiles.
