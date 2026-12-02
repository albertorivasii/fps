# 15 — Open questions

Each question has a **recommended default**. Agents should build the default unless the user has answered otherwise. When the user answers, move the item into `decisions.md` and delete it here.

| # | Question | Recommended default | Affects |
|---|---|---|---|
| Q1 | What's the game called? | Working title "Browser FPS" | UI, docs |
| Q2 | Should health packs exist, since health never regenerates? | **No packs in v1.** Fast kills and 2 s respawns mean low health rarely lasts long. Revisit after play-testing | [09](09-ammo-and-pickups.md), maps |
| Q3 | Is sprint unlimited, or limited like older CoD games (about 4 s then recover)? | Unlimited | [07](07-player.md) |
| Q4 | Is Drydock OK as the third map? | Yes, build it | [maps/drydock.md](maps/drydock.md) |
| Q5 | Which reverse proxy does the homelab use (Caddy / Traefik / nginx / Cloudflare Tunnel)? | Document Caddy and nginx | [05](05-deployment.md) |
| Q6 | Should a player who reconnects within 60 s with the same nickname get their score back? | No in v1 | [06](06-lobby-and-match.md) |
| Q7 | Should the sniper scope show glint to the target? | Yes, a small glint sprite while scoped. Fair counterplay | [08](08-weapons.md) |
| Q8 | Is spawn protection (1 s or until firing) wanted? | Yes | [06](06-lobby-and-match.md) |
| Q9 | Can the host kick players? | Yes, a kick button in the lobby (host only) | [06](06-lobby-and-match.md) |
| Q10 | Should the end-of-match screen show per-weapon stats? | No, totals only | [06](06-lobby-and-match.md) |
| Q11 | Are players told apart by color (armband/helmet) or by a nameplate above the head? | Both. Nameplates appear only within 25 m and with line of sight | [12](12-graphics-and-performance.md) |
| Q12 | Is the sniper body one-shot too strong in a small map? | Keep it, but it's the first thing to check in balance testing (e.g. 190 body damage + no shield = kill) | [08](08-weapons.md) |
| Q13 | Host kick (Q9) needs a `Kick` message that doc 04 doesn't have. Add it (protocol v2)? | Yes. Add it during track E and bump `PROTOCOL_VERSION` | [04](04-protocol.md) |
| Q14 | In `pnpm dev`, the server's static path resolves relative to `apps/server` | Harmless (Vite serves the client in dev). Leave it | [05](05-deployment.md) |
