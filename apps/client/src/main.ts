// Client entry. URL flags:
//   (none)               the game: track F's UI (join, lobby, HUD) + track N's netcode
//   /?debug=map          top-down 2D map view (lanes, spawns, ladders, ruler)
//   /?offline            offline sandbox: shared sim runs locally, no server
// Online dev flags: nick=&code= auto-join, lag=&jitter= (ms) simulated latency, netdebug = net overlay,
// maxfps=N frame cap and preset=low|medium|high override (automated runs: maxfps=15&preset=low).
// Offline/debug flags: map=<id> (default desert-outpost if registered, else test-box),
// preset=low|medium|high, class=sniper|ar|smg.
import { CLASS_IDS, DEFAULT_CLASS, getMap, isSecondaryId } from '@game/shared';
import type { ClassId, MapData } from '@game/shared';
import { getAudioEngine, installAudioUnlock } from './audio';
import { GamepadDriver } from './input/gamepadDriver';
import type { NetClient as Net } from './net/netClient';
import type { OnlineGame as Game } from './net/onlineGame';
import type { UiActions } from './ui';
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

/** The online game: F's screens drive joining; the 3D view and netcode load on Join. */
async function startOnline(): Promise<void> {
  const { createGameUi } = await import('./ui');
  const { parseLagParams } = await import('./net/lagSim');
  const lag = parseLagParams(params);
  const hudEl = params.has('netdebug') ? hud : null;
  const maxFpsParam = Number(params.get('maxfps'));
  const maxFps = Number.isFinite(maxFpsParam) && maxFpsParam > 0 ? maxFpsParam : undefined;
  const presetParam = params.get('preset');
  const presetOverride = isPresetId(presetParam) ? presetParam : null;
  if (!hudEl && hud) hud.style.display = 'none';

  let net: Net | null = null;
  let game: Game | null = null;
  let leaving = false;
  let offSettings: (() => void) | null = null;

  // Controller (doc 07): created before any game so its frame callback runs first each frame.
  // Pad play needs no pointer lock: it counts as "in play" whenever the UI would want the lock.
  const pad = new GamepadDriver({
    inPlay: () => game !== null && ui.wantsPointerLock,
    onStart() {
      if (ui.menuOpen) ui.closeMenu();
      else if (game && ui.wantsPointerLock) ui.openMenu();
    },
  });

  const teardown = () => {
    pad.target = null;
    offSettings?.();
    offSettings = null;
    game?.dispose();
    game = null;
    net = null;
  };

  const actions: UiActions = {
    join(nickname, inviteCode) {
      if (net) return;
      leaving = false;
      void (async () => {
        // Lazy: three.js and the Rapier WASM stay out of the first-load chunk (doc 12).
        const [{ NetClient }, { OnlineGame }] = await Promise.all([
          import('./net/netClient'),
          import('./net/onlineGame'),
        ]);
        const n = new NetClient(nickname, inviteCode, { lag });
        net = n;
        game = new OnlineGame({
          container: app,
          net: n,
          preset: presetOverride ?? ui.settings.preset,
          hud: hudEl,
          maxFps,
          hooks: {
            frame: (f) => ui.setFrame(f),
            scoreboardHeld: (h) => ui.setScoreboardHeld(h),
            lockLost: () => ui.openMenu(),
            canLock: () => ui.wantsPointerLock,
          },
        });
        pad.target = game.input;
        // ?netdebug: expose for console/automation (e.g. __game.input.press('KeyW')).
        if (hudEl) (window as unknown as { __game?: Game }).__game = game;
        // ?preset= overrides the saved setting (automated runs use preset=low).
        const withOverride = (s: typeof ui.settings) => ({
          ...s,
          preset: presetOverride ?? s.preset,
        });
        game.applySettings(withOverride(ui.settings));
        offSettings = ui.onSettingsChange((s) => game?.applySettings(withOverride(s)));
        n.listen({
          json: (m) => ui.onServerMessage(m),
          closed: (reason) => {
            if (net !== n) return;
            teardown();
            if (!leaving) ui.onDisconnect(reason);
          },
        });
      })().catch((err: unknown) => {
        console.error(err);
        teardown();
        ui.onDisconnect(`Failed to start: ${err instanceof Error ? err.message : String(err)}`);
      });
    },
    selectClass: (cls) => net?.selectClass(cls),
    selectColor: (color) => net?.send({ t: 'selectColor', color }),
    selectTeam: (team) => net?.send({ t: 'selectTeam', team }),
    selectSecondary: (secondary) => net?.send({ t: 'selectSecondary', secondary }),
    updateSettings: (s) => net?.send({ t: 'updateSettings', ...s }),
    startMatch: () => net?.send({ t: 'startMatch' }),
    kick: (playerId) => net?.send({ t: 'kick', playerId }),
    leave() {
      leaving = true;
      const n = net;
      teardown();
      n?.leave();
    },
    resume: () => game?.requestLock(),
    chat: (text) => net?.send({ t: 'chat', text }),
  };
  const ui = createGameUi(document.body, actions);

  // Sound effects: the AudioContext starts on the first click or key (browsers require a gesture).
  const audio = getAudioEngine();
  installAudioUnlock(window, audio);
  audio.setVolumes(ui.settings.masterVolume, ui.settings.sfxVolume);
  ui.onSettingsChange((s) => audio.setVolumes(s.masterVolume, s.sfxVolume));

  // Ctrl is a crouch binding, so crouch + forward is Ctrl+W, which Chrome won't let a page block
  // outside fullscreen. While connected, ask before the tab closes or navigates away (D144).
  window.addEventListener('beforeunload', (e) => {
    if (!net) return;
    e.preventDefault();
    e.returnValue = ''; // older Chrome/Safari need returnValue set to show the prompt
  });

  // Dev shortcut: ?nick=&code= joins right away.
  const nick = params.get('nick');
  const code = params.get('code');
  if (nick && code !== null) actions.join(nick, code);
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

  if (!params.has('offline')) {
    await startOnline();
    return;
  }

  const presetParam = params.get('preset');
  const clsParam = params.get('class');
  const secondaryParam = params.get('secondary'); // s17: ?secondary=revolver
  // Lazy: three.js and the Rapier WASM stay out of the first-load chunk (doc 12: <= 5 MB before join).
  const [{ startSandbox }, { loadSettings }] = await Promise.all([
    import('./render/sandbox/sandbox'),
    import('./ui/settings'),
  ]);
  let store: Storage | null = null;
  try {
    store = window.localStorage;
  } catch {
    // storage disabled: default volumes
  }
  const saved = loadSettings(store);
  const audio = getAudioEngine();
  installAudioUnlock(window, audio);
  audio.setVolumes(saved.masterVolume, saved.sfxVolume);
  await startSandbox({
    container: app,
    hud,
    map,
    preset: isPresetId(presetParam) ? presetParam : DEFAULT_PRESET,
    cls: (CLASS_IDS as readonly string[]).includes(clsParam ?? '')
      ? (clsParam as ClassId)
      : DEFAULT_CLASS,
    ...(isSecondaryId(secondaryParam) ? { secondary: secondaryParam } : {}),
  });
}

main().catch((err) => {
  console.error(err);
  showError(`Failed to start: ${err instanceof Error ? err.message : String(err)}`);
});
