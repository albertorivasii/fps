# 06 — Lobby and match flow

**Status: decided (D8, D9, D11, D12, D14, D15). Details are proposed.** Players join with a nickname and the invite code and land in a lobby. The host picks the settings and clicks **Start Match**. Matches end at the score limit or the time limit, then show a results screen and return everyone to the lobby.

## Phases

```
          join ok                 host: Start Match            score/time limit
[Join] ─────────▶ [Lobby] ───────────────────────▶ [Countdown 3s] ─▶ [Playing] ─────────────────▶ [Results 20s] ─┐
                    ▲                                                                                           │
                    └───────────────────────────────────────────────────────────────────────────────────────────┘
```

## Join screen
- The page shows only the game: a title, a **Nickname** field, an **Invite code** field, and a **Join** button.
- The nickname is remembered in `localStorage`. The invite code isn't stored.
- Errors are shown inline: wrong code, server full (6/6), name invalid, version mismatch ("refresh the page").

## Lobby
- Shows the player list (host marked with a crown), the chosen class per player, and the current settings.
- **Host = the first player to join.** If the host leaves, the player who has been connected longest becomes host.
- Host-only controls:

| Setting | Default | Range |
|---|---|---|
| Map | Desert Outpost | the 3 maps |
| Score limit (kills) | 20 | 5–50, step 5 |
| Time limit | 10 min | 3–20 min, step 1 |

- **Start Match** is enabled when at least `MIN_PLAYERS_TO_START` (2) players are in the lobby.
- Everyone picks a class in the lobby (default: AR): Sniper, Assault Rifle, SMG or Super Shotgun (a class since s13; it was a map pickup). On the death screen keys `1`–`4` pick them in that order.
- **Everyone picks a color** from the palette (8 colors in `config/colors.ts`, D148). Colors are unique: the server gives a joiner the first free one, a color someone holds can't be picked, and leaving frees it. The last choice is remembered in the browser and requested on join if free. Taken swatches show the owner's name.

## Playing
- 3 s countdown with movement frozen, then everyone spawns at once.
- **Death:** shows the death screen with "Killed by *name* (*weapon*)", a 2 s respawn timer, and the class picker. A class change applies to the next spawn. You respawn automatically when the timer ends. The color can be changed from the Esc menu while dead (the death screen keeps pointer lock).
- **Scoring:** +1 per kill. Melee kills count. Your own sticky grenade or rocket can kill you: that is a death with no kill and no credit (FFA never scores a suicide).
- **Join in progress:** a player who joins during a match skips the lobby, picks a class, and spawns within 2 s with 0 kills. This counts toward `MAX_PLAYERS`.
- **Disconnect:** the player is removed from the live scoreboard. Their stats are kept and appear in the results with "(left)".
- **Spawn protection:** 1 s, or until the player fires, whichever comes first (proposed).

## End conditions
1. A player reaches the score limit → that player wins immediately.
2. The time limit expires → most kills wins. Ties are broken by fewer deaths. If still tied, it's a shared win.
3. Fewer than 2 players remain → the match ends early and the results are shown.

## Results screen (20 s, then back to the lobby)
Sorted by kills:

| Column | Notes |
|---|---|
| Rank, Nickname | Winner highlighted |
| Kills / Deaths / K/D | K/D = kills ÷ max(deaths, 1), shown to 2 decimals |
| Damage dealt | Total HP removed from others (shield + health) |
| Headshots | |
| Accuracy | Shots hit ÷ shots fired. Melee excluded |

Nothing is persisted. All stats are cleared when the next match starts.
