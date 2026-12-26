import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  attr,
  batch,
  bindChecked,
  bindValue,
  boundary,
  derived,
  eachBlock,
  effect,
  el,
  ifBlock,
  listen,
  mount,
  rawState,
  renderSnippet,
  snapshot,
  state,
  text,
  untrack,
} from '../src/runtime/index.js';

/**
 * Node DOM minimal untuk menguji helper `dom.ts` dan `blocks.ts` di lingkungan Node.js.
 */
class MockNode {
  /** Tipe node DOM (1 = Element, 3 = Text, 8 = Comment, 11 = DocumentFragment). */
  readonly nodeType: number;
  /** Node induk saat ini. */
  parentNode: MockNode | null = null;
  /** Daftar seluruh child node. */
  readonly childNodes: MockNode[] = [];

  /**
   * Membuat instance `MockNode` baru.
   *
   * @param nodeType - Kode tipe node DOM.
   */
  constructor(nodeType: number) {
    this.nodeType = nodeType;
  }

  /**
   * Mengembalikan sibling tepat setelah node ini, atau `null` jika paling akhir.
   */
  get nextSibling(): MockNode | null {
    if (this.parentNode === null) {
      return null;
    }
    const index = this.parentNode.childNodes.indexOf(this);
    if (index === -1 || index + 1 >= this.parentNode.childNodes.length) {
      return null;
    }
    return this.parentNode.childNodes[index + 1] ?? null;
  }

  /**
   * Mengembalikan representasi teks gabungan seluruh turunan node.
   */
  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join('');
  }

  /**
   * Menambahkan node anak ke akhir daftar childNodes.
   *
   * @param child - Node yang akan disisipkan.
   * @returns Node yang disisipkan.
   */
  appendChild(child: MockNode): MockNode {
    return this.insertBefore(child, null);
  }

  /**
   * Menyisipkan node anak tepat sebelum `refNode` (atau di akhir jika `null`).
   *
   * @param child - Node atau fragment yang disisipkan.
   * @param refNode - Node acuan posisi sisip.
   * @returns Node yang disisipkan.
   */
  insertBefore(child: MockNode, refNode: MockNode | null): MockNode {
    if (child.nodeType === 11) {
      const moved = [...child.childNodes];
      child.childNodes.length = 0;
      for (const item of moved) {
        item.parentNode = null;
        this.insertBefore(item, refNode);
      }
      return child;
    }

    if (child.parentNode !== null) {
      child.parentNode.removeChild(child);
    }

    if (refNode === null) {
      this.childNodes.push(child);
    } else {
      const refIndex = this.childNodes.indexOf(refNode);
      if (refIndex === -1) {
        this.childNodes.push(child);
      } else {
        this.childNodes.splice(refIndex, 0, child);
      }
    }

    child.parentNode = this;
    return child;
  }

  /**
   * Menghapus node anak dari daftar childNodes.
   *
   * @param child - Node anak yang akan dihapus.
   * @returns Node yang dihapus.
   */
  removeChild(child: MockNode): MockNode {
    const index = this.childNodes.indexOf(child);
    if (index !== -1) {
      this.childNodes.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }
}

/**
 * Representasi minimal `Text` node untuk pengujian.
 */
class MockText extends MockNode {
  /** Isi data teks node. */
  data: string;

  /**
   * Membuat instance `MockText`.
   *
   * @param data - Teks awal.
   */
  constructor(data: string) {
    super(3);
    this.data = data;
  }

  /**
   * Mengembalikan isi teks node ini.
   */
  override get textContent(): string {
    return this.data;
  }
}

/**
 * Representasi minimal `Comment` node sebagai anchor blok kontrol.
 */
class MockComment extends MockNode {
  /** Isi komentar. */
  data: string;

  /**
   * Membuat instance `MockComment`.
   *
   * @param data - Teks komentar.
   */
  constructor(data: string) {
    super(8);
    this.data = data;
  }

  /**
   * Comment tidak memiliki textContent yang terlihat.
   */
  override get textContent(): string {
    return '';
  }
}

/**
 * Representasi minimal `DocumentFragment`.
 */
class MockFragment extends MockNode {
  /**
   * Membuat instance `MockFragment` kosong.
   */
  constructor() {
    super(11);
  }
}

/**
 * Representasi minimal `Element` HTML lengkap dengan atribut dan event listener.
 */
class MockElement extends MockNode {
  /** Nama tag huruf besar sesuai konvensi DOM. */
  readonly tagName: string;
  /** Peta atribut HTML pada elemen. */
  private readonly attributes = new Map<string, string>();
  /** Peta event listener terdaftar per nama event. */
  private readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  /** Nilai properti `value` untuk elemen form. */
  value = '';
  /** Nilai properti `type` untuk elemen `<input>`. */
  type = 'text';
  /** Nilai properti `checked` untuk checkbox. */
  checked = false;

  /**
   * Membuat instance `MockElement`.
   *
   * @param tag - Nama tag elemen.
   */
  constructor(tag: string) {
    super(1);
    this.tagName = tag.toUpperCase();
  }

  /**
   * Mengatur nilai atribut HTML.
   *
   * @param name - Nama atribut.
   * @param value - Nilai atribut string.
   */
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  /**
   * Membaca nilai atribut HTML.
   *
   * @param name - Nama atribut.
   * @returns Nilai atribut atau `null` jika tidak ada.
   */
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  /**
   * Menghapus atribut HTML dari elemen.
   *
   * @param name - Nama atribut.
   */
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  /**
   * Memeriksa keberadaan atribut HTML.
   *
   * @param name - Nama atribut.
   * @returns `true` jika atribut terpasang.
   */
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  /**
   * Mendaftarkan event listener pada elemen.
   *
   * @param type - Nama event.
   * @param listener - Callback atau objek listener.
   */
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    let set = this.listeners.get(type);
    if (set === undefined) {
      set = new Set<EventListenerOrEventListenerObject>();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  /**
   * Melepas event listener dari elemen.
   *
   * @param type - Nama event.
   * @param listener - Callback atau objek listener.
   */
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.listeners.get(type)?.delete(listener);
  }

  /**
   * Memicu event secara sinkron untuk mensimulasikan interaksi pengguna di test.
   *
   * @param type - Nama event yang dipicu.
   */
  dispatchEvent(type: string): void {
    const set = this.listeners.get(type);
    if (set === undefined) {
      return;
    }
    const event = { type, target: this } as unknown as Event;
    for (const listener of Array.from(set)) {
      if (typeof listener === 'function') {
        listener(event);
      } else {
        listener.handleEvent(event);
      }
    }
  }
}

/**
 * Menjalankan callback dengan `globalThis.document` palsu minimal dan memulihkannya sesudahnya.
 *
 * @param run - Fungsi pengujian yang membutuhkan API `document` minimal.
 */
function withMockDocument(run: (container: MockElement) => void): void {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const container = new MockElement('div');

  const mockDocument = {
    createElement: (tag: string) => new MockElement(tag),
    createTextNode: (data: string) => new MockText(data),
    createComment: (data: string) => new MockComment(data),
    createDocumentFragment: () => new MockFragment(),
    querySelector: (selector: string) => (selector === '#app' ? container : null),
  };

  Object.defineProperty(globalThis, 'document', {
    value: mockDocument,
    configurable: true,
    writable: true,
  });

  try {
    run(container);
  } finally {
    if (prevDescriptor !== undefined) {
      Object.defineProperty(globalThis, 'document', prevDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'document');
    }
  }
}

describe('runtime signals', () => {
  it('mendukung state primitif dengan get, set, update, dan deduplikasi Object.is', () => {
    const count = state(0);
    const seen: number[] = [];

    const dispose = effect(() => {
      seen.push(count.get());
    });

    assert.deepEqual(seen, [0]);

    count.set(0);
    assert.deepEqual(seen, [0]);

    count.set(1);
    assert.deepEqual(seen, [0, 1]);

    count.update((current) => current + 4);
    assert.deepEqual(seen, [0, 1, 5]);

    dispose();
    count.set(9);
    assert.deepEqual(seen, [0, 1, 5]);
  });

  it('mendukung deep reactive Proxy pada nested object secara lazy', () => {
    const user = state<{
      profile: { name: string; age: number };
      extra?: string;
      createdAt: Date;
    }>({
      profile: { name: 'Andi', age: 20 },
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });

    const names: string[] = [];
    const keysHistory: string[][] = [];

    const disposeName = effect(() => {
      names.push(user.get().profile.name);
    });
    const disposeKeys = effect(() => {
      keysHistory.push(Object.keys(user.get()));
    });

    const firstRef = user.get().profile;
    const secondRef = user.get().profile;
    assert.equal(firstRef, secondRef);
    assert.equal(user.get().createdAt instanceof Date, true);

    user.get().profile.age = 21;
    assert.deepEqual(names, ['Andi']);

    user.get().profile.name = 'Budi';
    assert.deepEqual(names, ['Andi', 'Budi']);

    user.get().extra = 'aktif';
    assert.equal(keysHistory.length, 2);
    assert.ok(keysHistory[1]?.includes('extra'));

    delete user.get().extra;
    assert.equal(keysHistory.length, 3);
    assert.equal(keysHistory[2]?.includes('extra'), false);

    disposeName();
    disposeKeys();
  });

  it('melacak mutasi array dan menggabungkan notifikasi push/splice dalam satu flush', () => {
    const items = state<string[]>(['a', 'b']);
    const snapshots: string[] = [];

    const dispose = effect(() => {
      snapshots.push(items.get().join(','));
    });

    assert.deepEqual(snapshots, ['a,b']);

    items.get().push('c');
    assert.deepEqual(snapshots, ['a,b', 'a,b,c']);

    items.get().splice(1, 1, 'x', 'y');
    assert.deepEqual(snapshots, ['a,b', 'a,b,c', 'a,x,y,c']);

    items.get()[0] = 'z';
    assert.deepEqual(snapshots, ['a,b', 'a,b,c', 'a,x,y,c', 'z,x,y,c']);

    const popped = items.get().pop();
    assert.equal(popped, 'c');
    assert.equal(snapshots[snapshots.length - 1], 'z,x,y');

    items.get().length = 1;
    assert.equal(snapshots[snapshots.length - 1], 'z');

    dispose();
  });

  it('mendukung rawState tanpa deep proxy', () => {
    const data = rawState({ nested: { count: 1 } });
    const runs: number[] = [];

    const dispose = effect(() => {
      runs.push(data.get().nested.count);
    });

    assert.deepEqual(runs, [1]);

    data.get().nested.count = 2;
    assert.deepEqual(runs, [1]);

    data.set({ nested: { count: 3 } });
    assert.deepEqual(runs, [1, 3]);

    dispose();
  });

  it('snapshot mengembalikan salinan plain JS non-proxy yang terlepas dari state dan aman terhadap siklus', () => {
    const user = state<{
      name: string;
      tags: string[];
      meta: { active: boolean };
    }>({
      name: 'Sari',
      tags: ['satu', 'dua'],
      meta: { active: true },
    });

    const plain = snapshot(user.get());
    assert.deepEqual(plain, {
      name: 'Sari',
      tags: ['satu', 'dua'],
      meta: { active: true },
    });

    const runs: string[] = [];
    const dispose = effect(() => {
      runs.push(user.get().name);
    });

    plain.name = 'Berubah';
    plain.tags.push('tiga');
    assert.deepEqual(runs, ['Sari']);
    assert.equal(user.get().name, 'Sari');
    assert.deepEqual(user.get().tags, ['satu', 'dua']);

    user.get().meta.active = false;
    assert.equal(plain.meta.active, true);

    const cyclic: Record<string, unknown> = { label: 'node' };
    cyclic['self'] = cyclic;
    const cyclicState = state(cyclic);
    const cyclicSnap = snapshot(cyclicState.get());
    assert.equal(cyclicSnap['label'], 'node');
    assert.equal(cyclicSnap['self'], cyclicSnap);

    dispose();
  });

  it('mendukung derived berantai dan diamond graph tanpa glitch serta memoization nilai sama', () => {
    const base = state(1);
    let bRuns = 0;
    let dRuns = 0;

    const doubled = derived(() => {
      bRuns += 1;
      return base.get() * 2;
    });
    const tripled = derived(() => base.get() * 3);
    const sum = derived(() => {
      dRuns += 1;
      return doubled.get() + tripled.get();
    });
    const isPositive = derived(() => base.get() > 0);

    const sumLog: number[] = [];
    const posLog: boolean[] = [];

    const disposeSum = effect(() => {
      sumLog.push(sum.get());
    });
    const disposePos = effect(() => {
      posLog.push(isPositive.get());
    });

    assert.deepEqual(sumLog, [5]);
    assert.deepEqual(posLog, [true]);
    assert.equal(bRuns, 1);
    assert.equal(dRuns, 1);

    base.set(2);
    assert.deepEqual(sumLog, [5, 10]);
    assert.deepEqual(posLog, [true]);
    assert.equal(bRuns, 2);
    assert.equal(dRuns, 2);

    base.set(-1);
    assert.deepEqual(sumLog, [5, 10, -5]);
    assert.deepEqual(posLog, [true, false]);

    disposeSum();
    disposePos();
  });

  it('mendeteksi siklus pada derived signal', () => {
    const cyclic: { ref: ReturnType<typeof derived<number>> | null } = { ref: null };
    const self = derived<number>(() => (cyclic.ref ? cyclic.ref.get() : 0));
    cyclic.ref = self;

    assert.throws(() => self.get(), /siklus/);
  });

  it('menjalankan cleanup effect, pelacakan dinamis, cleanup nested effect, batch, dan untrack', () => {
    const toggle = state(true);
    const a = state('A0');
    const b = state('B0');
    const log: string[] = [];

    const dispose = effect(() => {
      const value = toggle.get() ? a.get() : b.get();
      log.push(`run:${value}`);
      effect(() => {
        log.push(`child:${value}`);
        return () => {
          log.push(`child-clean:${value}`);
        };
      });
      return () => {
        log.push(`clean:${value}`);
      };
    });

    assert.deepEqual(log, ['run:A0', 'child:A0']);

    a.set('A1');
    assert.deepEqual(log, [
      'run:A0',
      'child:A0',
      'clean:A0',
      'child-clean:A0',
      'run:A1',
      'child:A1',
    ]);

    toggle.set(false);
    const countAfterToggle = log.length;
    a.set('A2');
    assert.equal(log.length, countAfterToggle);

    batch(() => {
      b.set('B1');
      b.set('B2');
    });
    assert.equal(log[log.length - 1], 'child:B2');

    const untrackedRuns: number[] = [];
    const x = state(1);
    const y = state(10);
    const disposeUntrack = effect(() => {
      untrackedRuns.push(x.get() + untrack(() => y.get()));
    });
    assert.deepEqual(untrackedRuns, [11]);
    y.set(20);
    assert.deepEqual(untrackedRuns, [11]);
    x.set(2);
    assert.deepEqual(untrackedRuns, [11, 22]);

    disposeUntrack();
    dispose();
  });
});

describe('runtime dom & blocks', () => {
  it('mempertahankan class Scoped CSS pada attr dinamis, bindValue, bindChecked, dan mount', () => {
    withMockDocument((container) => {
      const cls = state('active');
      const disabled = state(false);
      const name = state('Budi');
      const accepted = state(false);
      let clicks = 0;

      const dispose = mount(() => {
        const root = el('div', 'grum-abc123');
        attr(root, 'class', () => cls.get());
        attr(root, 'disabled', () => disabled.get());

        const label = text('');
        effect(() => {
          label.data = name.get();
        });
        root.appendChild(label);

        const input = el('input') as unknown as HTMLInputElement;
        bindValue(input, name);
        root.appendChild(input as unknown as Node);

        const checkbox = el('input') as unknown as HTMLInputElement;
        checkbox.type = 'checkbox';
        bindChecked(checkbox, accepted);
        root.appendChild(checkbox as unknown as Node);

        listen(root as unknown as EventTarget, 'click', () => {
          clicks += 1;
        });

        return root as unknown as Node;
      }, '#app');

      const rootEl = container.childNodes[0] as MockElement;
      const inputEl = rootEl.childNodes[1] as MockElement;
      const checkEl = rootEl.childNodes[2] as MockElement;

      assert.equal(rootEl.getAttribute('class'), 'grum-abc123 active');
      assert.equal(rootEl.hasAttribute('disabled'), false);
      assert.equal(inputEl.value, 'Budi');
      assert.equal(checkEl.checked, false);

      cls.set('');
      disabled.set(true);
      assert.equal(rootEl.getAttribute('class'), 'grum-abc123');
      assert.equal(rootEl.hasAttribute('disabled'), true);

      inputEl.value = 'Rina';
      inputEl.dispatchEvent('input');
      assert.equal(name.get(), 'Rina');

      checkEl.checked = true;
      checkEl.dispatchEvent('change');
      assert.equal(accepted.get(), true);

      rootEl.dispatchEvent('click');
      assert.equal(clicks, 1);

      dispose();
      assert.equal(container.childNodes.length, 0);

      rootEl.dispatchEvent('click');
      assert.equal(clicks, 1);
    });
  });

  it('menjalankan ifBlock tanpa recreate DOM saat cabang tetap sama dan membersihkan efek saat berpindah', () => {
    withMockDocument((container) => {
      const show = state(1);
      const inner = state('ok');
      let branchMounts = 0;
      let branchDisposals = 0;

      const anchor = new MockComment('if');
      container.appendChild(anchor);

      const dispose = ifBlock(
        anchor as unknown as Node,
        () => show.get() > 0,
        () => {
          branchMounts += 1;
          const node = text('');
          effect(() => {
            node.data = inner.get();
            return () => {
              branchDisposals += 1;
            };
          });
          return node as unknown as Node;
        },
        () => text('kosong') as unknown as Node,
      );

      assert.equal(container.textContent, 'ok');
      assert.equal(branchMounts, 1);

      show.set(2);
      assert.equal(branchMounts, 1);

      inner.set('diperbarui');
      assert.equal(container.textContent, 'diperbarui');
      assert.equal(branchMounts, 1);

      show.set(0);
      assert.equal(container.textContent, 'kosong');
      assert.equal(branchDisposals, 2);

      dispose();
      assert.equal(container.textContent, '');
    });
  });

  it('menjalankan eachBlock keyed dengan reuse node, reorder, cabang else, dan deteksi kunci duplikat', () => {
    withMockDocument((container) => {
      const list = state([
        { id: 1, label: 'A' },
        { id: 2, label: 'B' },
      ]);
      const createdById = new Map<number, MockElement>();
      let disposedCount = 0;

      const anchor = new MockComment('each');
      container.appendChild(anchor);

      const dispose = eachBlock(
        anchor as unknown as Node,
        () => list.get(),
        (item) => item.id,
        (item, index) => {
          const id = item.get().id;
          const span = new MockElement('span');
          createdById.set(id, span);
          const node = text('');
          span.appendChild(node as unknown as MockNode);
          effect(() => {
            node.data = `${index.get()}:${item.get().label}`;
          });
          effect(() => () => {
            disposedCount += 1;
          });
          return span as unknown as Node;
        },
        () => text('empty') as unknown as Node,
      );

      const firstSpan = createdById.get(1);
      const secondSpan = createdById.get(2);
      assert.equal(container.textContent, '0:A1:B');

      list.set([
        { id: 2, label: 'B*' },
        { id: 1, label: 'A' },
        { id: 3, label: 'C' },
      ]);
      assert.equal(container.textContent, '0:B*1:A2:C');
      assert.equal(container.childNodes[0], secondSpan);
      assert.equal(container.childNodes[1], firstSpan);
      assert.equal(disposedCount, 0);

      list.set([]);
      assert.equal(container.textContent, 'empty');
      assert.equal(disposedCount, 3);

      assert.throws(() => {
        list.set([
          { id: 1, label: 'X' },
          { id: 1, label: 'Y' },
        ]);
      }, /duplikat/i);

      dispose();
    });
  });

  it('menjalankan renderSnippet dan boundary untuk menangkap error render & efek serta reset', () => {
    withMockDocument((container) => {
      const greeting = state('Halo');
      const snippetAnchor = new MockComment('snippet');
      container.appendChild(snippetAnchor);

      const disposeSnippet = renderSnippet(
        snippetAnchor as unknown as Node,
        () => text(greeting.get()) as unknown as Node,
      );
      assert.equal(container.textContent, 'Halo');
      greeting.set('Hai');
      assert.equal(container.textContent, 'Hai');
      disposeSnippet();
      assert.equal(container.textContent, '');

      const boom = state(false);
      let capturedReset: () => void = () => {};
      let resetCaptured = false;
      const boundaryAnchor = new MockComment('boundary');
      container.appendChild(boundaryAnchor);

      const disposeBoundary = boundary(
        boundaryAnchor as unknown as Node,
        () => {
          const node = text('');
          effect(() => {
            if (boom.get()) {
              throw new Error('Ledakan efek');
            }
            node.data = 'aman';
          });
          return node as unknown as Node;
        },
        (error, reset) => {
          capturedReset = reset;
          resetCaptured = true;
          const message = error instanceof Error ? error.message : String(error);
          return text(`fallback:${message}`) as unknown as Node;
        },
      );

      assert.equal(container.textContent, 'aman');

      boom.set(true);
      assert.equal(container.textContent, 'fallback:Ledakan efek');
      assert.equal(resetCaptured, true);

      boom.set(false);
      capturedReset();
      assert.equal(container.textContent, 'aman');

      disposeBoundary();
      assert.equal(container.textContent, '');
    });
  });
});
