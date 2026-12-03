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
of them adds a full copy to git history. To add assets without touching the ones already in git, pass
`--names=a,b` to both scripts: `fetch.mjs` then downloads only those (it still writes the credit metadata
for everything), and `build.mjs` builds only those. On Windows run them from Git Bash (`unzip`, `nice`).

## Adding or swapping an asset
1. Add it to `sources.json`. Materials come from ambientCG (by id), HDRIs from Poly Haven (by id), models from
   a poly.pizza page plus its direct `.glb` URL. `fetch.mjs` refuses models whose page doesn't say CC0 1.0.
2. `node fetch.mjs --names=<new> && nice -n 10 node build.mjs --names=<new>`, then `pnpm format` (the
   manifest is rewritten unformatted).
3. For a new map material, map its name to the set in `TEXTURED` (`apps/client/src/render/materials.ts`) and
   give it a flat fallback in `MATERIAL_SPECS`. Several names can share one set with different `tint`,
   `roughness`, `metalness` and `normalScale` (wet variants, paint colours).
4. For a new environment, add its look (sun colour, fill, IBL level) to `ENV_LOOKS`
   (`apps/client/src/render/environment.ts`) under the same id.

Material options in `sources.json`:
- `tint`: multiplies the albedo at build time.
- `neutral: <0..1>`: albedo becomes grey with this mean brightness, so the set can be tinted to any paint
  colour at runtime (`container`).
- `opaque: true`: bakes the set's Opacity map in. Holes become rough, black, non-metal, so a grating needs no
  alpha test or blending (`steel_grating`).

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
