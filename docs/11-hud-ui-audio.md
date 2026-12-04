# 11 — HUD, UI and audio

**Status: decided (D30, D33). Layout is proposed.** The HUD shows health, shield, ammo, a kill feed, a match timer with the leading score, and a Tab scoreboard. There's no killcam, voice chat, or text chat. **v1 has no audio.** All feedback is visual. All UI is DOM + CSS over the canvas in `apps/client/src/ui`.

## In-game HUD

| Element | Position | Details |
|---|---|---|
| Crosshair | center | Gap grows and shrinks with current spread. Hidden while ADS on the sniper |
| Hit marker | center | Only on server `hitConfirm`. White for body, red for a headshot, X-shaped flash on a kill |
| Damage direction | around center | A red arc pointing toward the damage source for 1 s |
| Shield + health | bottom-left | Blue shield bar stacked above a white/red health bar, with numbers |
| Ammo | bottom-right | `24 / 90` plus the weapon name, and the pistol's ammo in smaller text. Holding the Super Shotgun: `2 / 2` (shells in the gun / spare shells) with the primary and pistol in the small text; carrying it while holding another gun adds `Super Shotgun 2 / 2` to the small text |
| Kill feed | top-right | Last 5 kills, 5 s each: `Killer [weapon] Victim`; a kill by a head hit shows a red **◎ HEADSHOT** tag between the weapon and the victim (D147). Your own name highlighted |
| Match bar | top-center | Time remaining, your kills, and the leader's kills ("You 7 · Leader 11") |
| Interact prompt | lower-center | "Hold E — swap for SMG" |
| Spawn protection | lower-center | "Protected" badge while it's active |

## Screens
- **Join:** nickname, invite code, Join. Errors are shown inline.
- **Lobby:** player list (crown on the host), class picker, settings (editable only by the host), Start Match (host only), and the invite code is never shown.
- **Death:** "Killed by X (weapon)", 2 s timer, class picker.
- **Scoreboard (hold Tab):** nickname, kills, deaths, K/D, damage, ping. Sorted by kills.
- **Results:** see [06](06-lobby-and-match.md).
- **Esc menu:** Resume, Settings, Leave.

## Settings (saved in `localStorage`)
Mouse sensitivity, ADS sensitivity multiplier, invert Y, FOV (70–110, default 90), ADS hold/toggle, crouch hold/toggle, key bindings, graphics preset (Low/Medium/High), and show FPS/ping. (Volume settings come with audio after v1.)

## Audio: NOT in v1 (D33)

**v1 has no audio:** no sound effects, no music, no volume settings. Don't build `apps/client/src/audio/` or add sound assets in v1. The notes below are the plan for when audio is added after v1.

- **Positional (HRTF panner):** gunshots per weapon with distance attenuation, footsteps (louder while sprinting, quiet while crouched, silent while walking ADS), reloads, and melee.
- **Non-positional:** hit marker tick, headshot tick, shield break, low-health heartbeat, kill confirm, countdown beeps, and match win/lose sting.
- **Hearing footsteps matters in a 3-lane FPS.** Their audible range is about 20 m sprinting and about 12 m running.
- Sound sources must be CC0/CC-BY and logged in `CREDITS.md` (see [12](12-graphics-and-performance.md)).
