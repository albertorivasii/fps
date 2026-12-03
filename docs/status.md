# Status board

**Read this first after any session restart.** The manager (`game-manager`) keeps this page current. Last updated 2026-12-03.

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

## Session 4 (2026-12-03): merged on `main`, not pushed

The session-3 worktrees and `track/*` branches listed here before no longer existed and nothing from them was committed, so all of this was rebuilt from `main` by five subagents.

| Branch | What | Notes |
|---|---|---|
| `track/i2-viewmodel` | Per-weapon ADS on the sight line, procedural FP arms, iron sights for AR/SMG, kick/reload/swap/sway | D106–D109. Poses checked in browser screenshots; motion only unit-tested |
| `track/g-downtown` | Map 2 Downtown Crossroads, registered | D110, D112 |
| `track/g-drydock` | Map 3 Drydock, registered | D111, D112 |
| `track/i2-materials` | 16 material ids, `overcast_city` and `harbor_sunset`, desert sun elevation match | D113–D115 |
| `track/i2-map-polish` | Desert Outpost polish (generic, tag-driven, applies to all maps) | D116–D117 |

**State:** 486 tests pass. 3 fail in `apps/server/src/env.test.ts` on Windows only (they expect POSIX paths); `prettier --check` needs `--end-of-line auto` on a CRLF checkout. Root scripts call bare `pnpm`; without it on PATH use `corepack pnpm -r <script>`. All three maps were loaded in the offline sandbox in headless Chrome (low preset) with no console errors.

**Open:**
- Nobody has played the new maps or watched the viewmodel in motion. Kick, sway and reload amounts need tuning by feel.
- Short lanes on Downtown and Drydock exceed the 15 m target on diagonals (20–27 m).
- Drydock: the HDRI sun sits on the horizon while shadows come from 27°, and the scene reads cool/blue. Decide: keep, or swap the sky.
- Desert Outpost: brush 22 closes the "collapsed wall" connector at midfield (pre-existing); the well's cross-board is a solid collision slab.
- Still unchecked from I2: crouch pose, gun follows wrist/pitch on avatars, preset change reloads textures.
- Agent worktrees remain under `.claude/worktrees/` and can be removed.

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
