// Downloads every source asset in sources.json into .cache/ (gitignored) and checks its license.
// Re-running skips anything already downloaded. Usage: node fetch.mjs [--names=a,b]
// With --names only those assets' files are downloaded; the credit metadata is still written for all.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cache = path.join(here, '.cache');
const sources = JSON.parse(fs.readFileSync(path.join(here, 'sources.json'), 'utf8'));
// Generic client name: no project or personal details go to third-party servers.
const UA = { 'User-Agent': 'asset-pipeline/1.0' };
const names = process.argv
  .find((a) => a.startsWith('--names='))
  ?.slice(8)
  .split(',');
const wanted = (name) => !names || names.includes(name);

async function get(url, as = 'buffer') {
  const res = await fetch(url, { headers: UA, redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  if (as === 'json') return res.json();
  if (as === 'text') return res.text();
  return Buffer.from(await res.arrayBuffer());
}

async function download(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const buf = await get(url);
  fs.writeFileSync(file, buf);
  return true;
}

function writeMeta(dir, meta) {
  // Trailing newline: Prettier checks this folder too (it doesn't read nested .gitignore files).
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
}

async function fetchAmbientCg(name, { id }) {
  const dir = path.join(cache, 'materials', name);
  const api = `https://ambientcg.com/api/v2/full_json?id=${encodeURIComponent(id)}&include=downloadData`;
  const data = await get(api, 'json');
  const asset = data.foundAssets?.[0];
  if (!asset) throw new Error(`ambientCG: no asset ${id}`);
  const downloads = Object.values(asset.downloadFolders.default.downloadFiletypeCategories).flatMap(
    (c) => c.downloads,
  );
  const zip = downloads.find((d) => d.attribute === '2K-JPG');
  if (!zip) throw new Error(`ambientCG: ${id} has no 2K-JPG download`);
  const zipFile = path.join(dir, `${id}_2K-JPG.zip`);
  if (wanted(name) && (await download(zip.downloadLink, zipFile))) {
    // unzip (macOS/Linux, or Git Bash on Windows); extracts only the image files into the asset's folder.
    execFileSync('unzip', ['-o', '-q', zipFile, '*.jpg', '-d', path.join(dir, 'src')]);
  }
  fs.mkdirSync(dir, { recursive: true });
  writeMeta(dir, {
    name,
    id,
    title: asset.displayName,
    page: `https://ambientcg.com/view?id=${id}`,
    author: 'ambientCG (Lennart Demes)',
    // ambientCG publishes every asset under CC0 1.0 (https://docs.ambientcg.com/license/).
    license: 'CC0 1.0',
  });
  console.log(`material ${name} <- ambientCG ${id}`);
}

async function fetchPolyHaven(name, { id }) {
  const dir = path.join(cache, 'hdris', name);
  const info = await get(`https://api.polyhaven.com/info/${id}`, 'json');
  const files = await get(`https://api.polyhaven.com/files/${id}`, 'json');
  if (wanted(name)) {
    await download(files.hdri['1k'].hdr.url, path.join(dir, `${id}_1k.hdr`));
    await download(files.tonemapped.url, path.join(dir, `${id}_tonemapped.jpg`));
  }
  fs.mkdirSync(dir, { recursive: true });
  writeMeta(dir, {
    name,
    id,
    title: info.name,
    page: `https://polyhaven.com/a/${id}`,
    author: Object.keys(info.authors ?? {}).join(', '),
    // Poly Haven publishes every asset under CC0 1.0 (https://polyhaven.com/license).
    license: 'CC0 1.0',
  });
  console.log(`hdri ${name} <- Poly Haven ${id}`);
}

async function fetchModel(name, m) {
  const dir = path.join(cache, 'models', name);
  // The model page states the license; refuse anything that isn't CC0.
  const page = await get(m.page, 'text');
  const licence = /"Licence":"([^"]+)"/.exec(page)?.[1];
  if (licence !== 'CC0 1.0')
    throw new Error(`${name}: expected CC0 1.0 on ${m.page}, found ${licence}`);
  if (wanted(name)) await download(m.url, path.join(dir, 'source.glb'));
  fs.mkdirSync(dir, { recursive: true });
  writeMeta(dir, { name, title: m.title, page: m.page, author: m.author, license: licence });
  console.log(`model ${name} <- ${m.page} (${licence})`);
}

for (const [name, m] of Object.entries(sources.materials)) {
  if (m.source !== 'ambientcg') throw new Error(`unknown material source ${m.source}`);
  await fetchAmbientCg(name, m);
}
for (const [name, h] of Object.entries(sources.hdris)) {
  if (h.source !== 'polyhaven') throw new Error(`unknown hdri source ${h.source}`);
  await fetchPolyHaven(name, h);
}
for (const [name, m] of Object.entries(sources.models)) await fetchModel(name, m);
console.log('fetch done');
