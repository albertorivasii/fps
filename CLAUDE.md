# CLAUDE.md

Browser FPS (TypeScript + Three.js + Node, in a pnpm monorepo). Design docs live in `docs/`.

Before doing anything, read `docs/README.md`, then `docs/decisions.md`, then `docs/workstreams.md`, then the docs your track lists.

- Only edit the paths your track owns (see `docs/workstreams.md`). Put requests for changes elsewhere under "Cross-track requests" in that file.
- `packages/shared` is the contract. It has no I/O, and all tuning numbers live in `packages/shared/src/config`.
- The server is authoritative. Clients send inputs only.
- No audio in v1. Don't add sound code or sound assets.
- If something is undecided, use the recommended default in `docs/15-open-questions.md`.
- When you make a new decision, add a row to `docs/decisions.md`. Update docs in the same commit as code that changes them.
