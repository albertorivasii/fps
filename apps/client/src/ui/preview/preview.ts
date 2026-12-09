// Dev-only UI preview with mock data: open /src/ui/preview/index.html under `pnpm dev`.
// Not part of the production build (vite builds only apps/client/index.html).
import { HEALTH } from '@game/shared';
import type { LobbyStateData, ServerJsonMessage } from '@game/shared';
import { createGameUi } from '../index';
import { RadarPings } from '../radar';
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
  selectSecondary: (secondary) => {
    log('selectSecondary', secondary);
    lobby.players = lobby.players.map((p) => (p.id === 1 ? { ...p, secondary } : p));
    send({ t: 'lobbyState', ...lobby });
  },
  selectTeam: (team) => {
    log('selectTeam', team);
    lobby.players = lobby.players.map((p) => (p.id === 1 ? { ...p, team } : p));
    send({ t: 'lobbyState', ...lobby });
  },
  updateSettings: (s) => {
    log('updateSettings', s);
    lobby.settings = s;
    // v14: TDM lobbies carry teams (alternating, like the server's auto-assignment).
    lobby.players = lobby.players.map(({ team: _t, ...p }, i) =>
      s.mode === 'tdm' ? { ...p, team: i % 2 ? 'blue' : 'red' } : p,
    );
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
    { id: 4, nickname: 'Longest_Name_16c', cls: 'ar', color: 3 },
  ],
  settings: { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 },
};

let tick = 0;
// Radar sample data: the "radar" scene records shots around you; the view turns slowly.
const radarPings = new RadarPings();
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
  grenades: 1,
  knives: 1,
  adsT: 0,
  spreadDeg: 1.2,
  hfovDeg: 90,
  yaw: 0,
  spawnProtected: false,
  reloading: false,
  interactPrompt: null,
  radar: { x: 0, z: 0, pings: radarPings.list },
};
setInterval(() => {
  tick += 1;
  frame = {
    ...frame,
    serverTick: tick,
    spreadDeg: 1.2 + Math.abs(Math.sin(tick / 40)) * 2,
    yaw: Math.sin(tick / 240) * 0.6,
  };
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
  hitmarker() {
    // Damage numbers: an AR burst on Bo (34 -> 68 -> 102), a shotgun blast on Cyd as 3 pellet
    // events (one total), then a headshot kill on the 16-char player (red).
    const hit = (targetId: number, damage: number, headshot = false, killed = false) =>
      send({ t: 'event', kind: 'hitConfirm', targetId, damage, headshot, killed });
    [0, 110, 220].forEach((ms) => setTimeout(() => hit(2, 34), ms));
    setTimeout(() => [3, 3, 3].forEach((id) => hit(id, 18)), 1200);
    setTimeout(() => hit(4, 45, true), 2200);
    setTimeout(() => hit(4, 55, true, true), 2500);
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
  killfeed() {
    const kills = [
      [1, 2, 'ar', true],
      [4, 3, 'sniper', true],
      [2, 4, 'shotgun', false],
      [3, 1, 'smg', false],
      [4, 2, 'pistol', true],
      [1, 4, 'melee', false],
    ] as const;
    kills.forEach(([killerId, victimId, weapon, headshot], i) =>
      setTimeout(
        () => send({ t: 'event', kind: 'kill', killerId, victimId, weapon, headshot }),
        i * 250,
      ),
    );
  },
  radar() {
    // Bo fires 12 m ahead and slightly left, Cyd 25 m to the right, the 16-char player 90 m behind
    // (pinned to the rim). Each dot holds 2 s and fades; Bo keeps shooting for a while.
    const now = performance.now();
    radarPings.record(2, -4, -12, now);
    radarPings.record(3, 25, 2, now);
    radarPings.record(4, 10, 90, now);
    for (let i = 1; i <= 6; i++)
      setTimeout(() => radarPings.record(2, -4 + i, -12 + i * 0.5, performance.now()), i * 300);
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
const IN_GAME = [
  'combat',
  'hitmarker',
  'scope',
  'pistol',
  'death',
  'scoreboard',
  'menu',
  'killfeed',
  'radar',
];
if (start && start in scene) {
  if (start !== 'lobby' && start !== 'join') scene.lobby();
  if (IN_GAME.includes(start)) scene.playing();
  scene[start]();
}
