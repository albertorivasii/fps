# 07 — Player

**Status: decided (D16, D18). Numbers are proposed tuning values.** Each player has 100 shield on top of 100 health. The shield comes back after you avoid damage for a few seconds. Health only resets when you respawn. Movement is grounded like older Call of Duty games: sprint, crouch, jump, mantle, and ladders, with no sliding.

## Health and shields

| Stat | Value |
|---|---|
| Shield | 100 |
| Health | 100 |
| Total effective HP | 200 |
| Shield regen delay | 4.0 s after the last damage taken |
| Shield regen rate | 50 /s (empty → full in 2 s) |
| Health regen | none (resets to 100 on respawn) |
| Fall damage | none |

**Damage order:** damage hits the shield first and any overflow carries into health in the same hit (e.g. 30 damage on 10 shield → 0 shield, −20 health). The headshot multiplier applies whether or not the shield is up.

**Feedback:** the shield bar flashes and the screen edge gives a blue crack flash at 0 (visual only, no audio in v1). The screen edges tint red as health drops below 50.

## Movement (in `config/player.ts`)

| Parameter | Value |
|---|---|
| Walk/run speed (default movement) | 5.5 m/s |
| Sprint speed | 7.5 m/s. Forward ±45° only. Unlimited duration (proposed) |
| Sprint → fire delay | 0.20 s |
| Crouch speed | 2.75 m/s |
| ADS speed multiplier | ×0.6 |
| Weapon speed multipliers | SMG ×1.05, Pistol ×1.05, AR ×1.00, Sniper ×0.92 |
| Ground accel / friction | Reach top speed in about 0.1 s, stop in about 0.08 s (snappy) |
| Jump height | 1.0 m |
| Gravity | 20 m/s² |
| Air control | 30% of ground accel |
| Player height standing / crouched | 1.8 m / 1.15 m |
| Eye height standing / crouched | 1.65 m / 1.0 m |
| Capsule radius | 0.35 m |
| Step-up height | 0.4 m (stairs need no jump) |
| **Sliding** | **none** |

## Crouch
- Hold Ctrl or C (a toggle option is in settings).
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
