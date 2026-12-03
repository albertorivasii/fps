# Status board

**Read this first after any session restart.** The manager (`game-manager`) keeps this page current. Last updated 2026-12-02.

## Where we are
**The game is playable end to end in the browser** (as of 2026-12-02, main after the N merge): join, lobby, match, combat, scoreboard, results. 374 tests green. Remaining for the MVP: browser playtest run 2 (client visuals + lag), the art pass (I, in progress), balance (Q12, recoil), a Docker build on the homelab, and deploy.

## Merged on `main`

| Track | What | Notes |
|---|---|---|
| S | Scaffold + contracts (M0) | D34–D42 |
| H | Docker, compose, proxy configs | Docker not yet test-built (no Docker on the dev machine) |
| G | Map validator + Desert Outpost | Platform share 19.5%. `pnpm map:render` previews a map |
| A | Server core: join, invite code, 60 Hz loop, 30 Hz snapshots | D43–D51 |
| C | Shared sim: Rapier movement, weapons, damage, hitboxes | D52–D61, D67 |
| B | Client render, input, `/?offline` sandbox, `/?debug=map` | D62–D66 |
| D | Combat: lag-comp hitscan, melee, kills, drops/pickups, spawn selection, stats, wired into the server | D75–D80 |
| F | UI/HUD: join, lobby, HUD, scoreboard, death, results, settings, scope (built, **not yet wired** into main.ts) | D83–D86 |
| E2 | Protocol v4 scoreboard message, server-measured ping, UI uses it | D87 |
| N | Client netcode: prediction/reconcile, interpolation, clock sync, lag sim, `?maxfps`. **Game wired end to end** (main.ts → UI) | D89–D92 |
| N2 | Bundle: shared `sideEffects:false`, entry chunk 6.5 kB gzip | D93 |
| I | Art pass: CC0 PBR textures (KTX2), desert HDRI, soldier avatars, GLB guns (23 MB assets) | D96–D98 |
| v5 | Remote shot tracers (protocol v5) | D99 |
| TTK + tuning | Measured TTK test; sniper quickscope nerf, click buffer, SMG spread, AR/SMG recoil recovery | D100–D101 |
| Polish | F-2 death panel fix; server reads the repo-root `.env`; CLIENT_DIST resolves from the repo root | D103–D104 |
| N-1 | Adaptive interpolation delay (100–200 ms) | D105 |
| C fix | Spawn above the KCC skin, grounded no-push | D82 |
| E | Match flow: phases, host, settings, spawning, scoring, results, protocol v2 Kick, DEV_AUTOSTART | D68–D74 |

## In progress (session 3, M7 + polish, user go-ahead 2026-12-02)

| Task | Worker | Branch | State |
|---|---|---|---|
| Map 2: Downtown Crossroads (`downtown-crossroads.json` + registry) | `worker-node-1` | `track/g-downtown` | Building |
| Map 3: Drydock (`drydock.json` + registry) | `worker-node-3` | `track/g-drydock` | Building |
| Polish (I2): materials for maps 2–3, FP arms, crouch pose, gun wrist/pitch, sky/sun match, preset texture reload | `worker-node-2` | `track/i2-polish` | Building |

**Browser slot queue:** whoever asks first. One at a time, 640x360, preset=low, kill Chrome after. **Seams:** `maps/index.ts` is touched by both map branches, so the second to merge rebases. Map docs name the material ids that `worker-node-2` must supply. Map workers can use placeholder materials until those land.

**Agreed material ids (2026-12-02, all three workers confirmed):**
- **Downtown:** asphalt, asphalt_wet, sidewalk, brick, storefront_glass, metal, plaster, taxi_yellow, barrier_orange. Reused: concrete, rusted_metal, wood, wood_crate. HDRI `overcast_city`.
- **Drydock:** concrete_wet, container_red/blue/green/yellow, ship_hull, steel_grating. Reused: concrete, rusted_metal, wood, wood_crate. HDRI `harbor_sunset`.

**Worktrees:** `work-game-n` (g-downtown), `work-game-e` (g-drydock), `../work-game-i2` (i2-polish). All three are working; each re-confirmed its task after compaction.

## Next up
1. Merge E → D → N → F as each reports, with typecheck, test, lint and build green before every push.
2. **Integration playtest:** 2–6 browser tabs on Desert Outpost, a full match from lobby to results.
3. Tuning: recoil first (D57), then the sniper one-shot (Q12).
4. (I) Art pass on Desert Outpost, a real Docker build on the homelab, then deploy at game.domain.com → **MVP**.

## Session history
- **Session 1 (2026-12-01):** design docs; phase 1 run by subagents (S, H, G); phase 2 run by peer sessions `work-game-6b` (C), `work-game-0e` (A, E) and `work-game-66` (B, N).
- **Session 3 (2026-12-02):** all three workers hit their usage limits and came back with their context intact (same roster). The roll call was done before assigning, per the restart rule.
- **Session 2 (2026-12-02):** the peer sessions came back renamed `worker-node-1/2/3` (ex-66, ex-6b, ex-0e) with their context intact. The first assignments were wrong and were corrected with a single final roster.

## How to resume after a restart
- **Manager:** ask each worker session what it was previously before assigning. Then read this page and run `git worktree list` and `git log main..track/<x>` for each in-progress branch. Look for uncommitted work in each worktree, then re-brief the workers using `workstreams.md`.
- **Workers:** read `CLAUDE.md`, this page, then your track in `workstreams.md`. Your worktree may contain uncommitted work from a previous session: review it before starting over.
