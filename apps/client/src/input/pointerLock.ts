// Pointer lock with raw mouse input (`unadjustedMovement`) where the browser supports it (doc 07).

export interface PointerLock {
  readonly locked: boolean;
  /** True if the current lock has OS mouse acceleration turned off. */
  readonly raw: boolean;
  /** Must be called from a user gesture (click). */
  request(): Promise<void>;
  exit(): void;
  onChange(cb: (locked: boolean) => void): () => void;
  dispose(): void;
}

type LockOptions = { unadjustedMovement?: boolean };
type LockFn = (options?: LockOptions) => Promise<void> | void;

export function createPointerLock(element: HTMLElement): PointerLock {
  const listeners = new Set<(locked: boolean) => void>();
  let raw = false;
  let rawUnsupported = false;

  const isLocked = () => document.pointerLockElement === element;
  const onChange = () => {
    if (!isLocked()) raw = false;
    for (const cb of listeners) cb(isLocked());
  };
  document.addEventListener('pointerlockchange', onChange);

  async function request(): Promise<void> {
    if (isLocked()) return;
    const lock = element.requestPointerLock.bind(element) as LockFn;
    if (!rawUnsupported) {
      try {
        await lock({ unadjustedMovement: true });
        raw = true;
        return;
      } catch (err) {
        // Firefox and Safari don't support raw input: fall back to a normal lock.
        if (!(err instanceof DOMException && err.name === 'NotSupportedError')) throw err;
        rawUnsupported = true;
      }
    }
    // Older browsers return undefined instead of a promise.
    await lock();
    raw = false;
  }

  return {
    get locked() {
      return isLocked();
    },
    get raw() {
      return raw;
    },
    request,
    exit: () => {
      if (isLocked()) document.exitPointerLock();
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    dispose() {
      document.removeEventListener('pointerlockchange', onChange);
      listeners.clear();
    },
  };
}
