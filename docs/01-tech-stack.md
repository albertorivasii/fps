# 01 — Tech stack

**Status: proposed (D2).** TypeScript on both client and server. The client renders with Three.js, the authoritative server runs on Node.js, and both use the same Rapier physics build. No Godot.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) everywhere | The same movement and weapon code runs on client and server, which makes prediction match the server |
| Monorepo | pnpm workspaces | Simple. `packages/shared` is imported by both apps |
| Client bundler | Vite | Fast dev server, handles WASM and asset imports |
| Rendering | Three.js (WebGL2) | Mature, small, PBR materials, and loads glTF/KTX2 |
| Physics / collision | `@dimforge/rapier3d-compat` (WASM) | Kinematic character controller (steps, slopes) and fast raycasts. Client and server use the identical version |
| Server runtime | Node.js 22 LTS | Same language as the client. Easily handles 6 players at 60 Hz |
| Transport | `ws` (WebSocket), binary frames | Works through any reverse proxy and TLS. See [03](03-netcode.md) |
| UI (menus/HUD) | Plain DOM + CSS over the canvas (no framework) | HUD changes are cheap. Avoids a React dependency for a handful of screens |
| Tests | Vitest | Unit tests for the sim, protocol codec, damage, and match rules |
| Lint/format | ESLint + Prettier | Keeps parallel agents' code consistent |
| Container | Docker, multi-stage build, `node:22-slim` | See [05](05-deployment.md) |

## Why not Godot

Godot 4 web export works, but it has costs that this project doesn't need to pay:
- A 30–50 MB engine download before anything shows. The goal is "open the URL and play."
- Web export only runs on the Compatibility renderer, and C# doesn't export to web.
- Running the server as headless Godot means a second runtime to containerize.
- AI agents are much more reliable at writing plain TypeScript than editing Godot scenes and resources.

What we give up is a visual level editor. To make up for it, maps are defined as data (JSON brushes) that agents can write and test. See [10-maps.md](10-maps.md).

## Upgrade paths (not v1)
- **WebRTC data channels** (e.g. geckos.io) for UDP-like unreliable snapshots if WebSocket head-of-line blocking hurts over the internet. The protocol layer is transport-agnostic so this can be swapped in later.
- **Blender → glTF** art pass over the greybox brushes.
