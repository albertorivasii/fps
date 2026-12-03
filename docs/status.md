# Status board

**Read this first after any session restart.** The manager (`game-manager`) keeps this page current. Last updated 2026-12-02.

## Where we are
Phases 1 and 2 are merged on `main`, plus phase 3's server side (E, D). **The server is complete for the MVP.** UI (F) is merged but unwired. Remaining: client netcode (N), which wires everything into main.ts, then the scoreboard message (v4) and the art pass (I). typecheck, 326 tests, lint and build are all green on main. The MVP (M6) still needs phase 3, then integration and playtesting, the art pass, and a Docker deploy.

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
| C fix | Spawn above the KCC skin, grounded no-push | D82 |
| E | Match flow: phases, host, settings, spawning, scoring, results, protocol v2 Kick, DEV_AUTOSTART | D68–D74 |

## In progress (final roster, session 2)

| Track | Worker session | Was previously | Worktree / branch | State |
|---|---|---|---|---|
| N Client netcode | `worker-node-1` | `work-game-66` | `../work-game-n` / `track/n-netcode` | Socket, NetClient and OnlineGame (prediction, interpolation, effects) are done. Wiring main.ts to the UI, then a 2-tab test with ?lag=100&jitter=20. ETA about 1 h (as of 2026-12-02) |
| I Art pass (Desert Outpost) | `worker-node-2` | `work-game-6b` | `../work-game-i` / `track/i-art` | Started 2026-12-02 |
| Scoreboard msg (protocol v4) | `worker-node-3` | `work-game-0e` | its choice of branch | Approved 2026-12-02 (D87) |

Seams the workers agree among themselves: N↔F (UI view-model), D↔E (kill, spawn and stats wiring), N↔D (hitConfirm, damaged and drops events).

**Lesson from this restart:** sessions that come back renamed may still have their old context. Ask each one what it was before assigning work, and send one roster to everyone at once.

## Next up
1. Merge E → D → N → F as each reports, with typecheck, test, lint and build green before every push.
2. **Integration playtest:** 2–6 browser tabs on Desert Outpost, a full match from lobby to results.
3. Tuning: recoil first (D57), then the sniper one-shot (Q12).
4. (I) Art pass on Desert Outpost, a real Docker build on the homelab, then deploy at game.domain.com → **MVP**.

## Session history
- **Session 1 (2026-12-01):** design docs; phase 1 run by subagents (S, H, G); phase 2 run by peer sessions `work-game-6b` (C), `work-game-0e` (A, E) and `work-game-66` (B, N).
- **Session 2 (2026-12-02):** the peer sessions came back renamed `worker-node-1/2/3` (ex-66, ex-6b, ex-0e) with their context intact. The first assignments were wrong and were corrected with a single final roster.

## How to resume after a restart
- **Manager:** ask each worker session what it was previously before assigning. Then read this page and run `git worktree list` and `git log main..track/<x>` for each in-progress branch. Look for uncommitted work in each worktree, then re-brief the workers using `workstreams.md`.
- **Workers:** read `CLAUDE.md`, this page, then your track in `workstreams.md`. Your worktree may contain uncommitted work from a previous session: review it before starting over.
