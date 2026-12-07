# 00 — Overview

A fast-paced, free-for-all FPS for 3–6 friends. It runs in the browser at `game.domain.com` and is served from one small Docker container on a homelab server. Players type a nickname and the invite code, the host clicks **Start Match**, and the first player to 20 kills wins.

## Pillars

- **Fast:** a fight about every 5 seconds with 3 players. Respawn in 2 s. Matches last at most 10 minutes.
- **Readable:** 3 primary classes (long, medium, and short range), each with a clear job, plus a pistol for everyone.
- **Light:** a realistic look on modest hardware. One small server handles 6 players.
- **Zero friction:** no installs and no accounts. Open the URL, type a name and the code, and play.

## Scope

### v1 (decided)
- Free-for-all deathmatch
- 3 maps with 3-lane layouts: Desert Outpost, Downtown Crossroads, Drydock
- Primaries: Sniper Rifle (long range), Assault Rifle (medium), SMG (short). Everyone also gets a Pistol and melee
- Shields that regenerate plus health that doesn't
- Lobby with a host who starts the match and changes settings. Joining mid-match is allowed
- End-of-match stats screen
- Desktop browsers only, keyboard and mouse
- Deployed as a single Docker container behind an invite code

### Not in v1
- Bots
- Accounts or persistent stats
- Killcam, voice chat (text chat was added later, D154)
- Mobile or controller support
- Audio of any kind (sound effects, music). Planned for after v1
- Team modes

### v2 (planned)
- PvE wave mode with enemies that get harder each wave. See [14-v2-pve.md](14-v2-pve.md)

## Team
One developer, building with AI agents in parallel (see [workstreams.md](workstreams.md)). Has TS/JS and Godot experience.
