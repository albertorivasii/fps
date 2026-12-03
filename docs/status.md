# Status board

**Read this first after any session restart.** The manager (`game-manager`) keeps this page current. Last updated 2026-12-02.

## Where we are
Phases 1 and 2 are merged on `main`. Phase 3 is in progress: combat, match flow, client netcode, and UI. The MVP (M6) still needs phase 3, then integration and playtesting, the art pass, and a Docker deploy.

## Merged on `main`

| Track | What | Notes |
|---|---|---|
| S | Scaffold + contracts (M0) | D34–D42 |
| H | Docker, compose, proxy configs | Docker not yet test-built (no Docker on the dev machine) |
| G | Map validator + Desert Outpost | Platform share 19.5%. `pnpm map:render` previews a map |
| A | Server core: join, invite code, 60 Hz loop, 30 Hz snapshots | D43–D51 |
| C | Shared sim: Rapier movement, weapons, damage, hitboxes | D52–D61, D67 |
| B | Client render, input, `/?offline` sandbox, `/?debug=map` | D62–D66 |

## In progress

| Track | Worker session | Worktree / branch | State |
|---|---|---|---|
| E Match flow | `worker-node-2` | `../work-game-e` / `track/e-match` | 3 commits written (protocol v2 Kick, MatchController, DEV_AUTOSTART). Being verified before merge |
| D Combat | `worker-node-1` | `../work-game-d` / `track/d-combat` | About 1.3k lines of WIP (hitscan, lag comp, drops, spawn selection, stats). Resuming |
| N Client netcode | `worker-node-3` | `../work-game-n` / `track/n-netcode` | About 500 lines of WIP (prediction, snapshot buffer, clock, lag sim). Resuming |
| F UI/HUD | `worker-node-2` (after E) | `../work-game-f` / `track/f-ui` | Not started |

## Next up
1. Merge E → D → N → F as each reports, with typecheck, test, lint and build green before every push.
2. **Integration playtest:** 2–6 browser tabs on Desert Outpost, a full match from lobby to results.
3. Tuning: recoil first (D57), then the sniper one-shot (Q12).
4. (I) Art pass on Desert Outpost, a real Docker build on the homelab, then deploy at game.domain.com → **MVP**.

## Session history
- **Session 1 (2026-12-01):** design docs; phase 1 run by subagents (S, H, G); phase 2 run by peer sessions `work-game-6b` (C), `work-game-0e` (A, E) and `work-game-66` (B, N).
- **Session 2 (2026-12-02):** peer sessions restarted as `worker-node-1/2/3` and resumed from the worktrees above.

## How to resume after a restart
- **Manager:** read this page and run `git worktree list` and `git log main..track/<x>` for each in-progress branch. Look for uncommitted work in each worktree, then re-brief the workers using `workstreams.md`.
- **Workers:** read `CLAUDE.md`, this page, then your track in `workstreams.md`. Your worktree may contain uncommitted work from a previous session: review it before starting over.
