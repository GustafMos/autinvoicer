// Tiny DOM helpers so the app needs no framework.

type Attrs = Record<string, any>;
type Child = Node | string | number | null | undefined | false | Child[];

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

export function field(label: string, input: HTMLElement, hint?: string): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint ? h('small', { class: 'hint' }, hint) : null);
}

export function input(value: string | number, onInput: (v: string) => void, attrs: Attrs = {}): HTMLInputElement {
  return h('input', { value: String(value ?? ''), onInput: (e: Event) => onInput((e.target as HTMLInputElement).value), ...attrs });
}

export function textarea(value: string, onInput: (v: string) => void, attrs: Attrs = {}): HTMLTextAreaElement {
  const t = h('textarea', { onInput: (e: Event) => onInput((e.target as HTMLTextAreaElement).value), ...attrs });
  t.value = value ?? '';
  return t;
}

export function select<T extends string>(value: T, options: [T, string][], onChange: (v: T) => void, attrs: Attrs = {}): HTMLSelectElement {
  return h(
    'select',
    { onChange: (e: Event) => onChange((e.target as HTMLSelectElement).value as T), ...attrs },
    options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)),
  );
}

export function checkbox(checked: boolean, onChange: (v: boolean) => void, label: string): HTMLElement {
  return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked, onChange: (e: Event) => onChange((e.target as HTMLInputElement).checked) }), label);
}

export function toast(msg: string, kind: 'ok' | 'error' = 'ok') {
  const t = h('div', { class: `toast ${kind}` }, msg);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6000 : 3000);
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

export function blobToDataUrl(b: Blob): Promise<string> {
  return readFileAsDataUrl(new File([b], 'f'));
}
