// Client entry. URL flags:
//   /?debug=map          top-down 2D map view (lanes, spawns, ladders, ruler)
//   /?offline            offline sandbox: shared sim runs locally, no server
//   (none)               sandbox for now, plus a /ws ping to show the server link. TODO(track N): join flow.
// Shared flags: map=<id> (default desert-outpost if registered, else test-box), preset=low|medium|high,
// class=sniper|ar|smg, sim=shared|fallback (force the movement implementation in the sandbox).
import {
  CLASS_IDS,
  DEFAULT_CLASS,
  PING_INTERVAL_MS,
  WS_PATH,
  decodeServerMessage,
  encodePing,
  getMap,
} from '@game/shared';
import type { ClassId, MapData } from '@game/shared';
import { DEFAULT_PRESET, isPresetId } from './render/presets';
import { hasWebGL2 } from './render/webgl';

const params = new URLSearchParams(location.search);
const app = document.getElementById('app')!;
const hud = document.getElementById('hud');

function showError(text: string): void {
  const el = document.createElement('div');
  el.style.cssText =
    'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;color:#e8eef4;' +
    'font:16px system-ui;text-align:center;padding:24px;background:#101418';
  el.textContent = text;
  document.body.appendChild(el);
}

function pickMap(): MapData | null {
  const id = params.get('map');
  if (id) return getMap(id) ?? null;
  return getMap('desert-outpost') ?? getMap('test-box') ?? null;
}

/** M0 connectivity check kept until track N's socket replaces it. */
function pingServer(): () => string {
  let state = 'connecting';
  let ping: number | null = null;
  const connect = () => {
    const ws = new WebSocket(
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${WS_PATH}`,
    );
    ws.binaryType = 'arraybuffer';
    let timer: number | undefined;
    ws.onopen = () => {
      state = 'connected';
      const send = () => ws.send(encodePing(performance.now()));
      send();
      timer = window.setInterval(send, PING_INTERVAL_MS);
    };
    ws.onmessage = (ev: MessageEvent<ArrayBuffer | string>) => {
      const msg = decodeServerMessage(ev.data);
      if (msg.t === 'pong') ping = performance.now() - msg.clientTime;
    };
    ws.onclose = () => {
      state = 'disconnected';
      ping = null;
      window.clearInterval(timer);
      window.setTimeout(connect, 2000);
    };
  };
  connect();
  return () => `server ${state}${ping !== null ? ` ${ping.toFixed(0)} ms` : ''}`;
}

async function main(): Promise<void> {
  const map = pickMap();
  if (!map) {
    showError(`Unknown map "${params.get('map')}".`);
    return;
  }

  if (params.get('debug') === 'map') {
    const { startDebugMap } = await import('./render/debugMap');
    startDebugMap(app, map, hud);
    return;
  }

  if (!hasWebGL2()) {
    showError(
      'Your browser does not support WebGL2. Please use a recent desktop Chrome, Edge, Firefox, or Safari.',
    );
    return;
  }

  const presetParam = params.get('preset');
  const clsParam = params.get('class');
  const simParam = params.get('sim');
  // Lazy: three.js and the Rapier WASM stay out of the first-load chunk (doc 12: <= 5 MB before join).
  const { startSandbox } = await import('./render/sandbox/sandbox');
  await startSandbox({
    container: app,
    hud,
    map,
    preset: isPresetId(presetParam) ? presetParam : DEFAULT_PRESET,
    cls: (CLASS_IDS as readonly string[]).includes(clsParam ?? '')
      ? (clsParam as ClassId)
      : DEFAULT_CLASS,
    forceSim: simParam === 'shared' || simParam === 'fallback' ? simParam : undefined,
    status: params.has('offline') ? undefined : pingServer(),
  });
}

main().catch((err) => {
  console.error(err);
  showError(`Failed to start: ${err instanceof Error ? err.message : String(err)}`);
});
