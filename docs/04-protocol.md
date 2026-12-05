# 04 — Protocol

**Status: proposed.** This is the contract between client and server, implemented only in `packages/shared/src/protocol`. Frequent messages (inputs, snapshots) are **binary**. Rare messages (lobby, events) are **JSON**. Every message starts with a 1-byte type id. JSON messages are sent as a text frame with a `t` field.

> Changing anything in this file is a cross-track change. Bump `PROTOCOL_VERSION`, update this doc and the codec tests in the same commit, and add a row to `decisions.md`.

`PROTOCOL_VERSION = 7` (v2 added Kick/Kicked, D68. v3 sends own-entry pos/vel as f64, D81. v4 adds Scoreboard, D87. v5 adds the snapshot shot block, D99. v6 adds the Super Shotgun: weapon index 4, special-slot ammo in the own entry, the pickup bitmask, button bit 11. v7 adds player colors (`LobbyPlayer.color`, `SelectColor`, D148) and voice chat signaling (`VoiceSignal` both ways, `Welcome.iceServers`, D151, D153))

## Client → Server

| Type | Format | Fields | Notes |
|---|---|---|---|
| `Join` | JSON | `protocolVersion`, `nickname` (1–16 chars, `[A-Za-z0-9 _-]`), `inviteCode` | First message after connecting. Anything else first → disconnect |
| `Input` | binary | `seq u32`, `renderTick u32`, `buttons u16` (bitmask), `yaw f32`, `pitch f32`, `moveX i8`, `moveZ i8` | Sent at 60 Hz. Each packet holds the last 3 inputs |
| `SelectClass` | JSON | `cls: "sniper" \| "ar" \| "smg"` | Allowed in the lobby, on the death screen, and before first spawn |
| `UpdateSettings` | JSON | `map`, `scoreLimit`, `timeLimitSec` | Host only, lobby only |
| `SelectColor` | JSON | `color` (u8, index into `PLAYER_COLORS`) | v7. Granted only if no other player holds it; same phases as `SelectClass`. A refusal re-sends `LobbyState` to the sender only |
| `VoiceSignal` | JSON | `to` (u8), `data` (below) | v7. Relayed to that player only; ≤ 16 KB; 120 burst / 40 per s per sender, excess dropped (socket stays open) |
| `StartMatch` | JSON | — | Host only |
| `Kick` | JSON | `playerId` (u8) | Host only, any phase, can't target yourself |
| `Ping` | binary | `clientTime f64` | Once per second, for the ping column on the scoreboard |

**`buttons` bits:** 0 fire, 1 ads, 2 jump, 3 crouch, 4 sprint, 5 reload, 6 melee, 7 interact (E), 8 switch weapon, 9 select primary, 10 select pistol, 11 select special (the Super Shotgun pickup, v6). Higher bits are masked off by the server.

## Server → Client

| Type | Format | Fields | Notes |
|---|---|---|---|
| `Welcome` | JSON | `playerId`, `tickRate`, `snapshotRate`, `serverTick`, `lobby` (LobbyState), `iceServers` (v7, `{urls, username?, credential?}[]`) | Successful join |
| `JoinRejected` | JSON | `reason: "bad_code" \| "full" \| "bad_nickname" \| "version" \| "rate_limited"` | Server closes the socket after sending this |
| `LobbyState` | JSON | `phase: "lobby" \| "countdown" \| "playing" \| "results"`, `hostId`, `players[{id, nickname, cls, color}]`, `settings` | Sent on any change |
| `MatchStart` | JSON | `map`, `settings`, `startTick`, `endsAtTick` | Followed by a 3 s countdown |
| `Snapshot` | binary | `tick u32`, `lastProcessedSeq u32`, `players[]`, `drops[]`, `shots[]`, `pickupBits u8` | 30 Hz. Layouts below |
| `Event` | JSON | `kind` + payload (below) | Reliable, in order |
| `MatchEnd` | JSON | `winnerIds[]`, `stats[]` | Then the results screen is shown for 20 s, then everyone returns to the lobby |
| `Scoreboard` | JSON | `scores[{id, kills, deaths, damage, pingMs\|null}]` | v4. At play start, every 1 s during `playing`, on every kill, and to mid-match joiners. Connected players only. Ping is measured by server WS control pings |
| `Kicked` | JSON | — | Sent to the kicked player, then the socket closes with 4006 |
| `VoiceSignal` | JSON | `from` (set by the server, never trusted from the client), `data` | v7 |
| `Pong` | binary | `clientTime f64`, `serverTick u32` | |

**Snapshot player entry:** `id u8`, `flags u8` (alive, crouching, sprinting, ads, reloading, onLadder, spawnProtected), `pos f32×3`, `vel f32×3`, `yaw f32`, `pitch f32`, `weapon u8`, `cls u8`. About 38 bytes. **Only your own entry** sends `pos` and `vel` as **f64** instead of f32 (v3), and adds `health u8`, `shield u8`, `mag u8`, `reserve u16`, `pistolMag u8`, `pistolReserve u16`, and (v6) `specialMag u8`, `specialReserve u8`: the Super Shotgun's shells, with `specialMag = 255` meaning the special slot is empty. `weapon u8` indexes `WEAPON_IDS` (`sniper, ar, smg, pistol, shotgun`).

**Snapshot shot block (v5):** after the drops, a `u8 count`, then per shot `u8 shooter, u8 weapon, i16 yaw, i16 pitch, u16 hitDistDm` (0 = no player hit). Each receiver doesn't get its own shots. A Super Shotgun blast is **one** entry: yaw/pitch are the centre of the cone and `hitDistDm` is the nearest player any pellet hit. Receivers redraw the pellet pattern themselves (cosmetic; the shooter's `shotIndex` isn't sent, so it is not the exact pattern the server resolved).

**Snapshot drop entry:** `id u16`, `cls u8`, `pos f32×3`. `cls` indexes `DROP_WEAPON_IDS` (`sniper, ar, smg, shotgun`; v6 added the last).

**Snapshot pickup bitmask (v6):** the last byte of every snapshot. Bit `i` set = the map's `weaponPickups[i]` is on its pad (at most 8 per map). It is sent in full every snapshot, so a player who joins mid-match sees the right state from their first snapshot. The decoded `Snapshot.pickups` is omitted when the byte is 0.

**Event kinds:**
- `kill {killerId, victimId, weapon, headshot}`
- `hitConfirm {targetId, damage, headshot, killed}` (sent to the shooter only)
- `damaged {fromDir yaw}` (sent to the victim only)
- `spawn {playerId, pos, yaw}`
- `playerJoined`, `playerLeft`, `hostChanged`

## Bandwidth estimate
A snapshot is about 13 + 6×38 + 20 ≈ 260 bytes. At 30 Hz that's about 8 KB/s per client, or about 47 KB/s outbound for 6 players. Inputs are about 50 B × 60 Hz ≈ 3 KB/s per client.

## Stats object (`MatchEnd.stats[]`)
`{id, nickname, kills, deaths, kd, damageDealt, headshots, shotsFired, shotsHit, accuracy, left: boolean}`

## Voice signaling (v7)
`VoiceSignal.data` is one of `{kind:'hello'}`, `{kind:'bye'}`, `{kind:'offer'|'answer', sid u32, sdp ≤ 15360 chars}`, `{kind:'ice', sid u32, candidate ≤ 1024, sdpMid ≤ 64 | null, sdpMLineIndex 0..255 | null}`. The lower player id always makes the offer; a higher id that turns voice on sends `hello` so the lower one re-offers, and turning voice off sends `bye`. Each attempt has a `sid`; signals with an old `sid` are dropped. The server checks the sender joined and the target exists and isn't the sender, and drops anything else. Media is peer to peer and never touches the server.
