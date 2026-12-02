# 02 — Architecture

**Status: proposed (D3).** A pnpm monorepo with three packages. `packages/shared` is the contract: the protocol, the config, the map schema, and the deterministic simulation. The apps import it and never duplicate its logic.

## Repo layout

```
/
├── CLAUDE.md                     # agent entry point → docs/README.md
├── docs/                         # these design docs
├── packages/
│   └── shared/                   # imported by client AND server. No DOM, no Node APIs
│       └── src/
│           ├── config/           # weapons.ts, player.ts, match.ts: all tuning numbers
│           ├── protocol/         # message types + binary codec (see 04-protocol.md)
│           ├── sim/              # deterministic, pure game logic
│           │   ├── movement.ts   # character movement step (walk/sprint/crouch/jump/mantle/ladder)
│           │   ├── weapons.ts    # fire timing, spread (seeded), reload, ammo state machine
│           │   ├── damage.ts     # shield/health application, headshot multiplier, falloff
│           │   └── physics.ts    # Rapier world built from map data
│           ├── maps/             # map schema (types + validator) and map JSON files
│           └── math/             # vec3, quaternion helpers, seeded RNG
├── apps/
│   ├── server/
│   │   └── src/
│   │       ├── index.ts          # HTTP static file server + WS upgrade on one port
│   │       ├── env.ts            # reads and validates .env
│   │       ├── net/              # connection, auth (invite code), rate limits, encode/decode
│   │       ├── room/             # the single game room: tick loop, player registry
│   │       ├── match/            # lobby state, host, settings, scoring, end conditions, stats
│   │       ├── combat/           # hit detection, lag-comp history buffer, melee, drops
│   │       └── spawn/            # spawn point selection
│   └── client/
│       └── src/
│           ├── main.ts
│           ├── net/              # socket, prediction, reconciliation, interpolation buffer
│           ├── input/            # pointer lock, key bindings, input sampling per tick
│           ├── render/           # Three.js scene, map builder, players, viewmodel, effects
│           ├── ui/               # DOM screens: join, lobby, HUD, scoreboard, results, settings
│           └── (audio/)          # NOT in v1. Web Audio comes after v1
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

## Boundaries (rules for parallel work)

1. **`packages/shared` holds no I/O.** It doesn't touch the DOM, `fs`, sockets, or `Date.now()`. Time comes in as tick numbers. This keeps it testable and identical on both sides.
2. **The server is authoritative.** Clients send *inputs* and never send positions, hits, or damage. The server runs the same `sim/` code and decides what happened.
3. **Only `packages/shared/src/protocol` defines wire formats.** Apps never hand-build messages.
4. **All tuning numbers live in `packages/shared/src/config`.** Don't hard-code speeds or damage in the apps.
5. **One room per server process.** v1 has one match at a time, so there's no room list or matchmaking.

## Runtime picture

```
Browser (Three.js)                         Docker container (Node)
┌──────────────────────────┐   wss://      ┌──────────────────────────────┐
│ input → predict (shared) │ ───inputs───▶ │ net → room tick 60 Hz        │
│ render ← interpolate     │ ◀─snapshots── │   sim (shared) + combat      │
│ HUD/UI (DOM)             │   30 Hz       │   match rules, stats         │
└──────────────────────────┘               │ static files (client build)  │
                                           └──────────────────────────────┘
```
