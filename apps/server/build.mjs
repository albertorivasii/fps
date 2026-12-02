// Bundles the server (and @game/shared, ws, rapier) into one ESM file: apps/server/dist/index.js.
// The output has no runtime dependency on node_modules.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));

await build({
  entryPoints: [path.join(here, 'src/index.ts')],
  outfile: path.join(here, 'dist/index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  // ws optionally requires these native addons inside try/catch; leave them out.
  external: ['bufferutil', 'utf-8-validate'],
  // CommonJS deps (ws) call require() on node builtins; give the ESM bundle a real require.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  logLevel: 'info',
});
