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
| Mode | Free-for-all | Free-for-all, Team Deathmatch (s16) |
| Map | Desert Outpost | the 3 maps |
| Score limit (kills) | FFA: 20 (a player's kills) · TDM: 40 (a team's kills) | FFA 5–50, step 5 · TDM 10–100, step 10 (`SETTINGS.teamScoreLimit`) |
| Time limit | 10 min | 3–20 min, step 1 |

Switching the mode in the lobby resets the score limit to that mode's default (client side; the server checks the limit against the chosen mode's range).

- **Start Match** is enabled when at least `MIN_PLAYERS_TO_START` (2) players are in the lobby.
- Everyone picks a class in the lobby (default: AR): Sniper, Assault Rifle, SMG or Super Shotgun (a class since s13; it was a map pickup). On the death screen keys `1`–`4` pick them in that order. Everyone also picks a **secondary** (s17): Pistol (default) or Revolver, in the lobby, on the death screen (keys `5` / `6`) or in the Esc menu at any time; it applies at the next spawn and the client remembers it (see [08](08-weapons.md)).
- **Everyone picks a color** from the palette (8 colors in `config/colors.ts`, D148). Colors are unique: the server gives a joiner the first free one, a color someone holds can't be picked, and leaving frees it. The last choice is remembered in the browser and requested on join if free. Taken swatches show the owner's name.

## Team Deathmatch (s16)
Host-selectable mode. Two teams, **Red** and **Blue**; rules and numbers in shared `TDM` (`config/match.ts`), the mode in `apps/server/src/match/TdmMode.ts`.

- **Teams.** Every joiner is put on the smaller team (a tie goes to Red), in any mode, so switching the lobby to TDM already has teams; picking TDM also rebalances at once. A player can switch team (`selectTeam`) in the lobby, the countdown and the results, and mid-match only while dead (Esc menu), and only if the teams then differ by at most 1 (`TDM.maxImbalance`). At match start, teams more than 1 apart are rebalanced by moving the most recent joiners. Mid-match joiners go to the smaller team. When someone leaves mid-match nobody is moved.
- **Scoring.** A team scores +1 for each kill by one of its members (melee too). A suicide or self-kill (own grenade or rocket) takes 1 off your team (`TDM.suicidePenalty`) and counts as your death, with no kill (as in FFA). Team points are banked at kill time, so switching team while dead doesn't move them. Personal kills and deaths count as in FFA.
- **Friendly fire is off** (`TDM.friendlyFire: false`) for bullets, pellets, melee, the flamethrower and its afterburn, knives, and grenade and rocket splash. Bullets, flame and melee pass over teammates (a teammate never blocks your shot), and thrown knives, grenades and rockets fly through them. Your own grenade or rocket still hurts you.
- **Spawns.** Only the other team counts as enemies. The doc 10 rules still apply (not in enemy sight, not within 10 m of an enemy when avoidable); inside the best tier, spawns rank by `min(nearest enemy, 30 m) − 0.5 × nearest living teammate` (`SPAWNS.teamEnemySafeM`, `SPAWNS.teammateWeight`), so once safely away from the enemy you come in near your team.
- **End.** The first team to the score limit wins at once. When time runs out (or fewer than 2 players remain) the higher team score wins; equal scores are a **draw**. `MatchEnd` carries the team scores and the winning team; `winnerIds` are the winning team's connected members.

## Playing
- 3 s countdown with movement frozen, then everyone spawns at once.
- **Death:** shows the death screen with "Killed by *name* (*weapon*)", a 2 s respawn timer, and the class picker. A class change applies to the next spawn. You respawn automatically when the timer ends. The color can be changed from the Esc menu while dead (the death screen keeps pointer lock).
- **Scoring:** +1 per kill. Melee kills count. Your own sticky grenade or rocket can kill you: that is a death with no kill and no credit (FFA never scores a suicide).
- **Join in progress:** a player who joins during a match skips the lobby, picks a class, and spawns within 2 s with 0 kills. This counts toward `MAX_PLAYERS`.
- **Disconnect:** the player is removed from the live scoreboard. Their stats are kept and appear in the results with "(left)".
- **Spawn protection:** 1 s, or until the player fires, whichever comes first (proposed).

## End conditions
FFA (TDM: see above):
1. A player reaches the score limit → that player wins immediately.
2. The time limit expires → most kills wins. Ties are broken by fewer deaths. If still tied, it's a shared win.
3. Fewer than 2 players remain → the match ends early and the results are shown.

## Results screen (20 s, then back to the lobby)
Sorted by kills. In TDM the title names the winning team (or "Draw") with the final score, and the rows are grouped by team (team total in each group's header):

| Column | Notes |
|---|---|
| Rank, Nickname | Winner highlighted |
| Kills / Deaths / K/D | K/D = kills ÷ max(deaths, 1), shown to 2 decimals |
| Damage dealt | Total HP removed from others (shield + health) |
| Headshots | |
| Accuracy | Shots hit ÷ shots fired. Melee excluded |

Nothing is persisted. All stats are cleared when the next match starts.
