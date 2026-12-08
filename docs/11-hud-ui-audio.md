# 11 — HUD, UI and audio

**Status: decided (D30, D33, D149–D150, D154–D156). Layout is proposed.** The HUD shows health, shield, ammo, a kill feed, a match timer with the leading score, a radar, text chat and a Tab scoreboard. There's no killcam. Sound effects (footsteps, gunshots, reloads, melee) were added by user request (D149–D150, superseding D33). Voice chat (D151–D152) was replaced by text chat (D154). All UI is DOM + CSS over the canvas in `apps/client/src/ui`.

## In-game HUD

| Element | Position | Details |
|---|---|---|
| Crosshair | center | Gap grows and shrinks with current spread. Hidden while ADS on the sniper |
| Hit marker | center | Only on server `hitConfirm`. White for body, red for a headshot, X-shaped flash on a kill |
| Damage numbers | right of the hit marker | On each `hitConfirm`, the damage dealt (the server's `damage`: shield + health actually removed, after multipliers, capped at what the target had left). Bold 15 px with a dark outline; white for body, yellow for a headshot, red for a kill. Floats up 20 px and fades over 0.7 s. Hits on the same target within 0.5 s of the previous one add into one number (an AR burst reads 34 → 68 → 102; Super Shotgun pellets, grenades and knives too) and restart its fade; the colour keeps the highest of kill > head > body. Whole numbers. Up to 4 at once (other targets stack above the newest). Pure logic in `ui/damageNumbers.ts`, rendered into a fixed pool of 4 spans (transform/opacity only). Shown only while alive; setting "Damage numbers" (default on). Preview: `?scene=hitmarker` |
| Damage direction | around center | A red arc pointing toward the damage source for 1 s |
| Burning (s15) | screen edges | While you are on fire (afterburn, the snapshot's `burning` bit for you): a flickering orange inset glow around the screen edges, gone when the burn ends or you die |
| Shield + health | bottom-left | Blue shield bar stacked above a white/red health bar, with numbers |
| Ammo | bottom-right | `24 / 90` plus the weapon name, and the pistol's ammo in smaller text. The Super Shotgun class shows its shells like any primary (`2 / 8`). Holding the Rocket Launcher (special slot, v12): `1 / 2` (rocket loaded / spare rockets) with the primary and pistol in the small text; carrying it while holding another gun adds `Rocket Launcher 1 / 2` to the small text. The Flamethrower (s15, same slot) shows its fuel as a percentage, `57%` (`Flamethrower 57%` in the small text). Under it, `Grenade 1 · Knife 1`: the throwables carried (v11) |
| Kill feed | top-right | 18 px semi-bold (D156). The newest 5 kills always stay on screen (D189); a 6th, older row fades after 6 s: `Killer [weapon] Victim` (weapon also `Melee`, `Grenade`, `Knife`, `Rocket`, `Flamethrower`); a kill by a head hit shows a red **◎ HEADSHOT** tag between the weapon and the victim (D147). Your own name highlighted. Rows never wrap; capped at `50vw − 160px` with an ellipsis so they never reach the match bar |
| Radar | top-left | Circular, `clamp(140px, 19vh, 210px)`, turns with your view (up = facing), faint view cone, you as an arrow in the middle. Enemies show as red dots only when they fire (snapshot `shots`), at their interpolated position at that shot; one dot per shooter, held 2 s then faded over 0.5 s; past 40 m pinned to the rim. No melee. Shown only while alive in a match. Numbers in shared `RADAR` (D155). The FPS/ping text sits under it |
| Text chat | bottom-left, above the bars | Enter opens the input, Enter sends, Esc cancels. `Name: text` with the name in the player color; last 8 lines, each fades after 8 s unless the input is open. Shown in lobby, match and results; cleared at match start and on leave (D154) |
| Match bar | top-center | Time remaining, your kills, and the leader's kills ("You 7 · Leader 11") |
| Interact prompt | lower-center | "Hold E — swap for SMG"; "Sticky grenade on you!" while one is stuck to you |
| Spawn protection | lower-center | "Protected" badge while it's active |

## Screens
- **Join:** nickname, invite code, Join. Errors are shown inline.
- **Lobby:** player list (crown on the host), class picker, settings (editable only by the host), Start Match (host only), and the invite code is never shown.
- **Death:** "Killed by X (weapon)", 2 s timer, class picker.
- **Scoreboard (hold Tab):** nickname, kills, deaths, K/D, damage, ping. Sorted by kills.
- **Results:** see [06](06-lobby-and-match.md).
- **Esc menu:** Resume, Settings, Leave.

## Settings (saved in `localStorage`)
Mouse sensitivity, ADS sensitivity multiplier, invert Y, FOV (70–110, default 90), ADS hold/toggle, crouch hold/toggle, key bindings, graphics preset (Low/Medium/High), show FPS/ping, damage numbers (on/off, default on), master and effects volume (0–100, default 70). Enter is reserved for chat and can't be bound. **Controller** section (D164): "Controller connected: <id>" (or "No controller detected"), look speed (40–600 °/s), ADS look × (0.2–2), move and look deadzones (0–0.4), an "Aim assist" toggle (default on) and "Aim assist strength" (0–100%, step 5, default 100; doc 07 "Aim assist"); saved under `input.pad`. Below it, a **Controller buttons** list: one row per button action (every action except movement, in the order of `DEFAULT_PAD_BINDINGS`, so new actions appear automatically), showing its button(s) by Xbox name with the PlayStation name in parentheses, e.g. "A (Cross)". Click a row, then press a pad button to assign it; Esc, Start or 5 s cancels. A button already in use swaps with the other action (doc 07 "Custom buttons"). Start is listed as the fixed menu button. "Reset controller buttons to defaults" restores the doc 07 layout. Saved under `input.padBindings`.

## Sound effects (D149–D150)
All sounds are synthesized in code at startup in `apps/client/src/audio/` (no asset files). One AudioContext, created on the first user gesture; master → effects gain → soft limiter; 10 positional HRTF voices + 6 for your own sounds, at most 16 at once, the quietest replaced first.

- **Remote gunshots** (positional, per weapon) come from the snapshot `shots` when the interpolated view reaches the tick. **Remote reloads** from the `reloading` flag turning on (audible to 10 m).
- **Remote footsteps** from interpolated speed and stance: sprinting audible to 20 m, running 12 m, crouched 5 m and quiet, walking while aimed silent. One step per 2.3 / 1.9 / 1.1 m. Landing thump from a fall at ≥ 4 m/s. The wire has no grounded flag, so remote players count as grounded when |vy| < 0.5.
- **Your own** gunshots, reloads (clicks timed over `reloadSec`), melee whoosh, throw swish and footsteps (×0.45) come from prediction and are not positional.
- **Rocket Launcher** (v12): the launch is its own synthesized sound (soft pop, deep thump, long motor hiss; louder than any gun, `GUN_AUDIO.rocket`), yours from prediction and others' from the snapshot shot entry. The rocket's explosion uses the grenade explosion sound, flash and camera shake. The reload is a rocket sliding in and a latch.
- **Flamethrower** (s15): a soft ignition whump (`shot_flamethrower`) when the flame lights, then a **looping roar** (low rumble, hiss and crackles, rendered once as a 1.6 s seamless loop, `LOOP_IDS`) until it goes out. Yours from prediction, not positional; others' from the snapshot `flaming` bit, positional (equal-power panner, inverse falloff from 4 m) and following the player. At most 6 loops play at once (`FLAME_AUDIO.maxLoops`); loops fade in and out over 60 ms.
- **Throwables** (v11, positional, from the snapshot projectile list when the interpolated view reaches it): another player's throw swish (15 m), a grenade sticking (thunk + short armed beep, 20 m), the explosion (inverse falloff from 10 m), a knife thud when it sticks or hits a player (15 m). Yours too, once they're out in the world. Explosions also flash and shake the camera within 8 m (see [08](08-weapons.md)).
- Not built yet: remote melee (needs a protocol bit), weapon swap, and the non-positional cues (hit tick, shield break, heartbeat, countdown, match sting).

## Text chat (D154)
Server-relayed, no history: the server forwards each cleaned line to everyone in the room (sender included) and stores nothing; the client clears the box at match start and on leave/disconnect. Limits in shared `CHAT`: 120 characters, 5 lines per 5 s per player (excess dropped silently). Code: `apps/client/src/ui/chat.ts` (DOM) and `chatModel.ts` (logic), server `apps/server/src/room/chat.ts`.

- **Enter** opens the input (not while the Esc menu, settings or a rebind is open). While typing, the UI releases pointer lock without opening the Esc menu, and keys never reach the game.
- **Enter** sends (empty just closes) and re-locks the pointer within the key press. **Esc** cancels; if the browser refuses to re-lock, the Esc menu opens after 400 ms (Resume re-locks). Clicking away closes the input and keeps the draft.
- Rendered with `textContent` only.
