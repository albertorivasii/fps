# Workstreams: parallel agent plan

The work splits into tracks, and each track **owns a set of paths**. M0 (scaffold + contracts) is done first by one agent. After that, tracks run in parallel in separate git worktrees or branches. They coordinate only through `packages/shared` contracts and these docs.

## Execution plan (MVP, 3 workers + manager)

The manager writes docs, assigns work, and merges branches into `main`. Workers commit only to their own `track/*` branch in their own worktree and report back. They never edit `docs/`. Deviations and new decisions go in their final report, and the manager records them.

| Phase | Worker 1 | Worker 2 | Worker 3 | Gate to next phase |
|---|---|---|---|---|
| **P1** | (S) Scaffold + contracts | (H) Deploy (Docker, proxy configs) | (G) Map validator + Desert Outpost JSON | S merged, `pnpm test/typecheck/build` green |
| **P2** | (C) Shared sim: movement, weapons, damage | (A) Server core: join, room loop, snapshots | (B) Client render + input + offline sandbox | Offline sandbox playable on Desert Outpost. Server accepts joins |
| **P3** | (D) Combat: lag comp, hits, melee, drops, spawns | (E) Match flow + server stats | (N) Client netcode, then (F) UI/HUD | Full networked match playable end-to-end |
| **P4** | Integration bug-fixing + balance | Docker image verified + deployed | (I) Art pass on Desert Outpost | **MVP** (M6) |

Note: the Docker files moved from track S to track H, so the two could run in parallel.

**Who runs what.** See [status.md](status.md) for the current worker-to-track mapping. Sessions get restarted, so it changes.

## Rules for every agent

1. **Read first:** `docs/README.md` → `docs/decisions.md` → this file → the docs listed for your track.
2. **Stay in your owned paths.** If you need a change somewhere else, write it as a request under "Cross-track requests" at the bottom of this file instead of editing that code.
3. **Contract changes** (`packages/shared/src/protocol`, `config`, `maps/schema`, the sim function signatures) are made in their own small commit. Update `04-protocol.md` or the relevant doc, bump `PROTOCOL_VERSION` when the wire format changes, and add a row to `decisions.md`.
4. **Undecided item?** Use the recommended default in `15-open-questions.md`. Don't invent new behavior silently. If it isn't listed, add it there.
5. **Tests:** each track ships Vitest tests for its logic. `pnpm test` and `pnpm typecheck` must pass before merging.
6. **Don't tick tasks yourself.** List the checklist items you finished in your report, and the manager ticks them in this file.
7. **Shared CPU:** at most ONE headless browser at a time across all agents (ask the manager), at low preset in a small window, killed right after use. Clean up your own servers. Run heavy builds with `nice`.
8. **One branch per track:** `track/<letter>-<name>` (e.g. `track/c-movement`). Rebase on `main` often.

## Dependency graph

```
                 M0  (S) Scaffold + contracts   ← serial, everything waits on it
                         │
   ┌──────────┬──────────┼──────────┬───────────┬───────────┬──────────┐
   ▼          ▼          ▼          ▼           ▼           ▼          ▼
 (C) Sim    (B) Client  (A) Server (G) Maps    (F) UI/HUD  (H) Deploy (I) Art     
 movement   render/     net/room   JSON +      screens     Docker     assets
 + weapons  input       tick       validator   (mock data) proxy      pipeline
   │          │          │                        │
   └────┬─────┴────┬─────┘                        │
        ▼          ▼                              │
   (D) Combat   (N) Client netcode  ◀─────────────┘ (F wires to N)
   lag comp     predict/reconcile/interp
        │          │
        └────┬─────┘
             ▼
        (E) Match flow  →  M6 integration / MVP
```

**Can start right after M0:** A, B, C, F, G, H, I. **Need C + A:** D. **Need A + B + C:** N. **Needs A + F:** E.

---

## (S) Scaffold + contracts: M0, one agent, serial
**Owns:** everything at the root, `packages/shared/src/{protocol,config,maps/schema.ts}` (initial versions)
**Read:** 01, 02, 04, 05, 07, 08, 10
- [x] pnpm workspace, TS strict, ESLint/Prettier, Vitest, root scripts (`dev`, `build`, `test`, `typecheck`)
- [x] `apps/client` Vite + Three.js hello-cube. `apps/server` HTTP + `/ws` echo + `/healthz`
- [x] `config/weapons.ts`, `config/player.ts`, `config/match.ts` with every number from docs 07/08/06
- [x] `protocol/`: all message types from 04 + binary codec for `Input` and `Snapshot` + round-trip tests
- [x] `maps/schema.ts`: types for the map JSON from 10, plus a tiny `test-box.json` map
- [x] Sim signatures with stubs: `stepMovement(state, input, world, dt)`, `stepWeapon(state, input, tick)`, `applyDamage(target, dmg, headshot)`
- [x] `GameMode` interface (see 14) and an empty `FfaMode`
- Dockerfile, compose, and `.env.example` were moved to track (H)
- [x] `CLAUDE.md` kept up to date

## (A) Server core
**Owns:** `apps/server/src/{index.ts,env.ts,net/,room/}`
**Read:** 02, 03, 04, 05
- [x] Env loading and validation (refuse to start without `INVITE_CODE`)
- [x] Join handshake: version, invite code (constant-time compare), nickname rules, max players, IP rate limiting
- [x] Room with a fixed-step 60 Hz loop (drift-corrected), input queues (max 2 per tick), 30 Hz snapshot broadcast
- [x] Ping/pong, 10 s timeout, disconnect cleanup
- [x] Message size and rate limits
- [x] Headless fake-client script for load testing (6 clients, random inputs)

## (B) Client render + input
**Owns:** `apps/client/src/{main.ts,render/,input/}`
**Read:** 02, 07, 10, 12
- [x] Renderer setup, resize, presets (Low/Med/High), FPS counter
- [x] Map builder: map JSON → merged meshes per material, ladders, sky/HDRI, sun + shadow fitted to bounds, fog
- [x] Pointer lock with `unadjustedMovement`, key bindings, an input sampler producing `InputCmd`
- [x] First-person camera (FOV, ADS zoom lerp), placeholder viewmodel, placeholder capsule players
- [x] Local offline sandbox mode (`/?offline`) that runs the shared sim directly, for M1
- [x] `/?debug=map` top-down 2D map view with lanes colored

## (C) Shared simulation
**Owns:** `packages/shared/src/sim/`, `packages/shared/src/math/`
**Read:** 03, 07, 08, 09
- [x] Rapier world from map brushes, ramps, and ladders (same code on client and server)
- [x] `stepMovement`: walk/sprint/crouch/jump/air control/step-up/mantle/ladders. Deterministic, with unit tests per mechanic
- [x] `stepWeapon`: fire timing, ammo, reload, ADS state, swap, sprint-out delay, melee cooldown
- [x] Seeded spread and recoil (`hash(playerId, shotIndex)`)
- [x] `applyDamage`: falloff, headshot multiplier, shield → health overflow, shield regen timer
- [x] Hitbox definitions (head sphere, body capsule) for each stance

## (D) Combat (server)
**Owns:** `apps/server/src/{combat/,spawn/}`
**Needs:** A, C · **Read:** 03, 08, 09, 10
- [x] Hitbox history ring buffer (1 s), rewind/restore, max 200 ms
- [x] Hitscan resolution against rewound hitboxes + world. Headshot detection
- [x] Melee sweep (2 m, 100 dmg)
- [x] Death → kill event, weapon drop (rules from 09), 2 s respawn
- [x] Drops: despawn after 30 s, cap of 12, same-class auto ammo, hold-E swap, pistol mag
- [x] Spawn selection (distance + line of sight) and spawn protection
- [x] Per-player stat counters (kills, deaths, damage, headshots, shots fired/hit)

## (N) Client netcode
**Owns:** `apps/client/src/net/`
**Needs:** A, B, C · **Read:** 03, 04
- [x] Socket wrapper, join flow, decode/encode via shared protocol
- [x] Prediction + pending input buffer + reconciliation with smoothing
- [x] Snapshot buffer + 100 ms interpolation for remote players and drops
- [x] Clock sync (ping/pong → server tick estimate), `renderTick` on inputs
- [x] Dev latency/jitter simulator flag
- [x] Local effects: muzzle flash and tracer immediately, hit marker only on `hitConfirm`

## (E) Match flow
**Owns:** `apps/server/src/match/`, `FfaMode`
**Needs:** A, F · **Read:** 06
- [x] Phases: lobby → countdown → playing → results → lobby
- [x] Host assignment and transfer, settings validation (ranges from 06), Start Match gate (`MIN_PLAYERS_TO_START`)
- [x] Class selection, join in progress, disconnect "(left)" handling
- [x] Score limit, time limit, tie-breaks, early end
- [x] `MatchEnd` stats assembly

## (F) UI / HUD
**Owns:** `apps/client/src/ui/`
**Read:** 06, 11 · Build against mock data first, then wire to N
- [x] Join screen (nickname remembered, inline errors)
- [x] Lobby screen (host crown, settings editable only by the host, Start Match, class picker)
- [x] HUD: crosshair (spread-reactive), hit markers, damage direction, shield/health, ammo, kill feed, match bar, interact prompt
- [x] Tab scoreboard, death screen with class picker, results screen, Esc menu
- [x] Settings screen + `localStorage`
- [x] Sniper scope overlay

## (G) Maps: one agent per map is fine
**Owns:** `packages/shared/src/maps/*.json`, `packages/shared/src/maps/validate.ts`, `docs/maps/`
**Read:** 10 + the map's doc
- [x] Map validator (rules from 10) + tests
- [x] `desert-outpost.json` (MVP map, highest priority)
- [x] `downtown-crossroads.json`
- [x] `drydock.json`
- [x] Each map: ≥ 12 spawns, passes the validator, about 75/25 ground/platform split, lane sightline ranges checked in the `/?debug=map` view

## (H) Deploy
**Owns:** `Dockerfile`, `docker-compose.yml`, `.env.example`, `deploy/`
**Read:** 05
- [ ] Production multi-stage build, non-root user, healthcheck, resource limits
- [ ] Example proxy configs (Caddy, nginx) in `deploy/`
- [ ] `deploy/README.md`: how to run on the homelab and how to change the invite code

## (I) Art
**Owns:** `apps/client/public/assets/`, `CREDITS.md`
**Read:** 12, map docs
- [x] Asset pipeline: glTF + KTX2 compression script, texture naming convention
- [x] Material set per map (CC0 PBR textures)
- [x] Character model + animations. Weapon view and world models
- [x] `CREDITS.md` with every asset's source and license
- Audio was added in session 7 (D149–D152): `apps/client/src/audio/` (SFX). Voice chat was replaced by text chat in session 8 (D154): `apps/client/src/ui/chat.ts`. Track s8-hud added 5 lines to `net/onlineGame.ts` (track N) to record radar pings.

## (I2) Polish (session 3, after the MVP)
**Owns:** `apps/client/public/assets/`, `CREDITS.md`, `apps/client/src/render/`
**Read:** 12, map docs
- [x] Materials for Downtown and Drydock (CC0, KTX2 ETC1S). Commit new binaries once per set (D95)
- [x] First-person arms on the viewmodel
- [x] Real crouch pose instead of the squash (a CC0 clip, or a procedural bone pose)
- [x] Held gun follows the wrist's rotation and aim pitch
- [x] Sky and sun: match the HDRI sun elevation to the map sun (47° vs 67°); a sky per map
- [x] Preset change reloads textures at the new size
- [x] Desert Outpost polish: procedural props, brush dressing, baked shading, backdrop (D116–D117)

---

## Cross-track requests
_Add requests here: `- [ ] (from X → to Y) what you need and why`_
