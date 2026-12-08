# 14 — v2: PvE wave mode

**Status: planned for v2 (D31). Do NOT build in v1.** This mode has the players cooperate against waves of AI enemies that get harder each wave. The v1 work below keeps v2 possible without building it.

## Concept (draft)
- 1–6 players cooperate on the same 3 maps.
- Enemies come in waves. Each wave adds more enemies, more health, better accuracy, and new enemy types (e.g. rusher → rifleman → sniper → armored heavy).
- Between waves there's a short break: players revive, refill ammo, and maybe pick a weapon.
- It ends when every player is down at once. Score = waves survived + kills.

## Questions to answer before v2
- Do players revive each other or respawn at the end of the wave?
- Enemy navigation: navmesh generated from map brushes, or waypoint graphs per map?
- Is there an upgrade or currency system between waves?
- What's the server CPU budget for AI? (6 players + ~20 enemies is still small.)

## What v1 should do now so v2 is cheap
- Keep **"entity" separate from "player connection"** on the server, so an AI-controlled entity can use the same movement, weapons, and damage code.
- Keep the **game mode behind an interface** (`GameMode` with hooks such as `onKill`, `onTick`, `checkEnd`, `selectSpawn`), so FFA is one implementation and PvE is another. Team Deathmatch (s16, `TdmMode`, extends `FfaMode`) is the second: the context gained an optional `teamOf(id)` (present only in team modes), `MatchEndResult` optional `teams` / `winnerTeam`, and modes may implement `teamScores()` for the live Scoreboard. `MatchController` creates a fresh mode from `settings.mode` at each match start (tests can pin one).
- The map format should allow optional `navHints` later. Don't add them now.
