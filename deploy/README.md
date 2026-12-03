# Deploying on the homelab

One container serves the game client and the WebSocket server on port 8080. Your reverse proxy terminates TLS for `game.domain.com` and forwards everything, including WebSocket upgrades on `/ws`, to that port.

**Needs:** Docker with the Compose plugin (`docker compose`), plus about 1 vCPU and 512 MB RAM (the server uses about 200 MB).

## 1. First deploy

```sh
git clone <repo-url> game && cd game
cp .env.example .env
nano .env                      # set INVITE_CODE to something only your friends know
docker compose up -d --build
```

The server won't start if `INVITE_CODE` is empty. The first build takes a few minutes. Later builds reuse cached layers.

Then check it from the repo root:

```sh
deploy/smoke.sh                              # http://127.0.0.1:8080 (the published port)
deploy/smoke.sh https://game.domain.com      # again through the reverse proxy, once it's set up
```

It checks `/healthz`, the page and its JS bundle, a texture, the `/ws` WebSocket upgrade, and a real
Join with your `INVITE_CODE` (read from `.env`) that receives a snapshot. It prints one line per check
and exits non-zero if any fail. The Join uses Node 22+ on the host if present, otherwise runs inside
the container. The test player shows up briefly as `smoke` in the lobby.

## 2. Point the reverse proxy at it

Pick the config that matches your proxy:

| Proxy | File | Upstream |
|---|---|---|
| Caddy | [`Caddyfile`](Caddyfile) | `game:8080` (shared Docker network) or `127.0.0.1:8080` |
| nginx | [`nginx.conf`](nginx.conf) | same. It sets the `Upgrade`/`Connection` headers and a 1 h read timeout on `/ws` |
| Traefik | [`traefik-labels.md`](traefik-labels.md) | labels on the container |

**Proxy on the host, or on another machine:** keep the default `ports: "8080:8080"` and proxy to `<host-ip>:8080`. If the proxy is on the same host, change the mapping to `"127.0.0.1:8080:8080"` so that the game is reachable only through the proxy.

**Proxy in Docker:** follow the commented "Alternative" block at the bottom of `docker-compose.yml`. It removes `ports:`, joins the external `proxy` network, and the proxy reaches the container at `game:8080`.

Then open `https://game.domain.com`, enter a nickname and the invite code, and play.

## 3. Update to a new version

```sh
git pull
docker compose up -d --build
docker image prune -f          # optional: delete old image layers
```

This restart drops any match in progress, so update between matches.

## 4. Change the invite code

```sh
nano .env                      # edit INVITE_CODE
docker compose up -d           # recreates the container with the new env
```

No rebuild is needed. `docker compose restart` does **not** re-read `.env`, so use `up -d`. Players already connected are disconnected and must rejoin with the new code.

The same applies to every other setting in `.env` (`MAX_PLAYERS`, `MIN_PLAYERS_TO_START`, etc.). See `.env.example` for what each one does.

## 5. Logs and health

```sh
docker compose logs -f game                    # follow the logs
docker compose ps                              # STATUS shows (healthy) / (unhealthy)
curl -fsS http://127.0.0.1:8080/healthz        # 200 = OK (when the port is published)
docker inspect --format '{{json .State.Health}}' game   # recent healthcheck results
docker stats game                              # CPU / memory against the 1 CPU / 256 MB limit
```

The logs rotate at 10 MB × 3 files. Set `LOG_LEVEL=debug` in `.env`, then run `docker compose up -d` to get more detail.

## Troubleshooting

- **Container keeps restarting:** check `docker compose logs game`. The usual cause is that `INVITE_CODE` is missing or empty.
- **Page loads but the game can't connect:** the proxy isn't passing WebSocket upgrades on `/ws`. In nginx, check the `Upgrade`/`Connection` headers. With Cloudflare, make sure WebSockets are enabled.
- **Disconnects after about 60 s idle (nginx):** `proxy_read_timeout` is missing on `location /ws`.
