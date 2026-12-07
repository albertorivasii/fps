# CLAUDE.md

Browser FPS (TypeScript + Three.js + Node, in a pnpm monorepo). Design docs live in `docs/`.

Before doing anything, read `docs/README.md`, then `docs/decisions.md`, then `docs/workstreams.md`, then the docs your track lists.

- Only edit the paths your track owns (see `docs/workstreams.md`). Put requests for changes elsewhere under "Cross-track requests" in that file.
- `packages/shared` is the contract. It has no I/O, and all tuning numbers live in `packages/shared/src/config`.
- The server is authoritative. Clients send inputs only.
- **CPU budget (shared machine):** headless Chrome renders WebGL in software (SwiftShader) and costs about 4–5 cores per tab. Only ONE headless-browser session may run across all agents at a time; ask the manager (`game-manager`) for the slot. Use `preset=low` and a 640x360 window, take your screenshots, then kill Chrome immediately. Prefer Node tests (fake clients, sim, codec) over browsers. Kill any dev or game server you started when you're done. Run heavy builds (textures) with `nice -n 10` and 1–2 workers.
- Audio exists since D149–D150: sound effects are synthesized in code in `apps/client/src/audio/`. Voice chat was removed (D154); text chat is in `apps/client/src/ui/chat.ts`. Don't add sound asset files without a CC0 source and a `CREDITS.md` entry.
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
