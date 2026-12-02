import { defineConfig } from 'vite';

const SERVER = process.env.GAME_SERVER_URL ?? 'http://localhost:8080';

export default defineConfig({
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/ws': { target: SERVER, ws: true },
      '/healthz': { target: SERVER },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    // three + rapier (wasm inlined) are large by nature.
    chunkSizeWarningLimit: 3000,
  },
});
