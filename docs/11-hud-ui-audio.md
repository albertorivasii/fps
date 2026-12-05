# 11 — HUD, UI and audio

**Status: decided (D30, D33, D149–D152). Layout is proposed.** The HUD shows health, shield, ammo, a kill feed, a match timer with the leading score, and a Tab scoreboard. There's no killcam or text chat. Sound effects (footsteps, gunshots, reloads, melee) and push-to-talk voice chat were added by user request (D149–D152, superseding D33). All UI is DOM + CSS over the canvas in `apps/client/src/ui`.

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
Mouse sensitivity, ADS sensitivity multiplier, invert Y, FOV (70–110, default 90), ADS hold/toggle, crouch hold/toggle, key bindings, graphics preset (Low/Medium/High), show FPS/ping, master and effects volume (0–100, default 70), and Voice: on/off (default on), mode push-to-talk (default, **T**) or open mic, voice volume, microphone.

## Sound effects (D149–D150)
All sounds are synthesized in code at startup in `apps/client/src/audio/` (no asset files). One AudioContext, created on the first user gesture; master → effects gain → soft limiter; 10 positional HRTF voices + 6 for your own sounds, at most 16 at once, the quietest replaced first.

- **Remote gunshots** (positional, per weapon) come from the snapshot `shots` when the interpolated view reaches the tick. **Remote reloads** from the `reloading` flag turning on (audible to 10 m).
- **Remote footsteps** from interpolated speed and stance: sprinting audible to 20 m, running 12 m, crouched 5 m and quiet, walking while aimed silent. One step per 2.3 / 1.9 / 1.1 m. Landing thump from a fall at ≥ 4 m/s. The wire has no grounded flag, so remote players count as grounded when |vy| < 0.5.
- **Your own** gunshots, reloads (clicks timed over `reloadSec`), melee whoosh and footsteps (×0.45) come from prediction and are not positional.
- Not built yet: remote melee (needs a protocol bit), weapon swap, and the non-positional cues (hit tick, shield break, heartbeat, countdown, match sting).

## Voice chat (D151–D152)
WebRTC peer-to-peer audio mesh (≤ 5 peers each); the server only relays signaling ([04](04-protocol.md)). Default STUN, optional TURN via `ICE_SERVERS` ([05](05-deployment.md)).

- **Push-to-talk on T** by default (V is melee); open mic is a setting. Voice is on by default. The key works in the lobby and in a match and is ignored while typing.
- The mic is requested on the first push-to-talk press (or when open mic is turned on), never at page load, with echo cancellation, noise suppression and auto gain. The track is enabled only while transmitting. A blocked mic still lets you listen.
- HUD voice box (left edge): your mic state ("Talking", "Open mic", "Mic blocked: listening only") and, in a match, who is talking. A speaker icon marks talking players in the lobby list and scoreboard (AnalyserNode level > 0.02, held 300 ms).
- Per-player mute for the session, from the lobby list or the Esc menu's Voice list.
