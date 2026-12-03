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
| D34 | Toolchain pins: TypeScript ~6.0.3 (typescript-eslint doesn't support TS 7 yet), Vite 8, Vitest 5, ESLint 10, pnpm 9.15.9 via corepack | track S | `package.json` |
| D35 | Angles are **radians** on the wire and in sim state. Yaw 0 faces −z, +yaw turns left (Three.js `rotation.y`), +pitch looks up. Map JSON yaw stays in degrees | track S | [04](04-protocol.md) |
| D36 | JSON messages carry a string `t`. Binary frames start with a type byte: Input=1, Ping=2, Snapshot=3, Pong=4. Events are flattened `{t:'event', kind, ...}` | track S | [04](04-protocol.md) |
| D37 | Wire is little-endian. An Input packet = `u8 type, u8 count(1–3)` + inputs oldest first. Snapshot player entry is 36 B (+8 B own extras, flagged by bit 7). A drop is 15 B. Class and weapon bytes index `CLASS_IDS` and `WEAPON_IDS` | track S | `shared/src/protocol` |
| D38 | Sim functions mutate state in place. All sim timers are absolute ticks. `applyDamage(target, {base, weapon, tick}, headshot)`, where `base` = body damage after falloff | track S | `shared/src/sim` |
| D39 | `GameMode` and `FfaMode` live in the server (`apps/server/src/match/`), not in shared | track S | [14](14-v2-pve.md) |
| D40 | Placeholder tuning values (marked "proposed" in config): recoil per gun, spread growth, melee sweep radius 0.3 m, ladder jump-off 4 m/s, hitboxes (head r 0.16, body r 0.32) | track S | `shared/src/config` |
| D41 | Rapier `KinematicCharacterController` at a fixed dt of 1/60. Same-engine determinism is tested. Cross-browser bit-exactness is not a goal, because reconciliation absorbs drift | manager | [03](03-netcode.md) |
| D42 | `createWorld(map): Promise<SimWorld>` is async (Rapier WASM init). Sim steps take the `SimWorld` handle | manager | `shared/src/sim` |
| D43 | `TICK_RATE` is pinned to 60. The server refuses any other value, because shared `TICK_DT` and client prediction are compiled in. `SNAPSHOT_RATE` may be any divisor of 60 | track A | [03](03-netcode.md) |
| D44 | New env vars: `HOST` (default `0.0.0.0`) and `TRUST_PROXY` (`auto`/`true`/`false`). With `auto`, the right-most X-Forwarded-For hop is used only when the peer is a loopback or private IP, so players behind the reverse proxy don't share one rate-limit bucket | track A | [05](05-deployment.md) |
| D45 | Only `bad_code` counts toward the 5/min ban. Join checks run in this order: rate_limited → version → bad_code → bad_nickname → full | track A | [05](05-deployment.md) |
| D46 | Nicknames are trimmed, inner spaces collapsed, and duplicates compared case-insensitively with a `#2` suffix (may exceed 16 chars). Player ids are 1..255, cycling, with no immediate reuse | track A | [06](06-lobby-and-match.md) |
| D47 | WS close codes: 4000 timeout, 4001 stalled, 4003 join rejected, 4004 join timeout (5 s), 4005 rate limited, 1002 protocol error, 1008 policy, 1009 frame > 4 KB | track A | [04](04-protocol.md) |
| D48 | Backpressure: more than 64 KB unsent skips snapshots, and more than 1 MB kicks the client. The input queue holds at most 30 (drop oldest). A player with no input on a tick is not stepped. The loop catches up at most 5 ticks, then skips | track A | [03](03-netcode.md) |
| D49 | Client and server both call only `stepPlayer(state, input, world, tick)` = movement → weapon → `prevButtons`. The individual steps never set `prevButtons` | manager | `shared/src/sim` |
| D50 | Server hooks for combat: `RoomHooks` (`onWeaponStep`, `afterTick`, `drops`). Spawning goes through the single seam `FfaMode.selectSpawn`. Map yaw is converted from degrees to radians at spawn | manager | `apps/server/src/room` |
| D51 | Host kick (Q13) is added as a protocol message, with `PROTOCOL_VERSION` 2 | manager | [04](04-protocol.md) |
| D52 | `stepMovement(state, input, world, dt, tick)` takes the tick, because mantles use absolute ticks. Client prediction replays each input with the server's tick. `createWorld(map): Promise<PhysicsWorld>`, and `SimWorld` is an alias | track C | `shared/src/sim` |
| D53 | Input axes: `moveX` +127 = strafe right, `moveZ` +127 = forward, scaled by /127, with diagonals normalized | track C | [04](04-protocol.md) |
| D54 | Fire intervals in whole ticks: AR 6, SMG 4, pistol 9, sniper 66. For semi-auto and bolt guns, a press during cooldown is dropped, not buffered | track C | [08](08-weapons.md) |
| D55 | Sprinting stands you up from a crouch. Sprint is blocked while ADS ≥ 50%. Sprint-out is 12 ticks after sprinting stops | track C | [07](07-player.md) |
| D56 | Melee is blocked on ladders and while mantling. It cancels a reload and ends spawn protection | track C | [08](08-weapons.md) |
| D57 | Spread: crouch ×0.75 on the whole cone. "Moving" = horizontal speed > 1 m/s. Airborne replaces moving (no stacking). Burst growth resets on release. Uniform disk sampling. Recoil recovers when not mid-burst, with no vertical cap yet. **Recoil is tuning priority #1 in playtest** | track C | [08](08-weapons.md) |
| D58 | Ladders: grab within 60° of facing the wall. Jump-off adds a 2 m/s upward kick. Auto-mantle at the top within 0.96 m. Mantle can't vault thin walls | track C | [07](07-player.md) |
| D59 | HP may be fractional (the wire rounds up). Death threshold is 1e-6 | track C | [07](07-player.md) |
| D60 | KCC: skin 0.01 m, max slope 50°, snap-to-ground 0.3 m. Players pass through each other in v1. Props are never collidable, because the schema has no prop size | track C | [10](10-maps.md) |
| D61 | Shield regen is not in `stepPlayer`. The server calls `regenShield` each tick from track D's `afterTick` hook | manager | [07](07-player.md) |
| D62 | The FOV setting (70–110, default 90) is horizontal degrees at 16:9 (Hor+). ADS zoom divides that angle. ADS look speed is zoom-matched (tan ratio) × `adsSensitivityMult` | track B | [08](08-weapons.md) |
| D63 | Mouse sensitivity is 0.022°/count × sens, default 2.0 (Quake/Source scale) | track B | [11](11-hud-ui-audio.md) |
| D64 | Anti-aliasing is renderer MSAA until post-processing exists. The Low preset keeps shadows on at 1024 | track B | [12](12-graphics-and-performance.md) |
| D65 | Client routes: `/?offline` (sandbox; debug keys P spawn, L class, N noclip, O preset), `/?debug=map` (top-down with ruler). Flags: `map=`, `preset=`, `class=`. The sandbox and debug view are lazy-loaded (first chunk 12.8 kB, sandbox about 1.8 MB gzip, mostly Rapier WASM) | track B | [02](02-architecture.md) |
| D66 | Default crouch key is **C**, because Ctrl+W can close the tab outside fullscreen. Ctrl stays as a secondary binding | manager | [07](07-player.md) |
| D67 | Inside `RoomHooks.onWeaponStep`, `state.prevButtons` already holds this tick's buttons. Hooks read edges from `input.buttons` and never from `prevButtons` | track C | `apps/server/src/room` |
| D68 | Protocol v2: client `{t:'kick', playerId}` (host only, not yourself, any phase), server `{t:'kicked'}`, then close code 4006. No rejoin ban | track E | [04](04-protocol.md) |
| D69 | Phases: lobby → countdown 3 s (`MatchStart` sent at its start, with `startTick` and `endsAtTick`, everyone frozen) → playing (all spawn) → results 20 s → lobby. The countdown is cancelled if players drop below `MIN_PLAYERS_TO_START`. Early end below min(2, `MIN_PLAYERS_TO_START`). End checks run score → too few players → time | track E | [06](06-lobby-and-match.md) |
| D70 | Settings: host only and lobby only, with doc 06 ranges. Only registered maps are accepted. An invalid request re-sends `lobbyState` to the host | track E | [06](06-lobby-and-match.md) |
| D71 | `selectClass` is allowed anytime except while alive in `playing`, and applies at the next spawn. Mid-match joiners get Welcome + MatchStart and spawn after 2 s | track E | [06](06-lobby-and-match.md) |
| D72 | Results are sorted by kills, then fewer deaths, then nickname. kd to 2 decimals, accuracy = hits/fired to 3 decimals. Leavers are kept with `left: true`. The mode counts kills and deaths; damage, headshots and shots come from `combat.stats(id)` | track E | [06](06-lobby-and-match.md) |
| D73 | D↔E seam: combat broadcasts `kill`, then `room.match.recordKill()` (marks the victim dead, schedules the 2 s respawn, scores it). E owns spawning via `MatchController.spawn` → `selectSpawn`. MatchController calls `combat.resetStats` and `clearDrops` and `forget(id)` | tracks D+E | `apps/server/src/match` |
| D74 | `DEV_AUTOSTART=0\|1` (dev only, warns at startup) auto-starts a match when the lobby reaches `MIN_PLAYERS_TO_START` | track E | [05](05-deployment.md) |
| D75 | Lag comp: judged at `renderTick` clamped to [now−200 ms, now], with 1 s of history per player (tick, alive, pos, stance) recorded in `afterTick`. Rewind is read-only. Targets dead at the rewind tick or now can't be hit | track D | [03](03-netcode.md) |
| D76 | Hitscan: the nearest rewound hitbox before the first wall wins (no wallbang), 500 m max. Shots in one tick resolve in input order | track D | [08](08-weapons.md) |
| D77 | Melee: 2 m sweep from the eye along the view. Needs LOS to the target's body center or head. Nearest target only, never a headshot, and not counted in `shotsFired` | track D | [08](08-weapons.md) |
| D78 | Events: `hitConfirm` to the shooter and `damaged` to the victim, per hit that removes HP. `damage` = rounded HP removed. `fromDir` = yaw from the victim to the shooter's eye. `kill` is broadcast before `recordKill`. Spawn-protected targets: no damage, no events, no hit counted | track D | [04](04-protocol.md) |
| D79 | Drops: you drop the primary held this life (after any swap), snapped to the ground. Same-class walk-over takes reserve first, then the mag. Every drop carries 12 pistol rounds. Pickup range 1 m horizontal × 1.2 m vertical. A hold-E swap leaves your old gun as a new drop (not if it's empty) and costs 0.35 s. Pickups never change your selected class | track D | [09](09-ammo-and-pickups.md) |
| D80 | Spawn selection tiers: far (≥ 10 m) + unseen → far → unseen → any. Within the chosen tier, random among the 3 farthest. LOS is eye-to-eye at 1.65 m | track D | [10](10-maps.md) |
| D81 | ~~Quantize sim state to f32 in `stepPlayer`~~ **Withdrawn**: it broke movement (the KCC stalls on f32 positions). Replaced by: the client keeps f64 prediction and adopts the server's state only if it differs by more than 1 mm (or 1 mm/s). **Protocol v3** sends pos/vel as f64 in the receiver's own snapshot entry only (+24 B, about +0.7 KB/s per client), so reconciliation after a real misprediction is exact. The client rounds yaw/pitch to f32 before predicting | track N | [03](03-netcode.md), [04](04-protocol.md) |
| D82 | Feet spawn at surface + `BODY.skinM` (0.01 m, the KCC skin, in `config/player.ts`). A grounded player with vel.y ≤ 0 gets no downward push (snap-to-ground 0.3 m handles slopes and steps); without this the KCC sometimes stalled on flat ground. The wall-block velocity clamp applies only when the actual move is < 98% of the requested move | track C (fix) | `shared/src/sim` |
| D83 | N↔F seam: `createGameUi(root, actions): GameUi`. N forwards every server JSON message and calls `setFrame(LocalFrame)` each frame. F derives the lobby, scoreboard, kill feed and death screen from those messages, and owns pointer-lock intent (`wantsPointerLock`). N calls `openMenu()` when the lock is lost | tracks N+F | `apps/client/src/ui` |
| D84 | Hit markers appear only on `hitConfirm` (white body, red head, big red X on a kill). Damage arcs last 1 s. The crosshair hides at sniper ADS ≥ 0.9, while Tab is held, and in menus. The class picker on death and before spawn also works with keys 1/2/3 while the pointer is locked | track F | [11](11-hud-ui-audio.md) |
| D85 | Settings are stored in localStorage `fps.settings.v1` and repaired field by field. Ranges: sens 0.1–10, ADS mult 0.2–2, FOV 70–110. showFps off, showPing on. Rebinding steals the key from other actions, max 3 keys per action. The nickname is saved under `fps.nickname`. The invite code is never stored | track F | [11](11-hud-ui-audio.md) |
| D86 | Lobby: unregistered maps are listed but disabled ("coming soon"). Start Match and Kick are visible to the host only, and Kick never on yourself | track F | [06](06-lobby-and-match.md) |
| D87 | **Protocol v4**: server→client `{t:'scoreboard', scores:[{id, kills, deaths, damage, pingMs}]}`, sent at play start, every 1 s while playing, after each kill, and to joiners along with MatchStart. Only connected players appear, in FFA rank order (leavers appear only in MatchEnd). `pingMs` is `number\|null`, measured by the server with WS control-frame pings at 1 Hz. The client never tallies scores from kill events. Interval values are in `config/match.ts` `SCOREBOARD` | track E | [04](04-protocol.md) |
| D88 | Shared-machine CPU rule: at most one headless-browser session across all agents at a time (granted by the manager), with `preset=low`, a 640x360 window, and Chrome killed right after use. Prefer Node tests. Agents clean up their own servers. Heavy builds run under `nice`. Cause: SwiftShader software WebGL used about 4–5 cores per tab, and 3 browsers maxed out the machine | user + manager | `CLAUDE.md` |
| D89 | Predicted tick = max(last+1, round(estimated arrival tick)). The input `renderTick` = floor of the interpolation tick actually shown. Clock sync: a burst of 4 pings, then 1 per second | track N | [03](03-netcode.md) |
| D90 | Remote players: 100 ms interpolation, snap on a teleport over 4 m, extrapolate up to 6 ticks. Local muzzle flash and tracers come only from first-time predictions (not replays). Remote shots draw no tracers, because the protocol has no shot event | track N | [03](03-netcode.md) |
| D91 | On spawn (the spawn event, or our own entry turning alive while we're dead), prediction resets to the spawn state and in-flight inputs are dropped. One small correction is expected if keys are held at spawn | track N | [03](03-netcode.md) |
| D92 | Client dev flags: `?nick=&code=` (auto-join), `?netdebug` (overlay + `window.__game`), `?lag=N&jitter=J` (N ms RTT split per direction ± jitter, order-preserving), `?maxfps=`, `?preset=`, `?offline` (sandbox), `?debug=map`. The root `/` is the online game | track N | [02](02-architecture.md) |
| D93 | `packages/shared` declares `"sideEffects": false`, so Rollup can tree-shake it. The entry chunk drops from 1.68 MB to 6.5 kB gzip, and Rapier loads lazily after join | track N | [12](12-graphics-and-performance.md) |
| D94 | **Protocol v5 (approved, not built yet):** remote shot tracers through a binary `shots` block appended to the snapshot: u8 count + {u8 shooterId, u8 weapon, i16 yaw, i16 pitch (quantized), u8 hitDist/2 m}, 6 B per shot. The cost is ≤ ~300 B/s per client worst case, 1 B when nobody fires. Chosen over a flags bit (loses shots at 30 Hz) and JSON events (5–10× overhead) | manager | [04](04-protocol.md) |
| D95 | **No Git LFS.** Assets (about 23 MB, CC0) are committed to git directly. Rule: commit the final asset set once and squash asset iterations, never re-committing regenerated binaries on every tweak | user | [12](12-graphics-and-performance.md) |
| D96 | Art: all KTX2 textures are ETC1S (normals too; UASTC normals took 38 of 51 MB) and Y-flipped at encode. ORM = R AO, G roughness, B metal. Tiling per material in `TEXTURED` (materials.ts). The Basis transcoder is loaded via Vite `?url` | track I | [12](12-graphics-and-performance.md) |
| D97 | Environment: `desert_noon` = Poly Haven "goegap" HDRI, rotated to match the map sun's bearing (its sun sits at 47° elevation vs the map's 67°). The backdrop is drawn by an equirect dome shader, not `scene.background`, because compressed equirect backgrounds render black. IBL intensity 1.0, hemisphere fill 0.35 | track I | [12](12-graphics-and-performance.md) |
| D98 | Characters: Quaternius SWAT soldier (CC0), tinted per player. There's no CC0 crouch clip, so crouch is a vertical squash. `AvatarState` gains optional vx, vz and weapon; `PlayerAvatars.update(dt)` is called each frame. There are no first-person arms, and guns sit 12 cm forward | track I | [12](12-graphics-and-performance.md) |
| D99 | **Protocol v5 as built** (supersedes D94's sizes): the snapshot ends with a u8 shot count plus 8 B per shot {u8 shooter, u8 weapon, i16 yaw, i16 pitch, u16 player-hit distance in dm (0 = none)}. Each receiver gets everyone's shots except its own. That's +30 B/s idle and about 400 B/s worst case. Remote tracers render when the interpolated view reaches the shot tick, with no remote muzzle flash | track N | [04](04-protocol.md) |
| D100 | **Sniper (user):** keep the body one-shot (D20), but nerf quickscoping. Sniper ADS goes 0.35 s → 0.5 s, and scoped spread goes 0° → 0.3° | user | [08](08-weapons.md) |
| D101 | **Tuning (user):** (a) buffer semi-auto and bolt clicks made within about 100 ms of ready (supersedes the "dropped" part of D54); (b) SMG ADS spread 0.9° → 0.65°; (c) AR/SMG recoil partly recovers while firing | user | [08](08-weapons.md) |
| D102 | Deploy: the compose memory limit is **512M** (measured RSS ~190 MB idle, 199 MB peak with 6 bots, too close to 256M). The Dockerfile was verified without Docker by replaying each stage from a clean clone. `deploy/smoke.sh [url]` checks /healthz, the page and JS, a KTX2 asset, the /ws upgrade (101), and a real Join that must receive Welcome + a snapshot | track H | [05](05-deployment.md) |
| D103 | The server loads `<repo root>/.env` with `process.loadEnvFile` before validating. The root is found by walking up to `pnpm-workspace.yaml`, falling back to `<cwd>/.env` (Docker). Real env vars win, and a missing file is fine. It logs `loaded <path>` | track A | [05](05-deployment.md) |
| D104 | With no `CLIENT_DIST` set, the default `apps/client/dist` resolves against the repo root (same discovery as D103), falling back to cwd. An explicit relative `CLIENT_DIST` stays cwd-relative. Docker is unchanged (`/app/apps/client/dist`) | track A | [05](05-deployment.md) |
