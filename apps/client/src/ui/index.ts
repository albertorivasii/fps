// Track F entry point: createGameUi(root, actions) -> GameUi (the N <-> F seam, see types.ts).
import type { ClassId, SecondaryId, ServerJsonMessage } from '@game/shared';
import { CLASS_IDS, SECONDARY_IDS } from '@game/shared';
import {
  applyDisconnect,
  applyMessage,
  buildView,
  colorHex,
  initialState,
  preferredColorRequest,
  preferredSecondaryRequest,
  prune,
} from './model';
import type { UiView } from './model';
import { NICKNAME_KEY, cloneSettings, loadSettings, saveSettings } from './settings';
import type { KeyValueStore } from './settings';
import { injectStyles } from './styles';
import type { ClientSettings, GameUi, LocalFrame, UiActions } from './types';
import { UiDom } from './view';
import { ChatBox } from './chat';
import { cancelPadCapture } from './controllerSettings';

export type { ClientSettings, GameUi, LocalFrame, UiActions } from './types';
export { DEFAULT_SETTINGS, loadSettings } from './settings';

/** localStorage key of the preferred player color (palette index, v7). Asked for on every join. */
export const COLOR_KEY = 'fps.color';
/** localStorage key of the chosen secondary (s17: pistol or revolver). Asked for on every join. */
export const SECONDARY_KEY = 'fps.secondary';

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
      showDamageNumbers: settings.showDamageNumbers,
    });
    dom.render(view);
  };

  /** s17: remember the secondary (applies at the next spawn) and ask the server for it. */
  const selectSecondary = (sec: SecondaryId) => {
    try {
      storage?.setItem(SECONDARY_KEY, sec);
    } catch {
      // Storage unavailable.
    }
    actions.selectSecondary?.(sec);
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
    selectSecondary,
    selectColor(color) {
      try {
        storage?.setItem(COLOR_KEY, String(color));
      } catch {
        // Storage unavailable.
      }
      actions.selectColor(color);
    },
    selectTeam: (team) => actions.selectTeam?.(team),
    updateSettings: (s) => actions.updateSettings(s),
    startMatch: () => actions.startMatch(),
    kick: (id) => actions.kick(id),
    resume() {
      state.menuOpen = false;
      render();
      actions.resume();
    },
    leave() {
      state.menuOpen = false;
      actions.leave();
      applyDisconnect(state, 'You left the match.');
      chat.setVisible(false);
      render();
    },
    openSettings() {
      state.settingsOpen = true;
      dom.renderSettings(settings);
      render();
    },
    closeSettings() {
      cancelPadCapture();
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

  // Text chat (v8): bottom-left, Enter to type. Its own file so the HUD code stays untouched.
  const chat = new ChatBox(document, {
    send: (text) => actions.chat(text),
    lookup: (id) => ({
      name: state.names.get(id) ?? `Player ${id}`,
      color: colorHex(state.players.find((p) => p.id === id)?.color),
    }),
    canOpen: () =>
      state.connection === 'joined' && !state.menuOpen && !state.settingsOpen && !dom.capturingKey,
    inPlay: () => view?.wantsPointerLock ?? false,
    changed: () => render(),
    resume: () => actions.resume(),
    openMenu: () => ui.openMenu(),
    now,
  });
  root.append(chat.root);

  // Class hotkeys on the death / pre-spawn screen (the pointer is still locked there).
  const onKey = (e: KeyboardEvent) => {
    if (!view?.death || dom.capturingKey) return;
    const i = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
    const cls: ClassId | undefined = CLASS_IDS[i];
    if (cls) actions.selectClass(cls);
    // s17: 5 / 6 pick the secondary.
    const sec: SecondaryId | undefined = SECONDARY_IDS[['Digit5', 'Digit6'].indexOf(e.code)];
    if (sec) selectSecondary(sec);
  };
  window.addEventListener('keydown', onKey);
  const onResize = () => render();
  window.addEventListener('resize', onResize);

  render();
  dom.focusJoin();

  const ui: GameUi = {
    onServerMessage(msg: ServerJsonMessage) {
      const wasJoined = state.connection === 'joined';
      applyMessage(state, msg, now());
      chat.setVisible(state.connection === 'joined');
      chat.onServerMessage(msg);
      render();
      if (msg.t === 'welcome') {
        // The server assigned the first free color; ask for the remembered one if it's free.
        const saved = storage?.getItem(COLOR_KEY);
        const want = preferredColorRequest(state, saved ? Number(saved) : null);
        if (want !== null) actions.selectColor(want);
        // s17: and the remembered secondary.
        const sec = preferredSecondaryRequest(state, storage?.getItem(SECONDARY_KEY) ?? null);
        if (sec !== null) actions.selectSecondary?.(sec);
      }
      if (!wasJoined && state.connection !== 'joined' && state.connection === 'idle')
        dom.focusJoin();
    },
    onDisconnect(reason: string) {
      applyDisconnect(state, reason);
      chat.setVisible(false);
      render();
      dom.focusJoin();
    },
    setFrame(f: LocalFrame) {
      state.frame = f;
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
    closeMenu() {
      if (!state.menuOpen || state.settingsOpen) return;
      state.menuOpen = false;
      render();
    },
    get menuOpen() {
      return state.menuOpen || state.settingsOpen;
    },
    get wantsPointerLock() {
      // Typing in chat frees the mouse (the game releases the lock without opening the menu).
      return (view?.wantsPointerLock ?? false) && !chat.isOpen;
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
      chat.destroy();
      dom.root.remove();
      listeners.clear();
    },
  };
  return ui;
}
