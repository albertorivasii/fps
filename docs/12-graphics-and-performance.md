# 12 — Graphics and performance

**Status: decided (D29). Budgets are proposed.** The game aims for a realistic look through PBR materials and good textures rather than expensive effects. It uses one shadow-casting sun, image-based lighting from an HDRI, compressed textures, and simple geometry. The target is 60+ fps on integrated laptop GPUs at 1080p on Medium.

## Rendering approach
- Three.js `MeshStandardMaterial` (PBR) with albedo, normal, and ORM (occlusion/roughness/metal) texture maps.
- **Lighting:** one directional sun with a single shadow map, fitted tightly to the map bounds, plus a hemisphere or HDRI environment map for ambient and reflections. No dynamic point lights in v1 except brief muzzle flashes, which are sprites plus a short light only on High.
- **Textures:** KTX2 (Basis Universal) for GPU compression, tiling 2K materials, and triplanar or box UVs auto-generated for brushes.
- **Geometry:** greybox brushes are merged per material into a few large meshes, which keeps draw calls low. Props are instanced.
- Distance fog per map to hide the skybox seam and suit each mood.
- Optional post-processing (High only): SMAA, light bloom, and SSAO at half resolution.

## Presets

| | Low | Medium (default) | High |
|---|---|---|---|
| Render scale | 0.75 | 1.0 | 1.0 (devicePixelRatio up to 2) |
| Shadow map | off / 1024 | 2048 | 4096 |
| Texture size | 1K | 2K | 2K |
| Post (SMAA, bloom, SSAO) | none | SMAA | all |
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
- **Character:** one rigged humanoid soldier with animations: idle, run, sprint, crouch walk, jump, climb, aim offset, and death. Retargeted Mixamo animations are fine for a private game (check the terms before any public release). Players are told apart by a colored armband or helmet and a nameplate.
- **Weapons:** CC0 or CC-BY models (e.g. Sketchfab or Poly Haven). Each gun has a viewmodel and a world model.
- **Placeholder art is fine through M5.** Capsules and boxes until the art pass.
- Assets live in plain git, no LFS (D95). Commit the final set once and never re-commit regenerated binaries.
- Every third-party asset goes in `CREDITS.md` with its source URL and license.

## Client requirements
Desktop Chrome, Edge, Firefox, or Safari with WebGL2 and Pointer Lock. If WebGL2 isn't available, show a clear "unsupported browser" message.
