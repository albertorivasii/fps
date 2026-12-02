# CLAUDE.md

Browser FPS (TypeScript + Three.js + Node, in a pnpm monorepo). Design docs live in `docs/`.

Before doing anything, read `docs/README.md`, then `docs/decisions.md`, then `docs/workstreams.md`, then the docs your track lists.

- Only edit the paths your track owns (see `docs/workstreams.md`). Put requests for changes elsewhere under "Cross-track requests" in that file.
- `packages/shared` is the contract. It has no I/O, and all tuning numbers live in `packages/shared/src/config`.
- The server is authoritative. Clients send inputs only.
- No audio in v1. Don't add sound code or sound assets.
- If something is undecided, use the recommended default in `docs/15-open-questions.md`.
- When you make a new decision, add a row to `docs/decisions.md`. Update docs in the same commit as code that changes them.

## Commands
pnpm 9 via corepack (`corepack enable`, or prefix with `corepack pnpm`).
- `pnpm dev`: Vite client on :5173 (proxies `/ws` and `/healthz` to :8080) + server with `tsx watch` on :8080
- `pnpm build`: client → `apps/client/dist`, server → `apps/server/dist/index.js` (single ESM bundle, shared inlined)
- `pnpm start`: `node apps/server/dist/index.js` (serves the client from `CLIENT_DIST` or `apps/client/dist`, `/healthz`, WS on `/ws`)
- `pnpm test` (Vitest, all packages), `pnpm typecheck`, `pnpm lint` (ESLint + Prettier check), `pnpm format`

## Contracts (in `packages/shared/src`)
`config/` (all tuning numbers), `protocol/` (message types + codec), `maps/schema.ts` + `maps/index.ts` (registry), `sim/types.ts` (PlayerState, WeaponState, InputCmd), `math/rng.ts` (`hash(playerId, shotIndex)`). `GameMode` lives in `apps/server/src/match/`.
