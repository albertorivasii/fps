// Voice chat entry: wires a VoiceManager to the NetClient (signaling over the game socket), the
// push-to-talk key, and the UI. main.ts calls startVoice() once per connection.
import { VOICE } from '@game/shared';
import type { PlayerId, ServerJsonMessage, VoiceSignalData } from '@game/shared';
import type { Bindings } from '../input/bindings';
import { mouseCode } from '../input/bindings';
import { browserVoiceDeps, retryBlockedPlayback, voiceSupported } from './browser';
import type { VoiceSettings } from './settings';
import type { VoiceDeps, VoiceUiState } from './types';
import { VoiceManager } from './voiceManager';

export type { VoiceUiState } from './types';
export { VoiceManager } from './voiceManager';

/** What voice needs from the NetClient. */
export interface VoiceNet {
  send(msg: { t: 'voiceSignal'; to: PlayerId; data: VoiceSignalData }): void;
  listen(l: { json?(msg: ServerJsonMessage): void; closed?(): void }): () => void;
}

export interface VoiceSettingsSource {
  voice: VoiceSettings;
  input: { bindings: Bindings };
}

export interface VoiceHandle {
  applySettings(s: VoiceSettingsSource): void;
  toggleMuted(id: PlayerId): void;
  readonly state: VoiceUiState;
  dispose(): void;
}

export interface StartVoiceOptions {
  net: VoiceNet;
  settings: VoiceSettingsSource;
  onState(s: VoiceUiState): void;
  /** For tests. */
  deps?: VoiceDeps;
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

/** Don't treat typing in a text field as push-to-talk. */
const isTyping = (e: Event) => {
  const t = e.target as { tagName?: string; isContentEditable?: boolean } | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || !!t.isContentEditable);
};

export function startVoice(opts: StartVoiceOptions): VoiceHandle {
  const supported = opts.deps !== undefined || voiceSupported();
  const deps = opts.deps ?? browserVoiceDeps();
  let pttCodes = new Set(opts.settings.input.bindings.pushToTalk);
  const effective = (s: VoiceSettings): VoiceSettings => ({
    ...s,
    enabled: s.enabled && supported,
  });
  const vm = new VoiceManager({
    deps,
    settings: effective(opts.settings.voice),
    send: (to, data) => opts.net.send({ t: 'voiceSignal', to, data }),
    onState: (s) => opts.onState(s),
  });

  const offNet = opts.net.listen({
    json(m) {
      switch (m.t) {
        case 'welcome':
          vm.setSelf(m.playerId, m.iceServers);
          vm.setPlayers(m.lobby.players.map((p) => p.id));
          break;
        case 'lobbyState':
          vm.setPlayers(m.players.map((p) => p.id));
          break;
        case 'voiceSignal':
          vm.onSignal(m.from, m.data);
          break;
      }
    },
    closed: () => handle.dispose(),
  });

  // Push-to-talk works in the lobby and in the match (pointer lock or not), so it listens on the
  // window itself instead of going through InputState.
  const held = new Set<string>();
  const press = (code: string, e: Event) => {
    retryBlockedPlayback();
    if (!pttCodes.has(code) || isTyping(e)) return;
    held.add(code);
    vm.setPtt(true);
  };
  const release = (code: string) => {
    if (!held.delete(code)) return;
    if (held.size === 0) vm.setPtt(false);
  };
  const releaseAll = () => {
    held.clear();
    vm.setPtt(false);
  };
  const onKeyDown = (e: Event) => {
    const k = e as KeyboardEvent;
    if (!k.repeat) press(k.code, e);
  };
  const onKeyUp = (e: Event) => release((e as KeyboardEvent).code);
  const onMouseDown = (e: Event) => press(mouseCode((e as MouseEvent).button), e);
  const onMouseUp = (e: Event) => release(mouseCode((e as MouseEvent).button));
  const target = opts.target ?? window;
  target.addEventListener('keydown', onKeyDown);
  target.addEventListener('keyup', onKeyUp);
  target.addEventListener('mousedown', onMouseDown);
  target.addEventListener('mouseup', onMouseUp);
  target.addEventListener('blur', releaseAll);

  const poll = setInterval(() => vm.poll(), VOICE.levelPollMs);
  let disposed = false;

  const handle: VoiceHandle = {
    applySettings(s) {
      pttCodes = new Set(s.input.bindings.pushToTalk);
      for (const c of [...held]) if (!pttCodes.has(c)) release(c);
      vm.applySettings(effective(s.voice));
    },
    toggleMuted: (id) => vm.toggleMuted(id),
    get state() {
      return vm.state;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(poll);
      offNet();
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      target.removeEventListener('mousedown', onMouseDown);
      target.removeEventListener('mouseup', onMouseUp);
      target.removeEventListener('blur', releaseAll);
      vm.dispose();
    },
  };
  return handle;
}
