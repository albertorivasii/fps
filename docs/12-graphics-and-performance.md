# 12 — Graphics and performance

**Status: decided (D29). Budgets are proposed.** The game aims for a realistic look through PBR materials and good textures rather than expensive effects. It uses one shadow-casting sun, image-based lighting from an HDRI, compressed textures, and simple geometry. The target is 60+ fps on integrated laptop GPUs at 1080p on Medium.

## Rendering approach
- Three.js `MeshStandardMaterial` (PBR) with albedo, normal, and ORM (occlusion/roughness/metal) texture maps.
- **Lighting:** one directional sun with a single shadow map, fitted tightly to the map bounds, plus a hemisphere or HDRI environment map for ambient and reflections. No dynamic point lights in v1 except brief muzzle flashes, which are sprites plus a short light only on High.
- **Textures:** KTX2 (Basis Universal) for GPU compression, tiling 2K materials, and triplanar or box UVs auto-generated for brushes.
- **Geometry:** greybox brushes are merged per material into a few large meshes, which keeps draw calls low. Props are instanced.
- Distance fog per map to hide the skybox seam and suit each mood.
- **Sky** (`render/environment.ts`): a dome drawn at the far plane, first as a gradient and then with the HDRI backdrop. Its vertex shader uses only the rotation part of the view matrix, so the sky is infinitely far away: it turns with the camera's look and never shifts when the camera moves. The dome mesh stays at the origin and nothing repositions it. Far backdrop props (skylines, mesas) are real geometry and do have parallax.
- Post-processing (D129, `render/post.ts`), Medium and High only: SSAO at half resolution from the scene's own depth (no second scene draw), one composite pass (AO, ACES, per-environment grade, vignette, dither), SMAA, and light bloom on High. Low draws straight to the canvas. Measured on an Apple M5 at 1080p: Medium 2.4 → 2.6–2.9 ms a frame.
- Surface detail (D130, `render/surface.ts`): world-space variation, anti-tiling, weathering streaks, plaster patches and puddles, injected into the map materials' shaders. Shader math plus one extra albedo read; same on every preset.
- Ground scatter (D131, `render/scatter.ts`): pebbles, weeds and litter on open floor, merged into the map meshes. Full detail only (Medium and High).
- Avatars and guns (D133, `render/modelMerge.ts`): each model is merged into one mesh with a palette texture on load, so a player costs 2 draws (body, gun) plus their shadows, and avatars are frustum-culled with a fixed sphere.

## Presets

| | Low | Medium (default) | High |
|---|---|---|---|
| Render scale | 0.75 | 1.0 | 1.0 (devicePixelRatio up to 2) |
| Shadow map | off / 1024 | 2048 | 4096 |
| Texture size | 1K | 2K | 2K |
| Post (SMAA, bloom, SSAO) | none | SMAA + SSAO | all |
| Canvas MSAA | no | no (SMAA instead) | no (SMAA instead) |
| Muzzle flash light | no | no | yes |

## Budgets

| Metric | Budget |
|---|---|
| Frame time on Medium, integrated GPU (Intel Iris Xe / Apple M1) at 1080p | ≤ 16.6 ms |
| Draw calls per frame | ≤ 250 |
| Triangles on screen | ≤ 500k |
| First load before the join screen | ≤ 5 MB |
| Per-map download (cached after the first load) | ≤ 25 MB |
| Player character model | ≤ 15k tris, 1 material |
| Viewmodel (arms + gun) | ≤ 20k tris |
| Server CPU with 6 players | < 10% of 1 vCPU |

## Assets and licenses
- **Textures and HDRIs:** Poly Haven and ambientCG (CC0).
- **Character:** one rigged humanoid soldier with animations: idle, run, sprint, crouch walk, jump, climb, aim offset, and death. Retargeted Mixamo animations are fine for a private game (check the terms before any public release). Players are told apart by a colored armband or helmet and a nameplate. The armband/uniform tint is the player's chosen palette color, unique per player (D148).
- **Weapons:** CC0 or CC-BY models (e.g. Sketchfab or Poly Haven). Each gun has a viewmodel and a world model.
- **Placeholder art is fine through M5.** Capsules and boxes until the art pass.
- Assets live in plain git, no LFS (D95). Commit the final set once and never re-commit regenerated binaries.
- Every third-party asset goes in `CREDITS.md` with its source URL and license.

## Client requirements
Desktop Chrome, Edge, Firefox, or Safari with WebGL2 and Pointer Lock. If WebGL2 isn't available, show a clear "unsupported browser" message.
