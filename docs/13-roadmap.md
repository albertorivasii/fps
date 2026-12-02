# 13 — Roadmap

**Status: the MVP is decided (D32). The milestone order is proposed.** The MVP is Desert Outpost, free-for-all, all three primaries plus the pistol and melee, nickname + invite-code join, and a Docker deploy. Everything after M6 extends it. M0 is done by one agent. From M1 on, tracks run in parallel (see [workstreams.md](workstreams.md)).

| Milestone | Goal | "Done" means |
|---|---|---|
| **M0 Scaffold + contracts** (serial) | Repo, tooling, and the shared contracts every track builds on | `pnpm dev` runs client and server. Protocol types, config files, map schema, and the sim function signatures exist with stubs and tests. Docker image builds |
| **M1 Local movement** | Feel the movement in a greybox map, offline | Pointer lock, walk/sprint/crouch/jump/mantle/ladder in a test map loaded from JSON. Movement unit tests pass |
| **M2 Networked movement** | 6 clients moving together | Invite-code join, prediction + reconciliation + interpolation, smooth at 100 ms simulated latency |
| **M3 Combat core** | Shoot and kill each other | AR hitscan with lag comp, shield/health, death, 2 s respawn, spawn selection, kill feed, hit markers |
| **M4 Match loop** | Full match lifecycle | Lobby, host, settings, Start Match, countdown, score/time limit, results screen, join in progress |
| **M5 Arsenal** | All weapons | Sniper, SMG, pistol, melee, ADS, reloads, swap, drops/pickups, recoil/spread |
| **M6 Desert Outpost + polish** → **MVP** | A playable, good-looking first map | Full Desert Outpost layout, PBR textures, character + weapon models, settings, HUD complete (no audio in v1). Deployed at game.domain.com |
| **M7 Maps 2 and 3** | Downtown Crossroads and Drydock | Both maps pass the validator and play-tests. Map selection in the lobby |
| **M8 Tuning and performance** | Ship v1 | Weapon balance pass, budgets in [12](12-graphics-and-performance.md) met, bug bash |
| **v2** | PvE | See [14](14-v2-pve.md) |

## Testing approach
- **Unit (Vitest):** movement sim, damage math, weapon state machines, protocol encode/decode round-trips, match rules, map validator.
- **Headless bots for testing only:** a Node script that connects N fake clients sending random inputs. It's used for load tests and netcode soak tests. These aren't gameplay bots.
- **Latency simulation:** a dev flag that adds X ms of delay and Y% jitter on both sides of the socket.
- **Manual play-test checklist** per milestone, kept in `docs/playtest.md` once M2 lands.
