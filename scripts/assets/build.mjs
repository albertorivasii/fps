// Converts the downloaded sources in .cache/ into runtime assets in apps/client/public/assets/ and
// regenerates CREDITS.md. Run `node fetch.mjs` first.
// Usage: node build.mjs [--only=textures|env|models] [--names=a,b]
//
// Output layout and naming convention (see README.md):
//   textures/<material>/<material>_<1k|2k>_<albedo|normal|orm>.ktx2
//   env/<name>_1k.hdr              image-based lighting (PMREM source)
//   env/<name>_sky_2k.ktx2         sky backdrop (equirectangular, sRGB)
//   models/characters/<name>.glb   meshopt-compressed, meters, facing -z, feet at y=0
//   models/weapons/<name>.glb      meshopt-compressed, meters, muzzle toward -z, grip at the origin
//   manifest.json                  everything above, with byte sizes and per-asset metadata
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, getBounds, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const cache = path.join(here, '.cache');
const out = path.join(repo, 'apps/client/public/assets');
const sources = JSON.parse(fs.readFileSync(path.join(here, 'sources.json'), 'utf8'));
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
// --names=a,b builds just those assets, so adding a set doesn't rewrite the binaries already in git (D95).
const names = process.argv
  .find((a) => a.startsWith('--names='))
  ?.slice(8)
  .split(',');
const wanted = (name) => !names || names.includes(name);
const SIZES = { '2k': 2048, '1k': 1024 };

const manifestFile = path.join(out, 'manifest.json');
const manifest = fs.existsSync(manifestFile)
  ? JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
  : { materials: {}, env: {}, models: {} };

const rel = (f) => path.relative(out, f).split(path.sep).join('/');
function write(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  return { path: rel(file), bytes: buf.length };
}

// ------------------------------------------------------------------------------------------------
// Textures
// ------------------------------------------------------------------------------------------------

const rawDecoder = async (buffer) => {
  const { data, info } = await sharp(buffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};

/**
 * Everything is ETC1S (small; transcodes to BC/ETC/ASTC on every GPU). Normals use basisu's normal-map
 * tuning (linear, separate channel clustering) at a higher quality level. UASTC normals looked a little
 * cleaner but were ~4x larger (38 MB of 51 MB for the 8 sets), well past the 25 MB map budget.
 */
async function ktx2(png, kind) {
  // three uploads KTX2 with flipY = false; flipping here makes them behave like ordinary textures
  // (equirect sky right side up, NormalGL green pointing the right way).
  const common = {
    generateMipmap: true,
    imageDecoder: rawDecoder,
    isKTX2File: true,
    isYFlip: true,
  };
  if (kind === 'normal') {
    return encodeToKTX2(png, {
      ...common,
      isUASTC: false,
      qualityLevel: 255,
      compressionLevel: 2,
      isNormalMap: true,
      isPerceptual: false,
      isSetKTX2SRGBTransferFunc: false,
    });
  }
  const srgb = kind === 'albedo' || kind === 'sky';
  return encodeToKTX2(png, {
    ...common,
    isUASTC: false,
    qualityLevel: 160,
    compressionLevel: 2,
    isPerceptual: srgb,
    isSetKTX2SRGBTransferFunc: srgb,
  });
}

function findMap(dir, suffix) {
  const f = fs.readdirSync(dir).find((n) => n.endsWith(`_${suffix}.jpg`));
  return f ? path.join(dir, f) : null;
}

async function grey(file, size) {
  return sharp(file).resize(size, size).greyscale().raw().toBuffer();
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

async function buildMaterial(name, src) {
  const dir = path.join(cache, 'materials', name, 'src');
  const color = findMap(dir, 'Color');
  const normal = findMap(dir, 'NormalGL');
  const rough = findMap(dir, 'Roughness');
  if (!color || !normal || !rough)
    throw new Error(`${name}: missing Color/NormalGL/Roughness in ${dir}`);
  const ao = findMap(dir, 'AmbientOcclusion');
  const metal = findMap(dir, 'Metalness');
  // `opaque`: a see-through set (grating) is baked solid, its holes as rough black non-metal, so it needs
  // no alpha test or blending.
  const opacity = src.opaque ? findMap(dir, 'Opacity') : null;
  if (src.opaque && !opacity) throw new Error(`${name}: "opaque" needs an Opacity map in ${dir}`);
  const entry = { source: src.id, files: {} };

  for (const [res, size] of Object.entries(SIZES)) {
    const n = size * size;
    const mask = opacity ? await grey(opacity, size) : null;
    // Albedo (optionally multiplied by a tint, e.g. canvas).
    let albedo = sharp(color).resize(size, size).removeAlpha();
    if (src.tint) {
      const [r, g, b] = hexToRgb(src.tint);
      albedo = albedo.linear([r / 255, g / 255, b / 255], [0, 0, 0]);
    }
    if (src.neutral) {
      // `neutral`: grey albedo scaled to this mean brightness (0..1), so one set can be tinted to any
      // paint colour at runtime (`tint` in TEXTURED) while keeping its dirt and wear.
      const { channels } = await sharp(color).resize(size, size).greyscale().stats();
      albedo = albedo
        .greyscale()
        .linear((src.neutral * 255) / channels[0].mean, 0)
        .toColourspace('srgb');
    }
    if (mask) {
      const rgb = await albedo.raw().toBuffer();
      for (let i = 0; i < n; i++)
        for (let c = 0; c < 3; c++) rgb[i * 3 + c] = (rgb[i * 3 + c] * mask[i]) / 255;
      albedo = sharp(rgb, { raw: { width: size, height: size, channels: 3 } });
    }
    const albedoPng = await albedo.png().toBuffer();
    const normalPng = await sharp(normal).resize(size, size).removeAlpha().png().toBuffer();
    // ORM: R = ambient occlusion (white if none), G = roughness, B = metalness (black if none).
    const r = ao ? await grey(ao, size) : Buffer.alloc(n, 255);
    const g = await grey(rough, size);
    const b = metal ? await grey(metal, size) : Buffer.alloc(n, 0);
    const orm = Buffer.alloc(n * 3);
    for (let i = 0; i < n; i++) {
      const o = mask ? mask[i] / 255 : 1;
      orm[i * 3] = r[i] * o;
      orm[i * 3 + 1] = g[i] * o + 255 * (1 - o);
      orm[i * 3 + 2] = b[i] * o;
    }
    const ormPng = await sharp(orm, { raw: { width: size, height: size, channels: 3 } })
      .png()
      .toBuffer();

    const base = path.join(out, 'textures', name, `${name}_${res}`);
    entry.files[res] = {
      albedo: write(`${base}_albedo.ktx2`, await ktx2(albedoPng, 'albedo')),
      normal: write(`${base}_normal.ktx2`, await ktx2(normalPng, 'normal')),
      orm: write(`${base}_orm.ktx2`, await ktx2(ormPng, 'orm')),
    };
  }
  entry.hasAo = !!ao;
  entry.hasMetalness = !!metal;
  manifest.materials[name] = entry;
  const kb = (res) => Object.values(entry.files[res]).reduce((s, f) => s + f.bytes, 0) / 1024;
  console.log(`material ${name}: 2k ${kb('2k').toFixed(0)} KB, 1k ${kb('1k').toFixed(0)} KB`);
}

// ------------------------------------------------------------------------------------------------
// Environment (HDRI + sky backdrop)
// ------------------------------------------------------------------------------------------------

/** Minimal Radiance .hdr (RGBE) reader: returns linear RGB floats, row 0 = top. */
function readHdr(buf) {
  let pos = 0;
  const line = () => {
    let s = '';
    while (buf[pos] !== 0x0a) s += String.fromCharCode(buf[pos++]);
    pos++;
    return s;
  };
  while (line() !== ''); // header lines up to the blank line
  const [, hSign, h, , w] = /([-+])Y (\d+) ([-+])X (\d+)/.exec(line());
  const width = +w,
    height = +h;
  if (hSign !== '-') throw new Error('unsupported HDR orientation');
  const rgb = new Float32Array(width * height * 3);
  const scan = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (buf[pos] === 2 && buf[pos + 1] === 2 && (buf[pos + 2] & 0x80) === 0) {
      pos += 4; // new RLE scanline header
      for (let c = 0; c < 4; c++) {
        let x = 0;
        while (x < width) {
          let count = buf[pos++];
          if (count > 128) {
            count -= 128;
            const v = buf[pos++];
            for (let i = 0; i < count; i++) scan[x++ * 4 + c] = v;
          } else {
            for (let i = 0; i < count; i++) scan[x++ * 4 + c] = buf[pos++];
          }
        }
      }
    } else {
      for (let x = 0; x < width * 4; x++) scan[x] = buf[pos++];
    }
    for (let x = 0; x < width; x++) {
      const e = scan[x * 4 + 3];
      const f = e ? Math.pow(2, e - 136) : 0;
      const o = (y * width + x) * 3;
      rgb[o] = scan[x * 4] * f;
      rgb[o + 1] = scan[x * 4 + 1] * f;
      rgb[o + 2] = scan[x * 4 + 2] * f;
    }
  }
  return { width, height, rgb };
}

/**
 * Direction of the sun in an equirectangular HDRI: the luminance-weighted centroid of the brightest
 * pixels, as a unit vector in three.js's equirect convention (u = atan2(z, x) / 2pi + 0.5,
 * v = asin(y) / pi + 0.5, image row 0 = top).
 */
function findSun({ width, height, rgb }) {
  let max = 0;
  const lum = new Float32Array(width * height);
  for (let i = 0; i < lum.length; i++) {
    lum[i] = 0.2126 * rgb[i * 3] + 0.7152 * rgb[i * 3 + 1] + 0.0722 * rgb[i * 3 + 2];
    if (lum[i] > max) max = lum[i];
  }
  const sum = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const L = lum[y * width + x];
      if (L < max * 0.5) continue;
      const u = (x + 0.5) / width;
      const v = 1 - (y + 0.5) / height;
      const phi = (u - 0.5) * 2 * Math.PI;
      const lat = (v - 0.5) * Math.PI;
      sum[0] += L * Math.cos(lat) * Math.cos(phi);
      sum[1] += L * Math.sin(lat);
      sum[2] += L * Math.cos(lat) * Math.sin(phi);
    }
  }
  const len = Math.hypot(...sum);
  return sum.map((c) => +(c / len).toFixed(4));
}

async function buildEnv(name, src) {
  const dir = path.join(cache, 'hdris', name);
  const hdrFile = path.join(dir, `${src.id}_1k.hdr`);
  const hdr = fs.readFileSync(hdrFile);
  const sunDir = findSun(readHdr(hdr));
  const ibl = write(path.join(out, 'env', `${name}_1k.hdr`), hdr);
  const skyPng = await sharp(path.join(dir, `${src.id}_tonemapped.jpg`))
    .resize(2048, 1024)
    .removeAlpha()
    .png()
    .toBuffer();
  const sky = write(path.join(out, 'env', `${name}_sky_2k.ktx2`), await ktx2(skyPng, 'sky'));
  manifest.env[name] = { source: src.id, ibl, sky, sunDir };
  console.log(
    `env ${name}: ibl ${(ibl.bytes / 1024).toFixed(0)} KB, sky ${(sky.bytes / 1024).toFixed(0)} KB, sun ${sunDir}`,
  );
}

// ------------------------------------------------------------------------------------------------
// Models
// ------------------------------------------------------------------------------------------------

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

/** Wraps a scene's children in one root node with the given rotation (quaternion) and scale. */
function rewrap(doc, rotation, scale, translation = [0, 0, 0]) {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const root = doc
    .createNode('Root')
    .setRotation(rotation)
    .setScale([scale, scale, scale])
    .setTranslation(translation);
  for (const child of scene.listChildren()) {
    scene.removeChild(child);
    root.addChild(child);
  }
  scene.addChild(root);
  return scene;
}

const Y180 = [0, 1, 0, 0];
const Y90 = [0, Math.SQRT1_2, 0, Math.SQRT1_2]; // +x -> -z

async function buildModel(name, m) {
  await MeshoptEncoder.ready;
  const doc = await io.read(path.join(cache, 'models', name, 'source.glb'));
  const root = doc.getRoot();
  const scene0 = root.getDefaultScene() ?? root.listScenes()[0];
  const b0 = getBounds(scene0);
  const size0 = b0.max.map((v, i) => v - b0.min[i]);
  let meta;
  if (m.kind === 'character') {
    // Quaternius characters face +z with feet at y=0: turn to face -z and scale to the player height.
    const s = m.heightM / size0[1];
    rewrap(doc, Y180, s, [0, -b0.min[1] * s, 0]);
    meta = {
      kind: m.kind,
      heightM: m.heightM,
      animations: root.listAnimations().map((a) => a.getName().replace(/^.*\|/, '')),
    };
    for (const a of root.listAnimations()) a.setName(a.getName().replace(/^.*\|/, ''));
  } else {
    // Quaternius guns lie along +x (muzzle at +x) with the grip near the origin: point them down -z.
    const s = m.lengthM / size0[0];
    rewrap(doc, Y90, s);
    meta = { kind: m.kind, lengthM: m.lengthM };
  }
  // Bounds before quantization: meshopt stores skinned positions in a quantized space, so bounds read
  // afterwards are meaningless for the character.
  const b = getBounds(root.getDefaultScene() ?? root.listScenes()[0]);
  await doc.transform(
    dedup(),
    prune(),
    weld(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true);
  meta.bounds = { min: b.min.map((v) => +v.toFixed(3)), max: b.max.map((v) => +v.toFixed(3)) };
  let tris = 0;
  for (const mesh of root.listMeshes())
    for (const p of mesh.listPrimitives())
      tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  meta.triangles = Math.round(tris);
  meta.materials = root.listMaterials().length;
  const dirName = m.kind === 'character' ? 'characters' : 'weapons';
  const file = write(
    path.join(out, 'models', dirName, `${name}.glb`),
    Buffer.from(await io.writeBinary(doc)),
  );
  manifest.models[name] = { ...meta, file };
  console.log(
    `model ${name}: ${(file.bytes / 1024).toFixed(0)} KB, ${meta.triangles} tris, ${meta.materials} materials, bounds ${JSON.stringify(meta.bounds)}`,
  );
}

// ------------------------------------------------------------------------------------------------
// Transcoder, credits
// ------------------------------------------------------------------------------------------------

function writeCredits() {
  const rows = [];
  const metaOf = (kind, name) =>
    JSON.parse(fs.readFileSync(path.join(cache, kind, name, 'meta.json'), 'utf8'));
  for (const name of Object.keys(sources.materials)) {
    const m = metaOf('materials', name);
    rows.push(
      `| Texture \`${name}\` | ${m.title} (${m.id}) | ${m.author} | [link](${m.page}) | ${m.license} |`,
    );
  }
  for (const name of Object.keys(sources.hdris)) {
    const m = metaOf('hdris', name);
    rows.push(
      `| HDRI \`${name}\` | ${m.title} (${m.id}) | ${m.author} | [link](${m.page}) | ${m.license} |`,
    );
  }
  for (const name of Object.keys(sources.models)) {
    const m = metaOf('models', name);
    rows.push(
      `| Model \`${name}\` | ${m.title} | ${m.author} | [link](${m.page}) | ${m.license} |`,
    );
  }
  const text = `# Credits

Third-party assets used by the game. Generated by \`scripts/assets/build.mjs\` from \`scripts/assets/sources.json\`; edit those, not this file.

| Asset | Source asset | Author | Source | License |
|---|---|---|---|---|
${rows.join('\n')}

## Libraries
The KTX2 textures are decoded by the [Basis Universal](https://github.com/BinomialLLC/basis_universal) transcoder (Apache-2.0) that ships with three.js (MIT); Vite bundles it from \`node_modules/three\`.

CC0 1.0 needs no attribution. It is listed anyway so every asset can be traced to its source.
`;
  fs.writeFileSync(path.join(repo, 'CREDITS.md'), text);
}

// ------------------------------------------------------------------------------------------------

if (!only || only === 'textures')
  for (const [n, s] of Object.entries(sources.materials)) if (wanted(n)) await buildMaterial(n, s);
if (!only || only === 'env')
  for (const [n, s] of Object.entries(sources.hdris)) if (wanted(n)) await buildEnv(n, s);
if (!only || only === 'models')
  for (const [n, m] of Object.entries(sources.models)) if (wanted(n)) await buildModel(n, m);
writeCredits();
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
console.log('build done');
