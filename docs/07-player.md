# 07 — Player

**Status: decided (D16, D18). Numbers are proposed tuning values.** Each player has 50 shield on top of 100 health. The shield comes back after you avoid damage for a few seconds. Health only resets when you respawn. Movement is grounded and weighty like older Call of Duty games: sprint, crouch, jump, mantle, and ladders, with no sliding, no drift, and no free bunny hops.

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
| Sprint → fire delay | 0.20 s |
| Crouch speed | 2.75 m/s |
| ADS speed multiplier | ×0.6 |
| Weapon speed multipliers | SMG ×1.05, Pistol ×1.05, AR ×1.00, Sniper ×0.92 |
| Ground accel / friction | Reach top speed in about 0.1 s (55 m/s²), stop in about 0.08 s (68.75 m/s²) |
| Reversal cost | Pushing against more than 2 m/s of ground velocity cuts top speed by 35%, recovering over 0.35 s |
| Landing cost | Hitting the ground faster than 4 m/s (a drop of more than one step height) cuts horizontal speed and top speed by 35%, recovering over 0.35 s |
| Jump height | 1.0 m. Lower while a reversal or landing cost is active (×(1 − cost) on jump velocity: about 0.45 m straight off a landing) |
| Gravity | 20 m/s² |
| Air control | 10% of ground accel (5.5 m/s²). No air friction |
| Player height standing / crouched | 1.8 m / 1.15 m |
| Eye height standing / crouched | 1.65 m / 1.0 m |
| Capsule radius | 0.35 m |
| Step-up height | 0.4 m (stairs need no jump) |
| **Sliding** | **none** |

### How movement feels (session 5: "no ice skates")

The rules below are what the numbers above are for. `movement.test.ts` checks each one as a bound.

- **You stop when you let go.** No key held: ground velocity is braked at the friction rate. Walk stops in 5 ticks and 0.18 m, sprint in 7 ticks and 0.35 m.
- **You turn when you turn.** With a key held, the change in velocity is split along the current velocity: the part that slows you down is braked at the friction rate, and the rest is added at the acceleration rate, both at once. A 90° turn (keys or mouse) sheds the old direction in 7 ticks and carries 0.19–0.22 m along it (before: 9 ticks, 0.34 m), then holds the new line with no sideways drift.
- **Reversing costs something.** A reversal brakes to a stop first (5 ticks), then top speed is cut by 35% and recovers linearly over 0.35 s. Left-right strafe spam with 0.3 s per side averages 3.0 m/s sideways (before: 3.7 m/s).
- **A jump is a committed arc.** Air control is 10% of ground acceleration: a standing jump with a strafe key held reaches 4.2 m/s by landing (before: the full 5.5), and holding the opposite key through a whole jump no longer reverses you.
- **Landing does not carry momentum.** Horizontal speed is cut by 35% on impact and top speed recovers over 0.35 s. A jump taken during that time is lower. Bunny hopping at a sprint averages about 6.3 m/s (before: 7.5, the same as sprinting, so hops were free).
- **Steps do not stall you.** While the capsule rides up a step edge the controller moves it up and reports less horizontal travel; that is no longer treated as hitting a wall. Steps of 0.3–0.4 m used to drop you to 0.2 m/s for about 0.2 s.

The two costs share one number, `PlayerState.moveSlow` (0..1, the fraction of top speed lost). It takes the larger of the two, never their sum, and recovers at `slowRecoverPerSec` on every step. It is not sent in snapshots: the client predicts it, and a wrong value heals itself as it decays.

## Crouch
- Hold Ctrl or C (a toggle option is in settings). Ctrl+W would close the tab, so while you're connected the page asks before closing (D144).
- Reduces hipfire spread by 25%.
- Can't stand up if blocked overhead.

## Mantle
- Triggered by pressing jump (or holding jump while airborne) when facing a ledge between **0.5 m and 1.6 m** above your feet that has standing room on top.
- Takes 0.35 s, during which you can't fire. The animation lerps you up and over.
- Mantle checks use shapes from the map data (see [10](10-maps.md)).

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
| Swap primary ↔ pistol | 1 / 2 / Q / scroll |
| Super Shotgun (while carried) | 3, and it joins the Q / scroll cycle |
| Interact (pick up weapon) | E (hold 0.3 s) |
| Scoreboard | Tab (hold) |
| Menu / release mouse | Esc |

All keys can be rebound in settings (proposed).
