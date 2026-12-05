# Design docs

Design docs for a browser FPS: a fast-paced, free-for-all multiplayer shooter for 3–6 players, played at `game.domain.com` and hosted from a single Docker container.

**After a restart, read [`status.md`](status.md) first.** **Agents: read this file, then [`decisions.md`](decisions.md), then [`workstreams.md`](workstreams.md). After that, read only the docs your track needs.**

## Index

| # | Doc | What it decides |
|---|---|---|
| — | [status.md](status.md) | Live status: what's merged, who's on what, next steps |
| — | [playtest.md](playtest.md) | Manual end-to-end checklist + run log |
| — | [decisions.md](decisions.md) | One-line log of every locked decision. Check here first. |
| — | [workstreams.md](workstreams.md) | How the work splits across parallel agents: tracks, owned paths, dependencies, task lists |
| 00 | [00-overview.md](00-overview.md) | Pitch, pillars, v1 vs v2 scope |
| 01 | [01-tech-stack.md](01-tech-stack.md) | TypeScript, Three.js, Node, Rapier. Why not Godot |
| 02 | [02-architecture.md](02-architecture.md) | Repo layout, package boundaries, what runs where |
| 03 | [03-netcode.md](03-netcode.md) | Tick rates, prediction, reconciliation, interpolation, lag compensation |
| 04 | [04-protocol.md](04-protocol.md) | Every client↔server message (the shared contract) |
| 05 | [05-deployment.md](05-deployment.md) | Docker, `.env`, invite code, reverse proxy, server budget |
| 06 | [06-lobby-and-match.md](06-lobby-and-match.md) | Join flow, host, Start Match, settings, join-in-progress, results |
| 07 | [07-player.md](07-player.md) | Shields/health, regen, movement, crouch, mantle, ladders, controls |
| 08 | [08-weapons.md](08-weapons.md) | The 4 guns + melee, stat table, ADS, recoil/spread, damage model |
| 09 | [09-ammo-and-pickups.md](09-ammo-and-pickups.md) | Mags, reloads, weapon drops, ammo pickups |
| 10 | [10-maps.md](10-maps.md) | 3-lane rules, sizing, map data format, spawns |
| 10a | [maps/desert-outpost.md](maps/desert-outpost.md) | Map 1: Desert |
| 10b | [maps/downtown-crossroads.md](maps/downtown-crossroads.md) | Map 2: Downtown / city |
| 10c | [maps/drydock.md](maps/drydock.md) | Map 3: Container port at dusk |
| 11 | [11-hud-ui-audio.md](11-hud-ui-audio.md) | HUD, menus, settings, sound effects, push-to-talk voice chat |
| 12 | [12-graphics-and-performance.md](12-graphics-and-performance.md) | Realistic-but-light rendering, budgets, assets and licenses |
| 13 | [13-roadmap.md](13-roadmap.md) | Milestones, MVP definition |
| 14 | [14-v2-pve.md](14-v2-pve.md) | PvE wave mode: planned for v2, not built in v1 |
| 15 | [15-open-questions.md](15-open-questions.md) | Undecided items, each with a recommended default |

## Conventions

- **Decided** means the user chose it or accepted it. **Proposed** means it's a recommended default that isn't confirmed yet. Each doc marks which is which.
- Numbers (damage, speeds, timings) are starting tuning values. The source of truth at runtime is `packages/shared/src/config/`. If you change a value in code, update its doc in the same commit.
- Units: meters, seconds, and degrees. Damage is in HP points.
- When you make a new decision, add a row to `decisions.md`. If something is undecided, add it to `15-open-questions.md` instead of guessing silently.
