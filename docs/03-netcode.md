# 03 — Netcode

**Status: proposed (D4, D5).** The server is authoritative and simulates at 60 Hz, sending snapshots at 30 Hz over binary WebSocket. Clients predict their own movement and interpolate everyone else 100 ms in the past. Hitscan shots are lag-compensated by rewinding hitboxes on the server.

## Numbers

| Parameter | Value | Config key |
|---|---|---|
| Server simulation tick | 60 Hz (16.67 ms) | `TICK_RATE` |
| Snapshot send rate | 30 Hz (every 2nd tick) | `SNAPSHOT_RATE` |
| Client input send rate | 60 Hz. Each packet also repeats the last 2 inputs to cover loss | — |
| Interpolation delay (remote players) | **Adaptive 100–200 ms** (D105): max(100, lateness mean + 2σ + 1 snapshot interval) | `INTERP_DELAY_MS` (floor) + `INTERP_DELAY_*` |
| Lag-comp history kept | 1 s of hitbox positions per player | — |
| Max rewind | 200 ms. Shots from clients with higher latency are judged at 200 ms | `MAX_REWIND_MS` |
| Disconnect timeout | 10 s with no packets | — |

## Loop

**Client, every frame:**
1. Sample input (move keys, yaw/pitch, buttons) into an `InputCmd` tagged with an increasing `seq`.
2. Apply it locally with `shared/sim/movement` (prediction). The camera follows the predicted position.
3. Send it to the server, then keep it in a pending buffer until the server acknowledges it.
4. Render other players by interpolating between the two snapshots around `now - delay`, where the delay adapts between 100 and 200 ms to measured snapshot lateness (D105).

**Server, every tick (60 Hz):**
1. For each player, consume queued inputs in `seq` order (at most 2 per tick, to stop speed hacks from input floods).
2. Run movement, weapons (fire/reload/ADS state), melee, and pickups with the same `shared/sim` code.
3. Resolve shots with lag compensation (below). Apply damage, deaths, and kills.
4. Push hitbox positions into the history ring buffer.
5. Every 2nd tick, send each client a snapshot that includes `lastProcessedSeq` for that client.

**Client reconciliation:** when a snapshot arrives, reset the local player to the server state, drop inputs with `seq ≤ lastProcessedSeq`, and replay the rest. Smooth any visible correction over about 100 ms, unless the error is more than 1 m, in which case snap.

## Lag compensation (hitscan)

- Each `InputCmd` with fire pressed carries `renderTick`: the server tick the client was showing remote players at.
- The server rewinds other players' hitboxes to `renderTick` (clamped to `now - 200 ms`), raycasts from the shooter's *current* authoritative eye position, then restores the hitboxes.
- Hitboxes are a head sphere and a body capsule per player, with sizes in `config/player.ts`. A head hit triggers the headshot multiplier.
- World geometry is not rewound because it's static.

## Deterministic spread

Weapon spread and recoil use a seeded RNG: `seed = hash(playerId, shotIndex)`. The client and server compute the same pellet direction, so the client's predicted tracer and the server's hit agree.

## Client-side feedback (not authoritative)

The client shows muzzle flash and tracer immediately (no sound in v1). **Hit markers and damage numbers only appear when the server confirms the hit** via a `HitConfirm` event. Predicting hits causes "ghost hits" that feel worse than 50 ms of delay.

## Anti-cheat (proportionate for a friends-only, invite-coded server)

- The server validates fire rate, ammo, reload state, and movement speed because it runs the sim itself.
- Inputs are clamped: pitch is limited to ±89°, and no more than 2 inputs are processed per player per tick.
- Not addressed in v1: wallhacks. The server sends every player's position. This is acceptable behind an invite code.
