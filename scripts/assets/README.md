# Asset pipeline (track I)

Turns CC0 source assets into the runtime files in `apps/client/public/assets/` and regenerates `CREDITS.md`.
This folder is a standalone package outside the pnpm workspace, so its heavy tools (sharp, a WASM Basis
encoder) never enter the game's install.

```sh
cd scripts/assets
corepack pnpm install --ignore-workspace
node fetch.mjs                     # downloads into .cache/ (gitignored, ~400 MB) and checks every license is CC0
nice -n 10 node build.mjs          # all outputs (~4 min for textures on one core)
node build.mjs --only=models       # or textures | env
```

Re-run `build.mjs` only when a source or setting changes. Every run rewrites the binaries, and each commit
of them adds a full copy to git history.

## Adding or swapping an asset
1. Add it to `sources.json`. Materials come from ambientCG (by id), HDRIs from Poly Haven (by id), models from
   a poly.pizza page plus its direct `.glb` URL. `fetch.mjs` refuses models whose page doesn't say CC0 1.0.
2. `node fetch.mjs && node build.mjs`.
3. For a new map material, map its name to the set in `TEXTURED` (`apps/client/src/render/materials.ts`).

## Naming convention and formats
| Output | Path | Format |
|---|---|---|
| Material texture | `textures/<material>/<material>_<1k\|2k>_<albedo\|normal\|orm>.ktx2` | KTX2 / Basis ETC1S, mipmapped, Y-flipped |
| Image-based light | `env/<hdri>_1k.hdr` | Radiance HDR (PMREM source) |
| Sky backdrop | `env/<hdri>_sky_2k.ktx2` | KTX2 ETC1S sRGB, 2048×1024 equirect |
| Character | `models/characters/<name>.glb` | glTF, `EXT_meshopt_compression`; meters, faces −z, feet at y = 0 |
| Weapon | `models/weapons/<weapon id>.glb` | glTF, meshopt; meters, muzzle toward −z, grip near the origin |
| Index | `manifest.json` | file paths and byte sizes, HDRI sun direction, model clips, triangles |

- Names are lowercase `snake_case`. Material folders use the map's material names, HDRIs the map's `env.hdri`,
  and weapons the `WeaponId`s.
- `1k` is used by the Low preset, `2k` by Medium and High (`GraphicsPreset.textureSize`).
- ORM packs R = ambient occlusion (white if the set has none), G = roughness, B = metalness (black if none).
- Normals are OpenGL convention (`NormalGL`).
- ETC1S is used everywhere, normals included: UASTC normals were about 4× larger and broke the map budget.
- KTX2 data is stored Y-flipped because three uploads KTX2 with `flipY = false`.
