# Decisions log

Every locked decision is listed here in one line. **Source** is either the user or a proposal. Proposals become decided once the user OKs them. Add new rows at the bottom.

| # | Decision | Source | Details |
|---|---|---|---|
| D1 | Browser game, desktop only (keyboard and mouse) for v1 | user | [00](00-overview.md) |
| D2 | TypeScript everywhere: Three.js client, Node.js authoritative server, Rapier physics. No Godot | proposal | [01](01-tech-stack.md) |
| D3 | pnpm monorepo: `packages/shared`, `apps/client`, `apps/server` | proposal | [02](02-architecture.md) |
| D4 | WebSocket (binary) transport, 60 Hz server sim, 30 Hz snapshots | proposal | [03](03-netcode.md) |
| D5 | Client-side prediction + server reconciliation + 100 ms interpolation + lag-compensated hitscan (rewind capped at 200 ms) | proposal | [03](03-netcode.md) |
| D6 | One Docker container serves both the static client and the WebSocket server on one port | user + proposal | [05](05-deployment.md) |
| D7 | Join requires an invite code set by `INVITE_CODE` in `.env` | user | [05](05-deployment.md) |
| D8 | Identity = typed nickname only. No accounts, no persistence | user | [06](06-lobby-and-match.md) |
| D9 | Lobby with a host-only **Start Match** button | user | [06](06-lobby-and-match.md) |
| D10 | Free-for-all only in v1 | user | [00](00-overview.md) |
| D11 | Match settings are host-adjustable. Defaults: score limit 20, time limit 10 min | user | [06](06-lobby-and-match.md) |
| D12 | Join in progress is allowed. Max 6 players | user | [06](06-lobby-and-match.md) |
| D13 | No bots in v1 | user | [00](00-overview.md) |
| D14 | End-of-match results: kills, deaths, K/D, damage dealt (+ headshots, accuracy) | user | [06](06-lobby-and-match.md) |
| D15 | Respawn after 2 s | user | [06](06-lobby-and-match.md) |
| D16 | Shield 100 + health 100. Shield regenerates, health doesn't | user | [07](07-player.md) |
| D17 | Melee does 100 damage (exactly one full shield) | user | [08](08-weapons.md) |
| D18 | Movement like older Call of Duty games: sprint, crouch, jump, mantle, ladders. **No sliding** | user | [07](07-player.md) |
| D19 | Pick one primary class per life: Sniper / Assault Rifle / SMG. Every class also carries a pistol | user | [08](08-weapons.md) |
| D20 | Headshots deal extra damage. Sniper one-shots to the body | user | [08](08-weapons.md) |
| D21 | All guns are hitscan in v1 | proposal | [08](08-weapons.md) |
| D22 | ADS on every gun: hold right mouse by default, with a toggle option. The sniper gets a scope overlay | proposal (user asked for a recommendation) | [08](08-weapons.md) |
| D23 | Weapons need reloading. You spawn with 3 spare mags | user | [09](09-ammo-and-pickups.md) |
| D24 | Dead players drop their primary. Walking over a same-class drop gives ammo. Hold E to swap for a different class | user + proposal | [09](09-ammo-and-pickups.md) |
| D25 | 3 maps with 3-lane layouts: Desert Outpost, Downtown Crossroads, Drydock | user + proposal (Drydock) | [10](10-maps.md) |
| D26 | Maps are about 75% ground level and 25% second-floor platforms reached by ladders | user | [10](10-maps.md) |
| D27 | Map geometry and collision are defined as data (JSON brushes), so maps can be built and tested in code. An art pass can add meshes later | proposal | [10](10-maps.md) |
| D28 | Pacing target: a fight about every 5 s with 3 players | user | [10](10-maps.md) |
| D29 | Realistic PBR look, kept cheap: one shadowed sun, HDRI environment light, KTX2 textures, graphics presets | user + proposal | [12](12-graphics-and-performance.md) |
| D30 | HUD has a kill feed and a scoreboard. No killcam, no voice chat, no text chat | user | [11](11-hud-ui-audio.md) |
| D31 | PvE mode with escalating enemy waves is planned for v2. Not built in v1 | user | [14](14-v2-pve.md) |
| D32 | MVP = 1 map, FFA, 3 primaries + pistol + melee, nickname join, deployed in Docker | user | [13](13-roadmap.md) |
| D33 | **No audio in v1.** No sound effects, music, or volume settings. All feedback is visual. Audio is planned for after v1 | user | [11](11-hud-ui-audio.md) |
