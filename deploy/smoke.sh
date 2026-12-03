#!/usr/bin/env bash
# Post-deploy smoke test. Run from the repo root on the homelab after `docker compose up -d --build`:
#
#   deploy/smoke.sh                              # checks http://127.0.0.1:${PORT:-8080}
#   deploy/smoke.sh https://game.domain.com      # checks through the reverse proxy (TLS + /ws upgrade)
#
# Checks: /healthz, the page and its JS bundle, one texture asset, a WebSocket upgrade through the
# same URL, and a real Join (with INVITE_CODE) that receives a Welcome and a binary Snapshot.
# INVITE_CODE comes from the environment or ./.env. The join check runs with the host's Node (>= 22)
# if there is one, otherwise inside the container (`docker compose exec`). Exit code 0 = all passed.
set -euo pipefail

cd "$(dirname "$0")/.."

env_value() { # env_value NAME: from the environment, else from ./.env
  local v="${!1:-}"
  if [[ -z "$v" && -f .env ]]; then
    v="$(grep -E "^$1=" .env | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
  fi
  printf '%s' "$v"
}

PORT="$(env_value PORT)"
PORT="${PORT:-8080}"
BASE="${1:-http://127.0.0.1:$PORT}"
BASE="${BASE%/}"
INVITE_CODE="$(env_value INVITE_CODE)"
PROTOCOL_VERSION="$(grep -oE 'PROTOCOL_VERSION = [0-9]+' packages/shared/src/protocol/types.ts | grep -oE '[0-9]+$')"

pass=0
fail=0
ok() { echo "  ok    $*"; pass=$((pass + 1)); }
bad() { echo "  FAIL  $*"; fail=$((fail + 1)); }

echo "Smoke test: $BASE (protocol v$PROTOCOL_VERSION)"

# 1. Health
if body="$(curl -fsS --max-time 5 "$BASE/healthz")"; then
  ok "/healthz -> $body"
else
  bad "/healthz unreachable (is the container up? docker compose ps)"
fi

# 2. Page and its JS entry bundle
if page="$(curl -fsS --max-time 10 "$BASE/")"; then
  entry="$(printf '%s' "$page" | grep -oE 'src="/assets/[^"]+\.js"' | head -n 1 | cut -d'"' -f2 || true)"
  if [[ -n "$entry" ]]; then
    ok "/ -> index.html (entry $entry)"
    type="$(curl -fsS --max-time 10 -o /dev/null -w '%{content_type}' "$BASE$entry" || true)"
    if [[ "$type" == text/javascript* ]]; then ok "$entry -> $type"; else bad "$entry -> '${type:-no response}'"; fi
  else
    bad "/ has no /assets/*.js entry script"
  fi
else
  bad "/ unreachable"
fi

# 3. One art asset (textures ship in apps/client/dist/assets via public/)
if manifest="$(curl -fsS --max-time 10 "$BASE/assets/manifest.json")"; then
  tex="$(printf '%s' "$manifest" | grep -oE '[A-Za-z0-9_./-]+\.ktx2' | head -n 1 || true)"
  if [[ -n "$tex" ]]; then
    [[ "$tex" == /* ]] || tex="/assets/$tex"
    read -r code type size < <(curl -sS --max-time 20 -o /dev/null -w '%{http_code} %{content_type} %{size_download}\n' "$BASE$tex" || echo "000 - 0")
    if [[ "$code" == 200 && "$size" -gt 0 ]]; then ok "$tex -> $type, $size bytes"; else bad "$tex -> HTTP $code"; fi
  else
    bad "/assets/manifest.json lists no .ktx2 texture"
  fi
else
  bad "/assets/manifest.json missing (assets not in the image?)"
fi

# 4. WebSocket upgrade through the same URL (catches proxies that drop Upgrade/Connection headers)
upgrade="$(curl -sS --http1.1 --max-time 3 -o /dev/null -w '%{http_code}' \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
  -H 'Sec-WebSocket-Key: c21va2UtdGVzdC1rZXkxMg==' "$BASE/ws" 2>/dev/null || true)"
if [[ "$upgrade" == 101* ]]; then ok "/ws upgrade -> 101"; else bad "/ws upgrade -> ${upgrade:-no response} (expected 101; check the proxy's WebSocket settings)"; fi

# 5. Join and receive a snapshot
JOIN_JS='
const url = process.env.SMOKE_WS_URL;
const code = process.env.SMOKE_CODE ?? process.env.INVITE_CODE ?? "";
const version = Number(process.env.SMOKE_PROTOCOL_VERSION);
const done = (ok, msg) => { console.log(msg); process.exit(ok ? 0 : 1); };
setTimeout(() => done(false, "no snapshot within 8 s"), 8000);
const ws = new WebSocket(url);
ws.binaryType = "arraybuffer";
let welcome = null;
ws.onopen = () => ws.send(JSON.stringify({ t: "join", protocolVersion: version, nickname: "smoke", inviteCode: code }));
ws.onmessage = (e) => {
  if (typeof e.data === "string") {
    const m = JSON.parse(e.data);
    if (m.t === "welcome") welcome = m;
    if (m.t === "joinRejected") done(false, "join rejected: " + m.reason);
  } else if (new Uint8Array(e.data)[0] === 3 && welcome) {
    ws.close(1000, "smoke");
    done(true, "joined as player " + welcome.playerId + " (phase " + welcome.lobby.phase + ", map " + welcome.lobby.settings.map + "), got a " + e.data.byteLength + " B snapshot");
  }
};
ws.onerror = () => {};
ws.onclose = (e) => done(false, "socket closed: " + e.code + " " + e.reason);
'
ws_base="${BASE/#http/ws}"
node_major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [[ "$node_major" -ge 22 ]]; then
  if [[ -z "$INVITE_CODE" ]]; then
    bad "join: INVITE_CODE not set (environment or .env)"
  elif out="$(SMOKE_WS_URL="$ws_base/ws" SMOKE_CODE="$INVITE_CODE" SMOKE_PROTOCOL_VERSION="$PROTOCOL_VERSION" node -e "$JOIN_JS" 2>&1)"; then
    ok "join: $out"
  else
    bad "join: $out"
  fi
elif command -v docker >/dev/null && [[ -n "$(docker compose ps -q game 2>/dev/null)" ]]; then
  # No Node >= 22 on the host: join from inside the container (it has INVITE_CODE in its env).
  if out="$(docker compose exec -T -e SMOKE_WS_URL="ws://127.0.0.1:$PORT/ws" -e SMOKE_PROTOCOL_VERSION="$PROTOCOL_VERSION" \
    game node -e "$JOIN_JS" 2>&1)"; then
    ok "join (inside the container): $out"
  else
    bad "join (inside the container): $out"
  fi
else
  bad "join: needs Node >= 22 on the host, or the 'game' container running"
fi

echo "$pass passed, $fail failed"
[[ "$fail" -eq 0 ]]
