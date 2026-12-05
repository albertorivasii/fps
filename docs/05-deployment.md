# 05 — Deployment

**Status: decided (D6, D7). Details are proposed.** One Docker container runs the Node server, which serves the built client files **and** accepts WebSocket connections on the same port. A reverse proxy on the homelab terminates TLS for `game.domain.com`.

## Container

- Multi-stage `Dockerfile`:
  1. `node:22-slim` build stage: `pnpm install --frozen-lockfile`, build shared, client (Vite → static files), and server (tsc/esbuild).
  2. `node:22-slim` runtime stage: copy only the server bundle, the client `dist/`, and production deps. Run as a non-root user.
- Exposes one port (default `8080`). HTTP `GET /` serves the client. `GET /ws` upgrades to WebSocket. `GET /healthz` returns 200.
- Uses `slim` rather than `alpine` because Rapier's WASM and native deps behave better on glibc.

## `.env` (`.env.example` committed, `.env` gitignored)

| Var | Default | Meaning |
|---|---|---|
| `INVITE_CODE` | *(required, no default)* | Shared code players must type. The server refuses to start if it's empty |
| `PORT` | `8080` | HTTP + WS port inside the container |
| `MAX_PLAYERS` | `6` | Hard cap, including players who join mid-match |
| `MIN_PLAYERS_TO_START` | `2` | Set to `1` for solo testing |
| `DEFAULT_MAP` | `desert-outpost` | |
| `DEFAULT_SCORE_LIMIT` | `20` | |
| `DEFAULT_TIME_LIMIT_SEC` | `600` | |
| `TICK_RATE` | `60` | |
| `SNAPSHOT_RATE` | `30` | |
| `LOG_LEVEL` | `info` | |
| `ICE_SERVERS` | `[{"urls":"stun:stun.l.google.com:19302"}]` | Voice chat ICE servers sent to clients in Welcome (D151). JSON array of `{urls, username?, credential?}`, `stun:`/`stuns:`/`turn:`/`turns:` only, TURN needs username + credential, max 8. `[]` = host candidates only (LAN). A bad value stops the server. TURN credentials are visible to every joined player |

## docker-compose.yml (shape)

```yaml
services:
  game:
    build: .
    env_file: .env
    ports: ["8080:8080"]      # or no ports + a shared proxy network
    restart: unless-stopped
    deploy:
      resources:
        limits: { cpus: "1.0", memory: 512M }
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://localhost:8080/healthz').then(r=>process.exit(r.ok?0:1))"]
      interval: 30s
```

### As built (track H, merged)
- The real files are `Dockerfile`, `docker-compose.yml`, `.env.example`, and `deploy/` (Caddyfile, nginx.conf, traefik-labels.md, README.md). **Those files are the source of truth, not the sketch above.**
- The Dockerfile needs BuildKit (on by default in current Docker). Dependencies are fetched with `pnpm fetch`, and server prod deps come from `pnpm --filter @game/server deploy --prod`. Written for pnpm 9: pnpm 10 would need `inject-workspace-packages=true`.
- The healthcheck calls `127.0.0.1` (not `localhost`) to avoid an IPv6 `::1` miss. Compose adds `init: true`, log rotation, and healthcheck retries/start period.
- **Requirements the code must meet:**
  - The lockfile `pnpm-lock.yaml` is committed and current.
  - `pnpm build` emits `apps/server/dist/index.js` and `apps/client/dist/index.html`.
  - Every runtime external of the server bundle is in `@game/server` `dependencies`.
  - The server listens on IPv4 (`0.0.0.0` or `::`).
  - Nothing needs native compilation or writable dirs at runtime.
- **Verified without Docker** (D102): each Dockerfile stage was replayed from a clean clone. The first real `docker build` happens on the homelab.

## AWS (live hosting, D134)
- Gitea `alberto/fps` is the main repo (`origin`); GitHub is a push mirror, never pushed to directly.
- Push to `main` → `.gitea/workflows/ci.yml`: typecheck, lint, test, then a linux/amd64 image pushed to `public.ecr.aws/g7r2q8a1/fps` as `:<sha>` and `:live`. If the server is up, the ECS task restarts on the new image (this ends a match in progress).
- Start/stop: Actions → `server` → Run workflow → `up`/`down` (~1 min cold start). It also stops daily at 17:00 Pacific and when the $10/month budget is hit.
- ECS Fargate (us-west-2, x86_64, 0.5 vCPU / 1 GB) with a `cloudflared` sidecar: TLS and `fps.albertorivasii.com` come from the Cloudflare Tunnel, no load balancer. `INVITE_CODE` comes from SSM. CI authenticates with IAM Roles Anywhere (`deploy/ci/aws-auth.sh`, repo secrets `AWS_RA_*`). Infra is in the homelab-iac repo.

## Reverse proxy

The proxy must pass WebSocket upgrades on `/ws`. Example for Caddy:

```
game.domain.com {
    reverse_proxy game:8080
}
```

Caddy handles WebSocket upgrades and TLS automatically. With nginx, add `proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; proxy_read_timeout 3600s;`. With Traefik, a plain router plus service works. **Open:** which proxy the homelab uses. See [15](15-open-questions.md).

## Security

- The invite code is compared in constant time. After 10 wrong invite codes per IP per minute, that IP gets `rate_limited` for 1 minute (D145).
- Nicknames are validated against `[A-Za-z0-9 _-]{1,16}`, and duplicate names get a `#2` suffix. They're rendered with `textContent` only, never `innerHTML`.
- Max WS message size is 16 KB (voice SDP); every client JSON message except `voiceSignal` is capped at 1 KB by the codec. Voice audio is peer to peer and never goes through Fargate or the Cloudflare Tunnel. More than 200 messages/s from one socket disconnects it.
- The client never sees `INVITE_CODE`. It's checked only on the server.

## Server budget

Target: **1 vCPU, 512 MB RAM limit** (D102; measured ~190–200 MB RSS). Expected use with 6 players is below 10% of one core and about 100 MB RSS. Bandwidth is about 50 KB/s outbound (see [04](04-protocol.md)). Any small VM or LXC is enough.

## Deploy on the homelab (run these yourself)
```bash
git clone <repo-url> game && cd game        # or: git pull, for an existing checkout
cp .env.example .env && nano .env           # set INVITE_CODE (first time only)
docker compose up -d --build
docker compose ps                           # wait for (healthy), about 15 s
deploy/smoke.sh                             # checks http://127.0.0.1:8080
deploy/smoke.sh https://game.domain.com     # after the reverse proxy is set up
docker compose logs -f game                 # if anything fails
```
