// Track F entry point: createGameUi(root, actions) -> GameUi (the N <-> F seam, see types.ts).
import type { ClassId, ServerJsonMessage } from '@game/shared';
import { CLASS_IDS } from '@game/shared';
import {
  applyDisconnect,
  applyMessage,
  buildView,
  initialState,
  preferredColorRequest,
  prune,
} from './model';
import type { UiView } from './model';
import { NICKNAME_KEY, cloneSettings, loadSettings, saveSettings } from './settings';
import type { KeyValueStore } from './settings';
import { injectStyles } from './styles';
import type { ClientSettings, GameUi, LocalFrame, UiActions } from './types';
import { UiDom } from './view';

export type { ClientSettings, GameUi, LocalFrame, UiActions } from './types';
export { DEFAULT_SETTINGS, loadSettings } from './settings';

/** localStorage key of the preferred player color (palette index, v7). Asked for on every join. */
export const COLOR_KEY = 'fps.color';

export interface GameUiOptions {
  /** Defaults to window.localStorage (null if unavailable). */
  storage?: KeyValueStore | null;
  /** Client clock in ms. Defaults to performance.now. */
  now?: () => number;
}

function defaultStorage(): KeyValueStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function createGameUi(
  root: HTMLElement,
  actions: UiActions,
  opts: GameUiOptions = {},
): GameUi {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const now = opts.now ?? (() => performance.now());
  injectStyles(document);

  const state = initialState();
  let settings = loadSettings(storage);
  const listeners = new Set<(s: ClientSettings) => void>();
  let view: UiView | null = null;

  const render = () => {
    const t = now();
    prune(state, t);
    view = buildView(state, t, {
      viewportWidth: window.innerWidth,
      showFps: settings.showFps,
      showPing: settings.showPing,
    });
    dom.render(view);
  };

  const dom = new UiDom({
    rememberedNickname: storage?.getItem(NICKNAME_KEY) ?? '',
    join(nickname, code) {
      const nick = nickname.trim();
      if (!nick) {
        state.joinError = 'Pick a nickname.';
        render();
        return;
      }
      try {
        storage?.setItem(NICKNAME_KEY, nick);
      } catch {
        // Storage unavailable.
      }
      // The invite code is never stored (doc 06).
      state.connection = 'connecting';
      state.joinError = null;
      render();
      actions.join(nick, code);
    },
    selectClass: (cls) => actions.selectClass(cls),
    selectColor(color) {
      try {
        storage?.setItem(COLOR_KEY, String(color));
      } catch {
        // Storage unavailable.
      }
      actions.selectColor(color);
    },
    updateSettings: (s) => actions.updateSettings(s),
    startMatch: () => actions.startMatch(),
    kick: (id) => actions.kick(id),
    toggleVoiceMute: (id) => actions.toggleVoiceMute(id),
    resume() {
      state.menuOpen = false;
      render();
      actions.resume();
    },
    leave() {
      state.menuOpen = false;
      actions.leave();
      applyDisconnect(state, 'You left the match.');
      render();
    },
    openSettings() {
      state.settingsOpen = true;
      dom.renderSettings(settings);
      render();
    },
    closeSettings() {
      state.settingsOpen = false;
      render();
    },
    changeSettings(next) {
      settings = cloneSettings(next);
      saveSettings(storage, settings);
      dom.renderSettings(settings);
      for (const cb of listeners) cb(cloneSettings(settings));
      render();
    },
  });
  root.append(dom.root);

  // Class hotkeys on the death / pre-spawn screen (the pointer is still locked there).
  const onKey = (e: KeyboardEvent) => {
    if (!view?.death || dom.capturingKey) return;
    const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
    const cls: ClassId | undefined = CLASS_IDS[i];
    if (cls) actions.selectClass(cls);
  };
  window.addEventListener('keydown', onKey);
  const onResize = () => render();
  window.addEventListener('resize', onResize);

  render();
  dom.focusJoin();

  return {
    onServerMessage(msg: ServerJsonMessage) {
      const wasJoined = state.connection === 'joined';
      applyMessage(state, msg, now());
      render();
      if (msg.t === 'welcome') {
        // The server assigned the first free color; ask for the remembered one if it's free.
        const saved = storage?.getItem(COLOR_KEY);
        const want = preferredColorRequest(state, saved ? Number(saved) : null);
        if (want !== null) actions.selectColor(want);
      }
      if (!wasJoined && state.connection !== 'joined' && state.connection === 'idle')
        dom.focusJoin();
    },
    onDisconnect(reason: string) {
      applyDisconnect(state, reason);
      render();
      dom.focusJoin();
    },
    setFrame(f: LocalFrame) {
      state.frame = f;
      render();
    },
    setVoice(v) {
      if (JSON.stringify(v) === JSON.stringify(state.voice)) return;
      state.voice = { ...v, talking: [...v.talking], muted: [...v.muted] };
      render();
    },
    setScoreboardHeld(held: boolean) {
      if (state.scoreboardHeld === held) return;
      state.scoreboardHeld = held;
      render();
    },
    openMenu() {
      if (state.connection !== 'joined' || state.settingsOpen) return;
      state.menuOpen = true;
      render();
    },
    get wantsPointerLock() {
      return view?.wantsPointerLock ?? false;
    },
    get settings() {
      return cloneSettings(settings);
    },
    onSettingsChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    destroy() {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      dom.root.remove();
      listeners.clear();
    },
  };
}
