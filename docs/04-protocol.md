# 04 — Protocol

**Status: proposed.** This is the contract between client and server, implemented only in `packages/shared/src/protocol`. Frequent messages (inputs, snapshots) are **binary**. Rare messages (lobby, events) are **JSON**. Every message starts with a 1-byte type id. JSON messages are sent as a text frame with a `t` field.

> Changing anything in this file is a cross-track change. Bump `PROTOCOL_VERSION`, update this doc and the codec tests in the same commit, and add a row to `decisions.md`.

`PROTOCOL_VERSION = 15` (v2 added Kick/Kicked, D68. v3 sends own-entry pos/vel as f64, D81. v4 adds Scoreboard, D87. v5 adds the snapshot shot block, D99. v6 adds the Super Shotgun: weapon index 4, special-slot ammo in the own entry, the pickup bitmask, button bit 11. v7 adds player colors (`LobbyPlayer.color`, `SelectColor`, D148) and voice chat signaling (`VoiceSignal` both ways, `Welcome.iceServers`, D151, D153). v8 removes voice signaling and `Welcome.iceServers` and adds text chat (`Chat` both ways, D154). v9 adds the own-entry slide timers, D159. v10 makes the pickup bits a u16 with health packs in bits 8..15, D170. v11 adds throwables: buttons 12–13, own grenade/knife counts, the snapshot projectile block, kill weapons `grenade` / `knife`. v12 has no layout change: the Super Shotgun becomes a class (`cls` 3) and the Rocket Launcher takes the special slot: weapon index 5 = `rocket`, drop index 4 = `rocket`, projectile kind 2 = `rocket`, kill weapon `rocket`. v13 adds the Flamethrower (s15): weapon index 6 = `flamethrower`, drop index 5 = `flamethrower`, kill weapon `flamethrower`, a `fx` byte on every player entry (flaming, burning) and a `specialWeapon` byte in the own entry. v14 adds Team Deathmatch (s16): `MatchSettings.mode`, `LobbyPlayer.team`, client `SelectTeam`, team scores in `Scoreboard` and `MatchEnd`, `PlayerMatchStats.team`; no binary change. v15 adds the Revolver and the secondary choice (s17): weapon index 7 = `revolver`, kill weapon `revolver`, client `SelectSecondary`, `LobbyPlayer.secondary`, and a `secondary u8` in the own entry; and the jetpack: `fx` bit 2 **jetting** on every player entry and three own-entry bytes `jetFuel`, `jetTicks`, `jetDelayTicks`)

## Client → Server

| Type | Format | Fields | Notes |
|---|---|---|---|
| `Join` | JSON | `protocolVersion`, `nickname` (1–16 chars, `[A-Za-z0-9 _-]`), `inviteCode` | First message after connecting. Anything else first → disconnect |
| `Input` | binary | `seq u32`, `renderTick u32`, `buttons u16` (bitmask), `yaw f32`, `pitch f32`, `moveX i8`, `moveZ i8` | Sent at 60 Hz. Each packet holds the last 3 inputs |
| `SelectClass` | JSON | `cls: "sniper" \| "ar" \| "smg" \| "shotgun"` (v12 added `shotgun`) | Allowed in the lobby, on the death screen, and before first spawn |
| `SelectSecondary` | JSON | `secondary: "pistol" \| "revolver"` | v15 (s17). The secondary (index into `SECONDARY_IDS`) for the **next spawn**, independent of the class. Accepted in any phase, alive or dead: it only sets the selection; the gun in hand this life never changes. Anything else is a protocol error (shape check in the codec; the server checks again). Clients send their remembered choice after every join |
| `UpdateSettings` | JSON | `mode` (v14: `"ffa" \| "tdm"`, absent = `ffa`), `map`, `scoreLimit`, `timeLimitSec` | Host only, lobby only. `scoreLimit` is checked against the mode's range (doc 06) |
| `SelectTeam` | JSON | `team: "red" \| "blue"` | v14, Team Deathmatch only. Same phases as `SelectColor` (lobby, countdown, results, or dead / not yet spawned). Refused if the teams would then differ by more than 1 (`TDM.maxImbalance`) or the mode isn't `tdm`; a refusal re-sends `LobbyState` to the sender only |
| `SelectColor` | JSON | `color` (u8, index into `PLAYER_COLORS`) | v7. Granted only if no other player holds it; same phases as `SelectClass`. A refusal re-sends `LobbyState` to the sender only |
| `Chat` | JSON | `text` (string) | v8. Any phase. Cleaned (`sanitizeChatText`: control/bidi characters → space, whitespace collapsed, trimmed, ≤ 120 code points); empty after cleaning is dropped; 5 per 5 s per player (`CHAT`), excess dropped silently (socket stays open) |
| `StartMatch` | JSON | — | Host only |
| `Kick` | JSON | `playerId` (u8) | Host only, any phase, can't target yourself |
| `Ping` | binary | `clientTime f64` | Once per second, for the ping column on the scoreboard |

**`buttons` bits:** 0 fire, 1 ads (ignored with the Revolver, v15), 2 jump, 3 crouch, 4 sprint, 5 reload, 6 melee, 7 interact (E), 8 switch weapon, 9 select primary, 10 select pistol (the secondary slot: Pistol or, v15, Revolver), 11 select special (the special-slot pickup gun, v6: the Super Shotgun until v12, the Rocket Launcher since, or (v13) the Flamethrower), 12 throw grenade, 13 throw knife (v11, both act on the press). Higher bits are masked off by the server.

## Server → Client

| Type | Format | Fields | Notes |
|---|---|---|---|
| `Welcome` | JSON | `playerId`, `tickRate`, `snapshotRate`, `serverTick`, `lobby` (LobbyState) | Successful join |
| `JoinRejected` | JSON | `reason: "bad_code" \| "full" \| "bad_nickname" \| "version" \| "rate_limited"` | Server closes the socket after sending this |
| `LobbyState` | JSON | `phase: "lobby" \| "countdown" \| "playing" \| "results"`, `hostId`, `players[{id, nickname, cls, secondary, color, team?}]`, `settings` (`{mode, map, scoreLimit, timeLimitSec}`) | Sent on any change. v14: `team` (`"red" \| "blue"`) is present only while `settings.mode` is `tdm`. Clients take every player's team from here (snapshots carry no team). v15: `secondary` (`"pistol" \| "revolver"`) is each player's selected secondary for the next spawn; the server always sends it (a missing one reads as `pistol`) |
| `MatchStart` | JSON | `map`, `settings`, `startTick`, `endsAtTick` | Followed by a 3 s countdown |
| `Snapshot` | binary | `tick u32`, `lastProcessedSeq u32`, `players[]`, `drops[]`, `shots[]`, `projectiles[]` (v11), `pickupBits u16` (v10; u8 before) | 30 Hz. Layouts below |
| `Event` | JSON | `kind` + payload (below) | Reliable, in order |
| `MatchEnd` | JSON | `winnerIds[]`, `stats[]`, and in TDM (v14) `teams {red, blue}` and `winnerTeam: "red" \| "blue" \| null` (null = draw) | Then the results screen is shown for 20 s, then everyone returns to the lobby. In TDM `winnerIds` = the winning team's connected members (empty on a draw) |
| `Scoreboard` | JSON | `scores[{id, kills, deaths, damage, pingMs\|null, team?}]`, `teams? {red, blue}` | v4. At play start, every 1 s during `playing`, on every kill, and to mid-match joiners. Connected players only. Ping is measured by server WS control pings. v14: in TDM every row has `team` and `teams` holds the live team scores |
| `Kicked` | JSON | — | Sent to the kicked player, then the socket closes with 4006 |
| `Chat` | JSON | `from` (set by the server, never trusted from the client), `text` (cleaned) | v8. Sent to everyone in the room, sender included. The server keeps no history |
| `Pong` | binary | `clientTime f64`, `serverTick u32` | |

**Snapshot player entry:** `id u8`, `flags u8` (alive, crouching, sprinting, ads, reloading, onLadder, spawnProtected), `pos f32×3`, `vel f32×3`, `yaw f32`, `pitch f32`, `weapon u8`, `cls u8`, and (v13) `fx u8`: bit 0 **flaming** (burning Flamethrower fuel this tick; receivers draw the flame stream and play the roar, so a flamethrower sends no shot entries), bit 1 **burning** (on fire from the afterburn), and (v15) bit 2 **jetting** (jetpack thrust on this tick; receivers draw the exhaust plume and play the thrust loop while it is set: started on its rising edge, stopped on its falling edge). 37 bytes. **Only your own entry** sends `pos` and `vel` as **f64** instead of f32 (v3), and adds `health u8`, `shield u8`, `mag u8`, `reserve u16`, `pistolMag u8`, `pistolReserve u16`, and (v6) `specialMag u8`, `specialReserve u8`: the special gun's rounds (v12: rockets; Super Shotgun shells before), with `specialMag = 255` meaning the special slot is empty, then (v13) `specialWeapon u8` (index into `SPECIAL_WEAPON_IDS`: `rocket, flamethrower`; 0 when the slot is empty) saying which special gun it is (Flamethrower: `specialMag` is the fuel, 0–100, `specialReserve` 0), and (v9) `slideTicks u8`, `slideCooldownTicks u8` for reconciling slides, and (v11) `grenades u8`, `knives u8` (throwables carried), and (v15) `secondary u8` (index into `SECONDARY_IDS`: `pistol, revolver`): the gun in the secondary slot this life, whose ammo is `pistolMag` / `pistolReserve`, then (v15) `jetFuel u8` (jetpack fuel in ticks of thrust, full = 72 since s18), `jetTicks u8` (s18: ticks the current thrust has been held, capped at 255, 0 = not thrusting; s17: ticks left of a burst), `jetDelayTicks u8` (steps before the fuel starts refilling), all server-authoritative, for reconciliation (doc 07 Jetpack). The own extras are 43 bytes. `weapon u8` indexes `WEAPON_IDS` (`sniper, ar, smg, pistol, shotgun, rocket, flamethrower, revolver`; v12 added `rocket`, v13 `flamethrower`, v15 `revolver`; new ids are appended, so older indices never move). `cls u8` indexes `CLASS_IDS` (`sniper, ar, smg, shotgun`; v12 added `shotgun`).

**Snapshot shot block (v5):** after the drops, a `u8 count`, then per shot `u8 shooter, u8 weapon, i16 yaw, i16 pitch, u16 hitDistDm` (0 = no player hit). Each receiver doesn't get its own shots. A Super Shotgun blast is **one** entry: yaw/pitch are the centre of the cone and `hitDistDm` is the nearest player any pellet hit. Receivers redraw the pellet pattern themselves (cosmetic; the shooter's `shotIndex` isn't sent, so it is not the exact pattern the server resolved). A rocket launch (v12) is an entry too (`hitDistDm` always 0): receivers play the launch sound and draw no tracer; the rocket itself is in the projectile block.

**Snapshot projectile block (v11):** after the shots, a `u8 count`, then per live projectile (sticky grenade, throwing knife, or (v12) rocket, see [08](08-weapons.md)) `u16 id, u8 kind, u8 owner, u8 flags, u8 stuckTo, f32×3 pos, i16 yaw, i16 pitch` (22 bytes). `kind` indexes `PROJECTILE_KINDS` (`grenade, knife, rocket`; v12 added `rocket`). Flags: bit 0 **stuck** (lying in map geometry or on a player), bit 1 **ended** (its last snapshot: a grenade or rocket that just exploded at `pos`, or a knife that just hit a player; sent once, then the entry is gone). `stuckTo` is the player a grenade is stuck to (255 = none); `pos` is always world space, so a grenade on a player moves with them in the snapshots. Yaw/pitch are the direction of travel (the last one, once stuck), quantized like shots. A projectile that disappears without the ended flag (knife picked up or timed out, match reset, owner left) just vanishes. Decoded as absent when empty.

**Snapshot drop entry:** `id u16`, `cls u8`, `pos f32×3`. `cls` indexes `DROP_WEAPON_IDS` (`sniper, ar, smg, shotgun, rocket, flamethrower`; v6 added `shotgun`, v12 `rocket`, v13 `flamethrower`; `shotgun` is a class drop since v12).

**Snapshot pickup bitmask (v6, u16 since v10):** the last two bytes of every snapshot. Bit `i` set = the map's `weaponPickups[i]` is on its pad (at most 8 per map); bit `8 + i` = `healthPacks[i]` is on its pad (v10, D170). It is sent in full every snapshot, so a player who joins mid-match sees the right state from their first snapshot. The decoded `Snapshot.pickups` is omitted when the byte is 0.

**Event kinds:**
- `kill {killerId, victimId, weapon, headshot}`: `weapon` is a gun id (v15: `revolver`; v12: `rocket` for a rocket's hit or splash; v13: `flamethrower` for the flame or its afterburn), `melee`, or (v11) `grenade` / `knife`. A grenade or a rocket can kill its own thrower / shooter (`killerId = victimId`)
- `hitConfirm {targetId, damage, headshot, killed}` (sent to the shooter only). Flamethrower damage (flame ticks and afterburn) is summed per victim and sent at most once per 0.1 s (`FLAME.eventBatchSec`), or at once on a kill; the victim's `damaged` is batched the same way
- `damaged {fromDir yaw}` (sent to the victim only)
- `spawn {playerId, pos, yaw}`
- `playerJoined`, `playerLeft`, `hostChanged`

## Bandwidth estimate
A snapshot is about 13 + 6×38 + 21 ≈ 265 bytes (v13: +7 for the fx and special-weapon bytes; v15: +1 for the own secondary, +3 for the own jetpack bytes), plus 22 per live projectile (rarely more than a few). At 30 Hz that's about 8 KB/s per client, or about 48 KB/s outbound for 6 players. Inputs are about 50 B × 60 Hz ≈ 3 KB/s per client.

## Stats object (`MatchEnd.stats[]`)
`{id, nickname, kills, deaths, kd, damageDealt, headshots, shotsFired, shotsHit, accuracy, left: boolean, team?}` (`team`: v14, TDM only, the team the player finished on)

