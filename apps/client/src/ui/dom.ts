// Minimal DOM helpers. Text is always set with textContent (never innerHTML): nicknames come
// from other players (doc 05 Security).

type Attrs = Record<string, string | number | boolean | ((ev: Event) => void) | undefined>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children)
    if (c) el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

/** Sets textContent only when it changed (avoids layout work at 60+ fps). */
export function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

export function show(el: HTMLElement, visible: boolean): void {
  const want = visible ? '' : 'none';
  if (el.style.display !== want) el.style.display = want;
}

export function setStyle(el: HTMLElement, prop: string, value: string): void {
  if (el.style.getPropertyValue(prop) !== value) el.style.setProperty(prop, value);
}

export function toggleClass(el: HTMLElement, cls: string, on: boolean): void {
  if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
}

/** Replaces children only when `key` changed since the last call for this element. */
const lastKey = new WeakMap<HTMLElement, string>();
export function replaceIfChanged(el: HTMLElement, key: string, build: () => Node[]): void {
  if (lastKey.get(el) === key) return;
  lastKey.set(el, key);
  el.replaceChildren(...build());
}
