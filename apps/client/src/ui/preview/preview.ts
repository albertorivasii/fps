// Dev-only UI preview with mock data: open /src/ui/preview/index.html under `pnpm dev`.
// Not part of the production build (vite builds only apps/client/index.html).
import { HEALTH } from '@game/shared';
import type { LobbyStateData, ServerJsonMessage } from '@game/shared';
import { createGameUi } from '../index';
import type { LocalFrame } from '../types';

const log = (...a: unknown[]) => console.log('[ui action]', ...a);
const ui = createGameUi(document.body, {
  join: (n, c) => {
    log('join', n, c ? '(code)' : '(no code)');
    setTimeout(
      () =>
        c === 'bad' ? ui.onServerMessage({ t: 'joinRejected', reason: 'bad_code' }) : scene.lobby(),
      300,
    );
  },
  selectClass: (cls) => {
    log('selectClass', cls);
    lobby.players = lobby.players.map((p) => (p.id === 1 ? { ...p, cls } : p));
    send({ t: 'lobbyState', ...lobby });
  },
  selectColor: (color) => {
    log('selectColor', color);
    if (lobby.players.some((p) => p.id !== 1 && p.color === color)) return;
    lobby.players = lobby.players.map((p) => (p.id === 1 ? { ...p, color } : p));
    send({ t: 'lobbyState', ...lobby });
  },
  updateSettings: (s) => {
    log('updateSettings', s);
    lobby.settings = s;
    send({ t: 'lobbyState', ...lobby });
  },
  startMatch: () => {
    log('startMatch');
    scene.countdown();
  },
  kick: (id) => log('kick', id),
  leave: () => log('leave'),
  resume: () => log('resume'),
  chat: (text) => {
    log('chat', text);
    send({ t: 'chat', from: 1, text }); // the server echoes to the sender too
  },
});
ui.onSettingsChange((s) => log('settings', s));
(window as unknown as { ui: typeof ui }).ui = ui;

const send = (m: ServerJsonMessage) => ui.onServerMessage(m);
const lobby: LobbyStateData = {
  phase: 'lobby',
  hostId: 1,
  players: [
    { id: 1, nickname: 'You', cls: 'ar', color: 0 },
    { id: 2, nickname: 'Bo', cls: 'sniper', color: 1 },
    { id: 3, nickname: 'Cyd<script>', cls: 'smg', color: 6 },
  ],
  settings: { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 },
};

let tick = 0;
let frame: LocalFrame = {
  serverTick: 0,
  pingMs: 38,
  fps: 144,
  alive: false,
  health: HEALTH.maxHealth,
  shield: HEALTH.maxShield,
  weapon: 'ar',
  cls: 'ar',
  mag: 30,
  reserve: 90,
  pistolMag: 12,
  pistolReserve: 36,
  adsT: 0,
  spreadDeg: 1.2,
  hfovDeg: 90,
  yaw: 0,
  spawnProtected: false,
  reloading: false,
  interactPrompt: null,
};
setInterval(() => {
  tick += 1;
  frame = { ...frame, serverTick: tick, spreadDeg: 1.2 + Math.abs(Math.sin(tick / 40)) * 2 };
  ui.setFrame(frame);
}, 1000 / 60);

const scene = {
  join() {
    // Initial state; use "kicked" to see an error on the Join screen.
  },
  lobby() {
    send({
      t: 'welcome',
      playerId: 1,
      tickRate: 60,
      snapshotRate: 30,
      serverTick: tick,
      lobby: { ...lobby, phase: 'lobby' },
    });
  },
  countdown() {
    send({
      t: 'matchStart',
      map: lobby.settings.map,
      settings: lobby.settings,
      startTick: tick + 180,
      endsAtTick: tick + 180 + 36000,
    });
    send({ t: 'lobbyState', ...lobby, phase: 'countdown' });
    frame = { ...frame, alive: false };
    setTimeout(() => scene.playing(), 3000);
  },
  playing() {
    if (frame.serverTick === 0) scene.lobby();
    send({
      t: 'matchStart',
      map: lobby.settings.map,
      settings: lobby.settings,
      startTick: tick,
      endsAtTick: tick + 36000,
    });
    send({ t: 'lobbyState', ...lobby, phase: 'playing' });
    frame = {
      ...frame,
      alive: true,
      spawnProtected: true,
      health: HEALTH.maxHealth,
      shield: HEALTH.maxShield,
    };
    send({ t: 'event', kind: 'spawn', playerId: 1, pos: [0, 0, 0], yaw: 0 });
    setTimeout(() => (frame = { ...frame, spawnProtected: false }), 1000);
  },
  combat() {
    send({
      t: 'event',
      kind: 'hitConfirm',
      targetId: 2,
      damage: 30,
      headshot: false,
      killed: false,
    });
    setTimeout(
      () =>
        send({
          t: 'event',
          kind: 'hitConfirm',
          targetId: 2,
          damage: 60,
          headshot: true,
          killed: true,
        }),
      400,
    );
    setTimeout(
      () =>
        send({ t: 'event', kind: 'kill', killerId: 1, victimId: 2, weapon: 'ar', headshot: true }),
      400,
    );
    send({ t: 'event', kind: 'kill', killerId: 3, victimId: 2, weapon: 'smg', headshot: false });
    send({ t: 'event', kind: 'damaged', fromDir: Math.PI / 2 });
    frame = {
      ...frame,
      shield: 0,
      health: 24,
      mag: 7,
      reloading: true,
      interactPrompt: 'Hold E — swap for SMG',
    };
  },
  scope() {
    frame = {
      ...frame,
      weapon: 'sniper',
      cls: 'sniper',
      adsT: frame.adsT > 0 ? 0 : 1,
      mag: 5,
      reserve: 15,
    };
  },
  pistol() {
    frame = { ...frame, weapon: frame.weapon === 'pistol' ? frame.cls : 'pistol', adsT: 0 };
  },
  death() {
    send({ t: 'event', kind: 'kill', killerId: 2, victimId: 1, weapon: 'sniper', headshot: true });
    frame = { ...frame, alive: false };
    setTimeout(() => scene.playing(), 2000);
  },
  scoreboard() {
    send({
      t: 'scoreboard',
      scores: [
        { id: 1, kills: 7, deaths: 3, damage: 1460, pingMs: 38 },
        { id: 2, kills: 9, deaths: 5, damage: 1720, pingMs: 61 },
        { id: 3, kills: 2, deaths: 8, damage: 540, pingMs: null },
      ],
    });
    ui.setScoreboardHeld(true);
    setTimeout(() => ui.setScoreboardHeld(false), 3000);
  },
  menu() {
    ui.openMenu();
  },
  results() {
    send({
      t: 'matchEnd',
      winnerIds: [1],
      stats: [
        {
          id: 1,
          nickname: 'You',
          kills: 20,
          deaths: 4,
          kd: 5,
          damageDealt: 4210,
          headshots: 9,
          shotsFired: 412,
          shotsHit: 190,
          accuracy: 0.461,
          left: false,
        },
        {
          id: 2,
          nickname: 'Bo',
          kills: 11,
          deaths: 15,
          kd: 0.73,
          damageDealt: 2380,
          headshots: 6,
          shotsFired: 60,
          shotsHit: 31,
          accuracy: 0.517,
          left: false,
        },
        {
          id: 3,
          nickname: 'Cyd<script>',
          kills: 3,
          deaths: 9,
          kd: 0.33,
          damageDealt: 900,
          headshots: 0,
          shotsFired: 150,
          shotsHit: 40,
          accuracy: 0.267,
          left: true,
        },
      ],
    });
    send({ t: 'lobbyState', ...lobby, phase: 'results' });
  },
  kicked() {
    send({ t: 'kicked' });
    ui.onDisconnect('closed (4006)');
  },
};

const bar = document.getElementById('scenes')!;
for (const name of Object.keys(scene) as (keyof typeof scene)[]) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => scene[name]();
  bar.append(b);
}
const start = new URLSearchParams(location.search).get('scene') as keyof typeof scene | null;
const IN_GAME = ['combat', 'scope', 'pistol', 'death', 'scoreboard', 'menu'];
if (start && start in scene) {
  if (start !== 'lobby' && start !== 'join') scene.lobby();
  if (IN_GAME.includes(start)) scene.playing();
  scene[start]();
}
