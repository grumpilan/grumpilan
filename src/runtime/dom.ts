import {
  effect,
  onCleanup,
  runWithScope,
  untrack,
  type BindableTarget,
  type CleanupFn,
  type DisposeFn,
} from './signals.js';

/**
 * Tipe output DOM yang valid dari fungsi komponen atau snippet Grumpilan.
 */
export type RenderOutput = Node | Node[] | null | undefined | void;

/**
 * Bentuk fungsi komponen Grumpilan hasil kompilasi `.grum`.
 */
export type ComponentFn<P extends Record<string, unknown> = Record<string, unknown>> = (
  props: P,
) => RenderOutput;

/**
 * Tipe elemen input HTML yang mendukung `bind:value`.
 */
export type ValueBindableElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/**
 * Nama nodeType DOM untuk `DocumentFragment`.
 */
const DOCUMENT_FRAGMENT_NODE = 11;

/**
 * Daftar atribut boolean HTML standar yang direpresentasikan dengan keberadaan atribut tanpa nilai.
 */
const BOOLEAN_ATTRIBUTES = new Set<string>([
  'autofocus',
  'checked',
  'disabled',
  'hidden',
  'multiple',
  'novalidate',
  'open',
  'readonly',
  'required',
  'selected',
]);

/**
 * Penyimpanan class hash Scoped CSS per elemen agar pembaruan `class` dinamis tidak menghapus scope.
 */
const elementScopeClasses = new WeakMap<Element, string>();

/**
 * Mengonversi nilai ekspresi template menjadi teks yang aman ditampilkan pada `TextNode`.
 *
 * @param value - Nilai mentah dari ekspresi template `{expr}`.
 * @returns String kosong untuk `null`/`undefined`, atau hasil `String(value)`.
 */
export function formatText(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value);
}

/**
 * Menormalkan hasil render komponen/snippet menjadi daftar `Node` siap sisip ke DOM.
 * `DocumentFragment` dibongkar terlebih dahulu sebelum dimasukkan agar referensinya tetap terlacak.
 *
 * @param output - Output dari fungsi komponen, branch, atau snippet.
 * @returns Array datar node DOM yang dihasilkan.
 */
export function normalizeNodes(output: RenderOutput): Node[] {
  if (output === null || output === undefined) {
    return [];
  }
  if (Array.isArray(output)) {
    const nodes: Node[] = [];
    for (const item of output) {
      nodes.push(...normalizeNodes(item));
    }
    return nodes;
  }
  if (output.nodeType === DOCUMENT_FRAGMENT_NODE) {
    return Array.from(output.childNodes);
  }
  return [output];
}

/**
 * Menghapus daftar node dari induk DOM-nya masing-masing.
 *
 * @param nodes - Daftar node yang akan dilepas dari dokumen.
 */
export function removeNodes(nodes: Node[]): void {
  for (const node of nodes) {
    if (node.parentNode !== null) {
      node.parentNode.removeChild(node);
    }
  }
}

/**
 * Membuat elemen HTML baru beserta class Scoped CSS opsional.
 *
 * @param tag - Nama tag HTML (contoh: `div`, `button`, `input`).
 * @param scopeClass - Class hash Scoped CSS opsional (contoh: `grum-7f3a1b`).
 * @returns Elemen HTML yang telah dibuat.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  scopeClass?: string,
): HTMLElementTagNameMap[K];
export function el(tag: string, scopeClass?: string): HTMLElement;
export function el(tag: string, scopeClass?: string): HTMLElement {
  const element = document.createElement(tag);
  if (scopeClass !== undefined && scopeClass.length > 0) {
    elementScopeClasses.set(element, scopeClass);
    element.setAttribute('class', scopeClass);
  }
  return element;
}

/**
 * Membuat node teks DOM baru.
 *
 * @param value - Nilai teks awal (bisa berupa primitif atau `null`/`undefined`).
 * @returns Node `Text` yang siap dipasang pada dokumen.
 */
export function text(value: unknown = ''): Text {
  return document.createTextNode(formatText(value));
}

/**
 * Menerapkan nilai tunggal ke atribut atau properti DOM elemen.
 *
 * @param element - Elemen target yang akan diperbarui.
 * @param name - Nama atribut HTML.
 * @param rawValue - Nilai atribut setelah dievaluasi.
 */
function applyAttr(element: Element, name: string, rawValue: unknown): void {
  if (name === 'class') {
    const scopeClass = elementScopeClasses.get(element);
    const dynamicClass = rawValue === null || rawValue === undefined || rawValue === false
      ? ''
      : String(rawValue).trim();
    const combined = scopeClass
      ? dynamicClass.length > 0
        ? `${scopeClass} ${dynamicClass}`
        : scopeClass
      : dynamicClass;

    if (combined.length === 0) {
      element.removeAttribute('class');
    } else {
      element.setAttribute('class', combined);
    }
    return;
  }

  if (BOOLEAN_ATTRIBUTES.has(name) || typeof rawValue === 'boolean') {
    const isTruthy = Boolean(rawValue);
    if (name === 'checked' && 'checked' in element) {
      (element as HTMLInputElement).checked = isTruthy;
    }
    if (isTruthy) {
      element.setAttribute(name, '');
    } else {
      element.removeAttribute(name);
    }
    return;
  }

  if (rawValue === null || rawValue === undefined) {
    element.removeAttribute(name);
    return;
  }

  const stringValue = String(rawValue);
  if (name === 'value' && 'value' in element) {
    (element as ValueBindableElement).value = stringValue;
  }
  element.setAttribute(name, stringValue);
}

/**
 * Mengatur atribut HTML secara statis maupun reaktif (jika menerima getter fungsi).
 *
 * @param element - Elemen HTML target.
 * @param name - Nama atribut yang diatur.
 * @param value - Nilai statis atau fungsi getter reaktif `() => nilai`.
 */
export function attr(element: Element, name: string, value: unknown): void {
  if (typeof value === 'function') {
    const getter = value as () => unknown;
    effect(() => {
      applyAttr(element, name, getter());
    });
    return;
  }
  applyAttr(element, name, value);
}

/**
 * Memasang event listener DOM dan otomatis melepasnya saat scope komponen dibersihkan.
 *
 * @param element - Target event (elemen, `window`, atau `document`).
 * @param type - Nama event DOM standar tanpa prefix `on` (contoh: `click`, `input`).
 * @param handler - Callback atau objek listener event.
 * @param options - Opsi tambahan `addEventListener`.
 * @returns Fungsi cleanup untuk melepas event listener secara manual.
 */
export function listen(
  element: EventTarget,
  type: string,
  handler: EventListenerOrEventListenerObject,
  options?: AddEventListenerOptions | boolean,
): CleanupFn {
  element.addEventListener(type, handler, options);
  let active = true;

  const remove: CleanupFn = () => {
    if (!active) {
      return;
    }
    active = false;
    element.removeEventListener(type, handler, options);
  };

  onCleanup(remove);
  return remove;
}

/**
 * Memasang two-way binding (`bind:value`) pada `<input>`, `<textarea>`, atau `<select>`.
 *
 * @param element - Elemen formulir target.
 * @param binding - Target reaktif dengan metode `get()` dan `set()`.
 * @returns Fungsi cleanup untuk melepas sinkronisasi reaktif dan listener DOM.
 */
export function bindValue<T extends string | number>(
  element: ValueBindableElement,
  binding: BindableTarget<T>,
): CleanupFn {
  const disposeSync = effect(() => {
    const nextValue = binding.get();
    const formatted = formatText(nextValue);
    if (element.value !== formatted) {
      element.value = formatted;
    }
  });

  const eventName = element.tagName === 'SELECT' ? 'change' : 'input';
  const removeListener = listen(element, eventName, () => {
    const raw = element.value;
    const isNumericInput =
      element.tagName === 'INPUT' &&
      ((element as HTMLInputElement).type === 'number' ||
        (element as HTMLInputElement).type === 'range');
    const currentIsNumber = typeof untrack(() => binding.get()) === 'number';

    if (isNumericInput && currentIsNumber) {
      binding.set((raw === '' ? Number.NaN : Number(raw)) as T);
      return;
    }
    binding.set(raw as T);
  });

  return () => {
    removeListener();
    disposeSync();
  };
}

/**
 * Memasang two-way binding (`bind:checked`) pada `<input type="checkbox">`.
 *
 * @param element - Elemen checkbox HTML.
 * @param binding - Target boolean reaktif dengan metode `get()` dan `set()`.
 * @returns Fungsi cleanup untuk melepas sinkronisasi reaktif dan listener DOM.
 */
export function bindChecked(
  element: HTMLInputElement,
  binding: BindableTarget<boolean>,
): CleanupFn {
  const disposeSync = effect(() => {
    const nextChecked = Boolean(binding.get());
    if (element.checked !== nextChecked) {
      element.checked = nextChecked;
    }
  });

  const removeListener = listen(element, 'change', () => {
    binding.set(element.checked);
  });

  return () => {
    removeListener();
    disposeSync();
  };
}

/**
 * Me-mount komponen Grumpilan ke elemen target DOM dengan owner scope terisolasi.
 *
 * @param Component - Fungsi komponen hasil kompilasi `.grum`.
 * @param target - Elemen DOM tujuan atau selector CSS (contoh: `#app`).
 * @param props - Objek props opsional untuk diteruskan ke komponen.
 * @returns Fungsi `dispose` untuk melepas DOM komponen dan menghentikan seluruh efeknya.
 */
export function mount<P extends Record<string, unknown> = Record<string, unknown>>(
  Component: ComponentFn<P>,
  target: Element | DocumentFragment | string,
  props?: P,
): DisposeFn {
  const container = typeof target === 'string' ? document.querySelector(target) : target;
  if (container === null) {
    throw new Error(`Target mount "${String(target)}" tidak ditemukan di DOM.`);
  }

  const { value, dispose } = runWithScope(() => Component((props ?? {}) as P));
  const mountedNodes = normalizeNodes(value);

  for (const node of mountedNodes) {
    container.appendChild(node);
  }

  return () => {
    dispose();
    removeNodes(mountedNodes);
  };
}
