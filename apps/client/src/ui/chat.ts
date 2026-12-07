// Text chat box (protocol v8), bottom-left above the health bars. Enter opens the input (the game
// gives the pointer back because the UI stops wanting pointer lock while typing), Enter sends,
// Esc cancels. Lines are rendered with textContent only (chat text comes from other players).
import { CHAT } from '@game/shared';
import type { PlayerId, ServerJsonMessage } from '@game/shared';
import {
  addChatLine,
  buildChatView,
  chatKeyAction,
  clearChat,
  createChatState,
  outgoingChat,
} from './chatModel';
import { h, replaceIfChanged, setStyle, show } from './dom';

export interface ChatHooks {
  /** Send a chat line to the server. */
  send(text: string): void;
  /** Sender's display name and CSS color, looked up when the line arrives. */
  lookup(id: PlayerId): { name: string; color: string | null };
  /** Joined, and no Esc menu / settings / key capture is up. */
  canOpen(): boolean;
  /** The UI wants pointer lock right now (in play, no overlay), ignoring the chat itself. */
  inPlay(): boolean;
  /** The UI state changed (re-render, so pointer-lock wishes update). */
  changed(): void;
  /** Ask the game to re-lock the pointer (works only inside a user gesture). */
  resume(): void;
  /** Open the Esc menu (fallback when the pointer could not be re-locked). */
  openMenu(): void;
  now(): number;
}

const CSS = `
.chat { position: fixed; left: 24px; bottom: 120px; width: min(440px, calc(100vw - 48px)); z-index: 11;
  pointer-events: none; color: #e8eef4; font: 14px system-ui, sans-serif; }
.chat .log { display: flex; flex-direction: column; gap: 2px; }
.chat .line { padding: 2px 8px; border-radius: 4px; background: rgba(8, 11, 14, 0.55);
  overflow-wrap: anywhere; text-shadow: 0 1px 2px #000; align-self: flex-start; max-width: 100%; }
.chat .line .name { font-weight: 600; }
.chat.open .log { background: rgba(8, 11, 14, 0.35); border-radius: 4px; }
.chat input { pointer-events: auto; width: 100%; margin-top: 4px; padding: 6px 10px; font: inherit;
  color: inherit; background: rgba(11, 15, 19, 0.92); border: 1px solid #3d80e6; border-radius: 4px;
  outline: none; }
`;

/** How long after Esc-cancel we wait for the pointer lock before falling back to the Esc menu. */
const RELOCK_GRACE_MS = 400;

export class ChatBox {
  readonly root: HTMLDivElement;
  private readonly log: HTMLDivElement;
  private readonly input: HTMLInputElement;
  private readonly state = createChatState();
  private visible = false;
  /** The game was in play when the input opened: re-lock the pointer when it closes. */
  private resumeAfter = false;
  private readonly timer: ReturnType<typeof setInterval>;
  private relockTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly doc: Document,
    private readonly hooks: ChatHooks,
  ) {
    if (!doc.querySelector('style[data-chat]')) {
      const style = doc.createElement('style');
      style.dataset.chat = '';
      style.textContent = CSS;
      doc.head.append(style);
    }
    this.log = h('div', { class: 'log' });
    this.input = h('input', {
      type: 'text',
      maxlength: CHAT.maxChars,
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: 'Say something (Enter to send, Esc to cancel)',
    });
    this.input.addEventListener('keydown', this.onInputKey);
    this.input.addEventListener('blur', this.onBlur);
    this.root = h('div', { class: 'chat' }, this.log, this.input);
    doc.defaultView?.addEventListener('keydown', this.onWindowKey);
    // Fading needs a clock even when nothing else re-renders (lobby, results).
    this.timer = setInterval(() => this.render(), 250);
    this.render();
  }

  get isOpen(): boolean {
    return this.state.open;
  }

  /** Show the box only while joined (not on the join screen). Hiding it also clears it. */
  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    if (!visible) this.clear();
    this.render();
  }

  onServerMessage(msg: ServerJsonMessage): void {
    if (msg.t === 'chat') {
      const who = this.hooks.lookup(msg.from);
      addChatLine(this.state, {
        from: msg.from,
        name: who.name,
        color: who.color,
        text: msg.text,
        at: this.hooks.now(),
      });
      this.render();
    } else if (msg.t === 'matchStart') {
      // Wiped between games (keep the input open if the player is mid-sentence).
      const open = this.state.open;
      clearChat(this.state);
      this.state.open = open;
      this.render();
    }
  }

  /** Disconnect / leave: empty and closed. */
  clear(): void {
    const wasOpen = this.state.open;
    clearChat(this.state);
    this.input.value = '';
    if (wasOpen) {
      this.input.blur();
      this.hooks.changed();
    }
    this.render();
  }

  destroy(): void {
    clearInterval(this.timer);
    if (this.relockTimer) clearTimeout(this.relockTimer);
    this.doc.defaultView?.removeEventListener('keydown', this.onWindowKey);
    this.root.remove();
  }

  private open(): void {
    this.resumeAfter = this.hooks.inPlay();
    this.state.open = true;
    this.render();
    this.input.focus();
    // The UI no longer wants pointer lock; the game releases it on its next frame without
    // opening the Esc menu (and drops any held movement keys).
    this.hooks.changed();
  }

  /** Close the input. `gesture`: called from a key press that can re-lock the pointer. */
  private close(gesture: 'enter' | 'escape' | null): void {
    if (!this.state.open) return;
    this.state.open = false;
    this.input.blur();
    this.render();
    this.hooks.changed();
    const resume = this.resumeAfter && this.hooks.inPlay();
    this.resumeAfter = false;
    if (!resume || gesture === null) return;
    this.hooks.resume();
    if (gesture === 'escape') {
      // Esc doesn't count as a user gesture in every browser, so the re-lock may fail. If the
      // pointer is still free after a moment, show the Esc menu (its Resume button re-locks).
      if (this.relockTimer) clearTimeout(this.relockTimer);
      this.relockTimer = setTimeout(() => {
        this.relockTimer = null;
        if (!this.doc.pointerLockElement && !this.state.open && this.hooks.inPlay())
          this.hooks.openMenu();
      }, RELOCK_GRACE_MS);
    }
  }

  private readonly onWindowKey = (e: KeyboardEvent) => {
    if (!this.visible || e.target === this.input) return;
    const t = e.target as HTMLElement | null;
    const inOtherField = !!t && t !== this.input && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName);
    const action = chatKeyAction(e, {
      open: this.state.open,
      canOpen: this.hooks.canOpen(),
      inOtherField,
    });
    if (action === 'open') {
      e.preventDefault(); // also stops Enter from clicking a focused lobby button
      this.open();
    }
  };

  private readonly onInputKey = (e: KeyboardEvent) => {
    // Typing must not reach the game's key handlers (movement, class hotkeys, scoreboard).
    e.stopPropagation();
    const action = chatKeyAction(e, { open: this.state.open, canOpen: true, inOtherField: false });
    if (action === 'send') {
      e.preventDefault();
      const text = outgoingChat(this.input.value);
      this.input.value = '';
      if (text !== null) this.hooks.send(text);
      this.close('enter');
    } else if (action === 'cancel') {
      e.preventDefault();
      this.input.value = '';
      this.close('escape');
    }
  };

  /** Clicking away (e.g. on the game view to re-lock) closes the input, keeping the draft. */
  private readonly onBlur = () => {
    if (this.state.open) this.close(null);
  };

  private render(): void {
    show(this.root, this.visible);
    if (!this.visible) return;
    const v = buildChatView(this.state, this.hooks.now());
    this.root.classList.toggle('open', v.open);
    show(this.input, v.open);
    const key = JSON.stringify(v.lines.map((l) => [l.key, l.name, l.color]));
    replaceIfChanged(this.log, key, () =>
      v.lines.map((l) =>
        h(
          'div',
          { class: 'line', 'data-key': l.key },
          h('span', { class: 'name', text: `${l.name}: ` }),
          h('span', { text: l.text }),
        ),
      ),
    );
    // Colors and fades are updated in place (cheap, no rebuild).
    const els = this.log.children;
    for (let i = 0; i < v.lines.length; i++) {
      const el = els[i] as HTMLElement | undefined;
      if (!el) continue;
      const line = v.lines[i]!;
      setStyle(el, 'opacity', String(Math.round(line.opacity * 100) / 100));
      const name = el.firstElementChild as HTMLElement | null;
      if (name) setStyle(name, 'color', line.color ?? '#e8eef4');
    }
  }
}
