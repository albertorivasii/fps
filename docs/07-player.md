# 07 — Player

**Status: decided (D16, D18). Numbers are proposed tuning values.** Each player has 50 shield on top of 100 health. The shield comes back after you avoid damage for a few seconds. Health only resets when you respawn. Movement is grounded and weighty like older Call of Duty games: sprint, crouch, slide, jump, mantle, and ladders, with no drift and no free bunny hops. Sliding was added by user request (D158), and a Black Ops 3-style jetpack thrust jump by user request in s17 (see Jetpack below).

## Health and shields

| Stat | Value |
|---|---|
| Shield | 50 |
| Health | 100 |
| Total effective HP | 150 |
| Shield regen delay | 4.0 s after the last damage taken |
| Shield regen rate | 25 /s (empty → full in 2 s) |
| Health regen | none (resets to 100 on respawn) |
| Fall damage | none |

**Damage order:** damage hits the shield first and any overflow carries into health in the same hit (e.g. 30 damage on 10 shield → 0 shield, −20 health). The headshot multiplier applies whether or not the shield is up.

The HUD bars fill relative to `HEALTH.maxShield` / `maxHealth`, so a full 50 shield is a full bar.

**Feedback:** the shield bar flashes and the screen edge gives a blue crack flash at 0 (visual only, no audio in v1). The screen edges tint red as health drops below 50.

## Movement (in `config/player.ts`)

| Parameter | Value |
|---|---|
| Walk/run speed (default movement) | 5.5 m/s forward |
| Strafe / backpedal speed | ×0.85 / ×0.80 of the forward speed (4.68 / 4.40 m/s walking). Diagonals blend on an ellipse (forward-diagonal ×0.93) |
| Sprint speed | 7.5 m/s. Forward ±45° only. Unlimited duration (proposed) |
| Sprint → fire delay | 0.20 s. Skipped once ADS is half in (s17): aiming out of a sprint fires as soon as the sights are halfway up |
| Crouch speed | 2.75 m/s |
| ADS speed multiplier | ×0.6 (aimed walk 3.3 m/s) |
| Aimed sprint (s17) | Sprint held while aiming: the gun stays up and fires, at sprint speed ×0.75 at full ADS (5.6 m/s; `adsSprintSpeedMult`, blended by ADS progress) |
| Weapon speed multipliers | SMG ×1.05, Pistol ×1.05, AR ×1.00, Revolver ×1.00 (s17), Sniper ×0.92 |
| Ground accel / friction | Reach top speed in about 0.1 s (55 m/s²), stop in about 0.08 s (68.75 m/s²) |
| Reversal cost | Pushing against more than 2 m/s of ground velocity cuts top speed by 35%, recovering over 0.35 s |
| Landing cost | Hitting the ground faster than 4 m/s (a drop of more than one step height) cuts horizontal speed and top speed by 35%, recovering over 0.35 s |
| Jump height | 1.0 m. Lower while a reversal or landing cost is active (×(1 − cost) on jump velocity: about 0.45 m straight off a landing) |
| Gravity | 20 m/s² |
| Air control | 10% of ground accel (5.5 m/s²), 30% while jetpack thrust is on. No air friction. It steers and brakes but never pulls you below your current speed (s17) |
| Jetpack (s17, hold since s18) | Jump, then press and hold jump in the air: thrust while held (climbs at 3 m/s), up to 1.2 s of fuel that refills on the ground. See Jetpack below |
| Player height standing / crouched | 1.8 m / 1.15 m |
| Eye height standing / crouched | 1.65 m / 1.0 m |
| Capsule radius | 0.35 m |
| Step-up height | 0.4 m (stairs need no jump) |
| Sliding | crouch press while sprinting; see Slide below (D158) |

### How movement feels (session 5: "no ice skates")

The rules below are what the numbers above are for. `movement.test.ts` checks each one as a bound.

- **You stop when you let go.** No key held: ground velocity is braked at the friction rate. Walk stops in 5 ticks and 0.18 m, sprint in 7 ticks and 0.35 m.
- **You turn when you turn.** With a key held, the change in velocity is split along the current velocity: the part that slows you down is braked at the friction rate, and the rest is added at the acceleration rate, both at once. A 90° turn (keys or mouse) sheds the old direction in 7 ticks and carries 0.19–0.22 m along it (before: 9 ticks, 0.34 m), then holds the new line with no sideways drift.
- **Reversing costs something.** A reversal brakes to a stop first (5 ticks), then top speed is cut by 35% and recovers linearly over 0.35 s. Left-right strafe spam with 0.3 s per side averages 3.0 m/s sideways (before: 3.7 m/s).
- **A jump is a committed arc.** Air control is 10% of ground acceleration: a standing jump with a strafe key held reaches 4.2 m/s by landing (before: the full 5.5), and holding the opposite key through a whole jump no longer reverses you.
- **A jump keeps the speed you took off with (s17).** In the air, the speed air control steers toward is the larger of your ground top speed and your current speed, so it can turn and brake you, but never drags you back to walk speed. A sprint-jump stays at 7.5 m/s whether or not Sprint is still held, and a slide-jump keeps the slide's speed (about 10–11 m/s) all the way to the landing. Before s17 the air pulled every jump back toward walk, sprint or (with crouch still held) crouch speed at 5.5 m/s², so a slide-jump lost about 3 m/s before landing and then lost another 35% on the landing: it felt like the jump killed the slide.
- **Landing does not carry momentum.** Horizontal speed is cut by 35% on impact and top speed recovers over 0.35 s. A jump taken during that time is lower. Bunny hopping at a sprint averages about 6.3 m/s (before: 7.5, the same as sprinting, so hops were free).
- **Steps do not stall you.** While the capsule rides up a step edge the controller moves it up and reports less horizontal travel; that is no longer treated as hitting a wall. Steps of 0.3–0.4 m used to drop you to 0.2 m/s for about 0.2 s.

The two costs share one number, `PlayerState.moveSlow` (0..1, the fraction of top speed lost). It takes the larger of the two, never their sum, and recovers at `slowRecoverPerSec` on every step. It is not sent in snapshots: the client predicts it, and a wrong value heals itself as it decays.

## Slide (D158–D160, D166, s12)
- **Start:** a crouch *press* while you were sprinting last tick, on the ground, not on a ladder, at ≥ `slideMinSpeed` 6.375 m/s (85% of sprint, so the sniper qualifies), and off cooldown.
- **Entry:** +3.5 m/s along your velocity, capped at 11 m/s (s12; D166 2 / 9.5, D158 1.5 / 9). From a 7.5 m/s sprint that is the full 11 m/s; a sniper (6.9 m/s sprint) peaks at 10.4 m/s. Crouch capsule and hitboxes; sprint off.
- **During:** crouch doesn't need to be held. Speed drops by 5 m/s² (s12; D166 4.5, D158 7). From a full sprint the slide runs the whole 1.6 s, 11 → 3 m/s, and covers about **11 m** (D166: 9.5 → 2.75 m/s in 1.5 s, about 9 m); it ends on the timeout just above the end speed and hands over to crouch-walk (2.75 m/s). Steering at most 40°/s. Firing works as normal (crouch + moving spread).
- **Ends** (then a 1 s cooldown): below 2.75 m/s, after 1.6 s, leaving the ground, mantling, or jumping. A slide-jump keeps the slide speed through the whole jump (s17: no air drag; it decays only through your own air control) and stands you up. From a full sprint, jumping 0.1 s into the slide covers about 6.5 m in the air against about 4.7 m for a sprint-jump. The landing cost still applies when you come down. When it ends on its own you stay crouched only if crouch is held.
- **Slide cancel (D166):** press crouch again during the slide: you stand up (if there's room) at sprint speed. In crouch-toggle mode a crouch press while sprinting forward is sent as a one-tick press instead of flipping the toggle, so the first press slides, the second cancels, and you aren't left crouched.
- **State:** `PlayerState.slideTicks` / `slideCooldownTicks`, sent in your own snapshot entry (protocol v9) for reconciliation. Numbers in `MOVEMENT.slide*`.
- **Feedback:** FOV +5° and 3° camera roll, a 0.45 s synthesized scrape (heard from others to 16 m; remote slides are inferred from crouched + grounded + faster than 4.5 m/s), no footsteps while sliding. Remote avatars use the crouch pose.

## Jetpack (s17; hold to thrust since s18)
Everyone has it; it is a movement mechanic, not a weapon. Numbers in shared `JETPACK` (`config/player.ts`).
- **Controls (s18, like Black Ops 3):** jump once from the ground as normal, then press jump again in the air and **hold** it: you thrust for as long as jump is held and fuel lasts, and the thrust stops the tick you let go. Press and hold again mid-air while fuel remains. Thrust needs a *fresh press in the air*: holding jump straight through the ground jump never thrusts. Walking or sliding off a ledge, the first press in the air starts it. (s17 was one 0.45 s burst per press.)
- **Thrust:** the thrust replaces gravity and drives your upward speed to **3 m/s** at 30 m/s²; a fall stops the moment it starts. So a press is a quick upward boost and holding is a steady, slow climb, not a rocket. A short 0.3 s hold from the top of a jump lifts you about 1 m. Air control is 30% of ground acceleration while thrusting (10% otherwise), still never adding speed past your current speed.
- **Walls (s20):** flying into a wall doesn't stop the thrust: you lose the speed into the wall (or slide along it at an angle) and keep climbing at the full rise speed. A wall's top edge catching the rounded top of the capsule is not a ceiling: the move rises first and then goes across, and upward speed is only cut when the capsule really can't go higher (a roof, a beam, an overhang). So thrusting forward into a building carries you straight up its face and onto the roof (mantle). The same rule helps ordinary jumps.
- **Mantle first:** a mantle takes the press when a ledge is in reach, and holding jump while flying at a ledge mantles you onto it (thrust ends).
- **Fuel:** in ticks of thrust, **1.2 s** of continuous hold (`PlayerState.jetFuel`, 72 ticks). It refills only on the ground, on a ladder or while mantling: after a **0.4 s** delay from the last thrust, 2 ticks of thrust per tick (empty → full in 0.6 s). Full on spawn. Holding with an empty tank does nothing; you come down.
- **Height cap:** the thrust never lifts your feet above the world's jet ceiling: **4.5 m** (`maxFeetY`, the height of a jump from the 3.5 m roofs that are every map's highest platforms, doc 10), or lower on a map whose perimeter walls are low (2 m below the lowest perimeter top, more than a mantle's reach). All three maps have 7 m perimeters, so their cap is 4.5 m; test-box (4 m walls) gets 2 m. The thrust eases off as you near the cap so the coast after it doesn't pass it, and no thrust starts above it. So the jetpack reaches nothing that a jump and mantle from a roof couldn't, and nobody can clear the map edge. A full tank held from the top of a jump reaches the cap (about +3.5 m); held straight after the jump, about 4.2 m.
- **Accuracy and shooting:** while thrust is on you shoot as if moving on the ground (no airborne spread). Thrust is never sprinting (s19), even with Sprint held, so every gun can aim and fire the whole time you fly, with no sprint-out delay; the Revolver hip-fires (it has no ADS, D205) (doc 08).
- **State and wire:** `jetFuel`, `jetTicks` (s18: ticks the current thrust has been held, capped at 255; 0 = not thrusting) and `jetDelayTicks` (recharge delay) are server-authoritative and sent in your own snapshot entry (protocol v15, unchanged layout); other players get a `jetting` fx bit. Whether thrust continues depends only on the held jump button and those fields, so prediction matches the server exactly.
- **Feedback:** a small fuel bar under the crosshair, shown only while the tank isn't full or thrust is on (doc 11); an ignition pop and a held thrust loop that fades out when thrust stops (others' heard positionally); a short blue-white exhaust plume from the back (16 additive sprites, pooled with the flamethrower particles); your own plume sits behind and below the camera, so you see it only looking down.
- **Controller:** the jump button (A by default, or wherever it is bound).

## Crouch
- **With sprint (D158):** holding crouch stays crouched while Sprint is held; a Sprint *press* stands you up; a crouch press, or crouch held without Sprint, crouches you.
- Hold Ctrl or C (a toggle option is in settings). Ctrl+W would close the tab, so while you're connected the page asks before closing (D144).
- Reduces hipfire spread by 25%.
- Can't stand up if blocked overhead.

## Mantle
- Triggered by pressing jump (or holding jump while airborne) when facing a ledge between **0.5 m and 1.6 m** above your feet that has standing room on top.
- Takes 0.35 s, during which you can't fire. The animation lerps you up and over.
- Mantle checks use shapes from the map data (see [10](10-maps.md)).

### Window vault (s12)
- If the ledge has **no standing room** on top (a lintel or wall above it), the same jump press **vaults you through** instead, when all of these hold (numbers in shared `MANTLE`):
  - the sill is **thin**: the wall is at most `windowMaxDepth` **0.6 m** deep;
  - the gap above the sill is at least `windowMinOpening` **0.8 m** tall and a capsule (0.7 m) wide. You don't have to be centred: the vault lines you up with the gap if it is wide enough;
  - there is **floor on the far side** where a crouched player fits, no more than `windowMaxDrop` **2.5 m** below the sill top.
- Takes `vaultDurationSec` **0.45 s**, crouched (crouch hitboxes), and you can't fire: rise to the sill, move through the gap at sill height, drop onto the far floor. You land crouched and stand up if there is room.
- The camera ducks to `vaultEyeHeight` **0.45 m** above the feet during the vault, so the view goes through the gap rather than through the lintel.
- Same shared sim on client and server. The vault reuses the mantle state (`MantleState.over` = feet height over the sill, in memory only), so no protocol change: the snapshot's crouch flag already matches.
- A ledge with standing room (a sill under an opening 1.8 m+ tall, or a plain wall) is still a normal mantle onto its top.

## Ladders
- Map-defined ladder volumes. Moving forward into a ladder attaches you to it.
- Climb speed 3.5 m/s with W/S. Jump detaches you, pushing you backward.
- You can't fire while on a ladder, but can swap weapons. Reaching the top automatically mantles you onto the platform.

## Default controls

| Action | Key |
|---|---|
| Move | WASD |
| Look | Mouse (Pointer Lock, raw input via `unadjustedMovement` where supported) |
| Fire / ADS | LMB / RMB |
| Jump / mantle | Space |
| Crouch | Ctrl or C |
| Sprint | Shift (hold) |
| Reload | R |
| Melee | V or Mouse4 |
| Swap primary ↔ secondary (Pistol or Revolver, s17) | 1 / 2 / Q / scroll |
| Rocket Launcher (while carried) | 3, and it joins the Q / scroll cycle |
| Throw sticky grenade / knife | G / F (on press; see [08](08-weapons.md) Throwables) |
| Interact (pick up weapon) | E (hold 0.3 s) |
| Scoreboard | Tab (hold) |
| Menu / release mouse | Esc |

All keys can be rebound in settings (proposed). Enter is reserved for chat.

### Controller (D164–D165)
Gamepad API, standard mapping (PlayStation: A = Cross, B = Circle, X = Square, Y = Triangle). Merged into the same input as keyboard and mouse; no protocol change. Pad play doesn't need pointer lock. Not in the `?offline` sandbox.

| Action | Pad |
|---|---|
| Move / look | Left stick / right stick (radial deadzones 0.15 / 0.12, look curve exponent 2, 200°/s default; invert Y shared with the mouse) |
| Sprint | L3, toggled on; ends when forward stick < 0.3, or on fire or crouch. Aiming keeps it (s17): sprint + aim is an aimed sprint, and letting go of aim sprints again |
| Aim / fire | LT / RT (threshold 0.3) |
| Jump / mantle | A |
| Crouch / slide | B (hold/toggle per setting; from a sprint it slides) |
| Reload / interact | X (press reloads; held, it interacts like E) |
| Swap weapon | Y |
| Melee | RB |
| Rocket Launcher | D-pad up |
| Throw sticky grenade / knife | LB / D-pad right |
| Esc menu | Start (toggles) |
| Scoreboard | Back / View (hold) |
| Primary / pistol | unbound (Y cycles) |

**Custom buttons.** The table above is the default layout (`DEFAULT_PAD_BINDINGS` in `apps/client/src/input/padBindings.ts`). Every button action can be rebound in Settings → Controller buttons; the sticks stay fixed (left move, right look) and Start is always the Esc menu. Buttons are standard-mapping indexes, LT/RT included (past the 0.3 threshold), plus the D-pad, L3/R3 and Back. The special behaviours follow the action, not the button:
- **Sprint** toggles on from whatever button it's on; fire or crouch end it (from their own buttons), and crouch keeps it one tick so it slides. Aiming doesn't end it (s17, aimed sprint).
- **Reload** is one tick per press; every other action is held while its button is down, like a key.
- **Reload and interact may share a button** (the default X: press reloads, hold interacts). No other two actions share one.
- **Conflicts swap:** binding a button already in use gives the other action your old button; if that button is still taken (the reload/interact partner), the other action is left unbound.

Bindings are saved with the other settings (`input.padBindings`). Bad saves fall back per action; an action missing from an older save gets its default only if that button is free; a save where two actions clash resets to the defaults.

#### Aim assist (s13)
Modest console-style assist so the controller is playable against mouse players: noticeable, not strong. **Controller only**: it runs only while the pad is the device in use (its sticks or buttons were used last; any mouse movement or key press switches it off until the pad is used again). Client-side view adjustment only: the InputCmd still carries plain yaw/pitch, so no protocol or server change. Numbers in `AIM_ASSIST` (`apps/client/src/input/gamepadConfig.ts`), math in `input/aimAssist.ts`.

- **Targets:** other players as drawn (interpolated), alive and not spawn-protected, within **40 m** hip / **60 m** aiming (eye to chest), and in sight (a map raycast from your eye to their chest). The aim point is the chest (halfway between the bottom of the chest and the top of the body hitbox), never the head. The one nearest the crosshair wins.
- **Cone:** the crosshair counts as on a target within atan((0.35 m body radius + 0.35 m margin) / distance) of its chest: about 4° at 10 m, 1° at 40 m.
- **Slowdown:** inside the cone the right stick turns at **60%** of its speed (**50%** while aiming, from adsT 0.5).
- **Tracking:** inside the cone, while the left or right stick is pushed, the view follows **25%** (hip) / **40%** (aiming) of the target's angular motion relative to your camera (its strafe and yours), capped at **20°/s**. Nothing when both sticks are at rest, nothing on the first frame on a new target, and a bearing jump over 10° in one frame (respawn) is ignored.
- **No snap** to target on aim.
- **Settings:** "Aim assist" toggle (default on) and "Aim assist strength" 0–100% (default 100% = the numbers above). Strength scales the slowdown towards none and the tracking fraction and cap towards 0; 0% is off. Saved under `input.pad`.

