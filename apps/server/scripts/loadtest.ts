// Headless load test: N fake clients join, send random inputs at 60 Hz, and must each receive
// ~30 Hz snapshots.
//
//   corepack pnpm --filter @game/server exec tsx scripts/loadtest.ts                 # in-process server
//   corepack pnpm --filter @game/server exec tsx scripts/loadtest.ts --url ws://127.0.0.1:8080/ws --code <INVITE_CODE>
//
// Options: --clients 6  --seconds 10  --min-hz 27
// Exits 1 if any client was rejected, errored, or got fewer than --min-hz snapshots per second.
import { parseArgs } from 'node:util';
import { SNAPSHOT_RATE, initPhysics } from '@game/shared';
import { loadEnv } from '../src/env';
import { createLogger } from '../src/net/log';
import { createGameServer } from '../src/net/server';
import { snapshotHz, startFakeClient } from './fakeClient';

const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    code: { type: 'string' },
    clients: { type: 'string', default: '6' },
    seconds: { type: 'string', default: '10' },
    'min-hz': { type: 'string', default: String(SNAPSHOT_RATE * 0.9) },
  },
});

const clients = Number(values.clients);
const seconds = Number(values.seconds);
const minHz = Number(values['min-hz']);

let url = values.url;
let code = values.code ?? process.env.INVITE_CODE ?? '';
let stopServer: (() => Promise<void>) | null = null;

if (!url) {
  code = code || 'loadtest';
  await initPhysics();
  const env = loadEnv({ INVITE_CODE: code, PORT: '0', HOST: '127.0.0.1', LOG_LEVEL: 'warn' });
  const game = createGameServer(env, { log: createLogger(env.logLevel) });
  const port = await game.listen();
  url = `ws://127.0.0.1:${port}/ws`;
  stopServer = () => game.close();
  console.log(`started in-process server on ${url}`);
}

const fakes = Array.from({ length: clients }, (_, i) => startFakeClient(url, `bot${i + 1}`, code));
const results = await Promise.allSettled(fakes.map((f) => f.joined));
const failedJoins = results.filter((r) => r.status === 'rejected');
if (failedJoins.length > 0) {
  console.error(`${failedJoins.length} client(s) failed to join:`);
  for (const r of failedJoins) console.error('  ', (r as PromiseRejectedResult).reason);
}

// Skip the first 500 ms (connection warm-up) before measuring.
await new Promise((r) => setTimeout(r, 500));
for (const f of fakes) f.markWindowStart();
const startCpu = process.cpuUsage();
const startWall = performance.now();
await new Promise((r) => setTimeout(r, seconds * 1000));
const cpu = process.cpuUsage(startCpu);
const wall = performance.now() - startWall;

let ok = failedJoins.length === 0;
const rows = fakes.map((f) => {
  const s = f.stats;
  const hz = snapshotHz(s);
  const rtt = s.rttMs.length ? s.rttMs.reduce((a, b) => a + b, 0) / s.rttMs.length : NaN;
  const pass = hz >= minHz && s.errors.length === 0 && s.rejected === null && s.closeCode === null;
  if (!pass) ok = false;
  return {
    client: s.nickname,
    id: s.playerId,
    'snap Hz': hz.toFixed(1),
    'tick gaps': s.tickGaps,
    'in KB/s': (s.bytesIn / 1024 / ((performance.now() - startWall + 500) / 1000)).toFixed(1),
    'inputs sent': s.inputsSent,
    'acked seq': s.lastAckedSeq,
    'rtt ms': rtt.toFixed(1),
    errors: s.errors.length + (s.closeCode !== null ? 1 : 0),
    pass,
  };
});
console.table(rows);
if (stopServer) {
  console.log(
    `server+clients process CPU: ${(((cpu.user + cpu.system) / 1000 / wall) * 100).toFixed(1)}% of one core`,
  );
}

for (const f of fakes) f.close();
await stopServer?.();
console.log(ok ? `PASS: ${clients} clients, every one >= ${minHz} snapshots/s` : 'FAIL');
process.exit(ok ? 0 : 1);
