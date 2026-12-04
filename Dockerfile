# syntax=docker/dockerfile:1
#
# Browser FPS: one container that serves the static client and the
# authoritative WebSocket server on a single port (see docs/05-deployment.md).
#
#   docker build -t game .
#   docker run --rm -p 8080:8080 -e INVITE_CODE=secret game

ARG NODE_IMAGE=node:22-slim

# ---------------------------------------------------------------------------
# Stage 1: build
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=true

# pnpm version comes from "packageManager" in the root package.json.
RUN corepack enable

WORKDIR /repo

# 1) Only the lockfile + workspace manifest + root package.json, so the
#    dependency download layer is cached until the lockfile changes.
#    (.npmrc* is a glob so the build works whether or not .npmrc exists.)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc* ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm fetch

# 2) Full source, then an offline install from the fetched store.
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile --offline

# 3) Build: apps/client/dist/ (static) and apps/server/dist/index.js (bundle).
RUN pnpm build \
 && test -f apps/server/dist/index.js \
 && test -f apps/client/dist/index.html

# 4) Production-only node_modules for the server (externals such as ws or
#    @dimforge/rapier3d-compat). Workspace deps (@game/shared) are copied in
#    as real files, so no symlinks point outside the deploy dir. If the bundle
#    is fully self-contained this just yields an (almost) empty node_modules.
#    dist/ is copied explicitly afterwards so a "files" field in the server's
#    package.json can't drop it.
#    --prefer-offline, not --offline: deploy re-resolves and needs registry
#    metadata, which the store cache mount does not hold.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm --filter @game/server deploy --prod --prefer-offline /out/server && \
    rm -rf /out/server/dist && \
    cp -R apps/server/dist /out/server/dist && \
    mkdir -p /out/server/node_modules

# ---------------------------------------------------------------------------
# Stage 2: runtime
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime

ENV NODE_ENV=production \
    PORT=8080 \
    CLIENT_DIST=/app/apps/client/dist

# Same layout as the repo, so `node apps/server/dist/index.js` from /app works
# and Node resolves externals from /app/apps/server/node_modules.
WORKDIR /app

COPY --from=build --chown=node:node /out/server/package.json  ./apps/server/package.json
COPY --from=build --chown=node:node /out/server/node_modules  ./apps/server/node_modules
COPY --from=build --chown=node:node /out/server/dist          ./apps/server/dist
COPY --from=build --chown=node:node /repo/apps/client/dist    ./apps/client/dist

# Non-root: the official node image ships a "node" user (uid 1000).
USER node

EXPOSE 8080

# Uses Node's built-in fetch, so no curl/wget is needed in the slim image.
# 127.0.0.1 rather than localhost avoids an IPv6 (::1) miss if the server
# only listens on IPv4.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "apps/server/dist/index.js"]
