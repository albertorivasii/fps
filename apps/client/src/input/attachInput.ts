// DOM wiring: keyboard, mouse buttons, wheel, and mouse motion -> InputState.
// Game input is only taken while the pointer is locked, so menus (track F) get normal mouse use.
import { mouseCode, wheelCode } from './bindings';
import type { InputState } from './inputState';
import type { PointerLock } from './pointerLock';

export interface AttachOptions {
  /** Click this element to lock the pointer (usually the canvas). */
  clickTarget: HTMLElement;
  /** Extra key handler for client-only debug keys (sandbox). Called for every keydown while locked. */
  onDebugKey?: (code: string) => void;
}

export function attachInput(state: InputState, lock: PointerLock, opts: AttachOptions): () => void {
  const active = () => lock.locked;

  const onKeyDown = (e: KeyboardEvent) => {
    if (!active()) return;
    if (state.press(e.code)) e.preventDefault(); // stop Space scrolling, Tab focus, etc.
    if (!e.repeat) opts.onDebugKey?.(e.code);
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (state.release(e.code) && active()) e.preventDefault();
  };
  const onMouseDown = (e: MouseEvent) => {
    if (!active()) return;
    state.press(mouseCode(e.button));
    e.preventDefault();
  };
  const onMouseUp = (e: MouseEvent) => {
    state.release(mouseCode(e.button));
  };
  const onMouseMove = (e: MouseEvent) => {
    if (active()) state.look(e.movementX, e.movementY);
  };
  const onWheel = (e: WheelEvent) => {
    if (!active() || e.deltaY === 0) return;
    state.pulse(wheelCode(e.deltaY));
    e.preventDefault();
  };
  const onContextMenu = (e: Event) => {
    if (active()) e.preventDefault();
  };
  const onBlur = () => state.releaseAll();
  const onClick = () => {
    if (!lock.locked) lock.request().catch((err) => console.warn('pointer lock failed', err));
  };
  const offLock = lock.onChange((locked) => {
    if (!locked) state.releaseAll();
  });

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('blur', onBlur);
  opts.clickTarget.addEventListener('click', onClick);

  return () => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mouseup', onMouseUp);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('blur', onBlur);
    opts.clickTarget.removeEventListener('click', onClick);
    offLock();
  };
}
