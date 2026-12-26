import { normalizeNodes, removeNodes, type RenderOutput } from './dom.js';
import {
  effect,
  onCleanup,
  rawState,
  runWithScope,
  untrack,
  type DisposeFn,
  type ReadableSignal,
  type WritableSignal,
} from './signals.js';

/**
 * Menyisipkan daftar node tepat sebelum node anchor apabila anchor terpasang pada DOM.
 *
 * @param anchor - Node penanda posisi sisip di dalam parent DOM.
 * @param nodes - Daftar node DOM yang akan disisipkan secara berurutan.
 */
function insertBeforeAnchor(anchor: Node, nodes: Node[]): void {
  const parent = anchor.parentNode;
  if (parent === null) {
    return;
  }
  for (const node of nodes) {
    parent.insertBefore(node, anchor);
  }
}

/**
 * Mengatur urutan node milik daftar entry `{#each}` tepat sebelum node anchor dengan pemindahan minimal.
 *
 * @param anchor - Node penanda akhir blok `{#each}`.
 * @param nodeGroups - Daftar grup node DOM per item sesuai urutan terbaru.
 */
function reorderBeforeAnchor(anchor: Node, nodeGroups: Node[][]): void {
  const parent = anchor.parentNode;
  if (parent === null) {
    return;
  }

  let cursor: Node = anchor;
  for (let i = nodeGroups.length - 1; i >= 0; i -= 1) {
    const group = nodeGroups[i];
    if (group === undefined) {
      continue;
    }
    for (let j = group.length - 1; j >= 0; j -= 1) {
      const node = group[j];
      if (node === undefined) {
        continue;
      }
      if (node.nextSibling !== cursor) {
        parent.insertBefore(node, cursor);
      }
      cursor = node;
    }
  }
}

/**
 * Menjalankan blok kondisional `{#if} / {:else if} / {:else}` di depan node anchor.
 *
 * @param anchor - Node penanda posisi blok di dalam DOM.
 * @param condition - Getter reaktif penentu cabang aktif.
 * @param renderTrue - Fungsi renderer ketika kondisi bernilai truthy.
 * @param renderFalse - Fungsi renderer opsional ketika kondisi bernilai falsy.
 * @returns Fungsi `dispose` untuk membersihkan cabang aktif dan efek kondisional.
 */
export function ifBlock(
  anchor: Node,
  condition: () => unknown,
  renderTrue: () => RenderOutput,
  renderFalse?: () => RenderOutput,
): DisposeFn {
  let currentBranch: -1 | 0 | 1 = -1;
  let branchNodes: Node[] = [];
  let branchDispose: DisposeFn | null = null;

  const teardownBranch = (): void => {
    if (branchDispose !== null) {
      branchDispose();
      branchDispose = null;
    }
    if (branchNodes.length > 0) {
      removeNodes(branchNodes);
      branchNodes = [];
    }
  };

  onCleanup(teardownBranch);

  const disposeEffect = effect(() => {
    const nextBranch: 0 | 1 = Boolean(condition()) ? 1 : 0;
    if (nextBranch === currentBranch) {
      return;
    }

    teardownBranch();
    currentBranch = nextBranch;

    const renderer = nextBranch === 1 ? renderTrue : renderFalse;
    if (renderer === undefined) {
      return;
    }

    const { value, dispose } = untrack(() =>
      runWithScope(renderer, { autoDispose: false }),
    );
    branchDispose = dispose;
    branchNodes = normalizeNodes(value);
    insertBeforeAnchor(anchor, branchNodes);
  });

  return () => {
    disposeEffect();
    teardownBranch();
  };
}

/**
 * Catatan internal satu item aktif di dalam blok `{#each}`.
 */
interface EachEntry<T> {
  /** Kunci unik item untuk rekonsiliasi DOM. */
  key: unknown;
  /** Signal item yang diperbarui ketika data berubah dengan kunci sama. */
  itemSignal: WritableSignal<T>;
  /** Signal indeks posisi item saat ini. */
  indexSignal: WritableSignal<number>;
  /** Daftar node DOM yang dimiliki item ini. */
  nodes: Node[];
  /** Fungsi cleanup owner scope item ini. */
  dispose: DisposeFn;
}

/**
 * Menjalankan blok iterasi `{#each list as item, index (key)} ... {:else} ... {/each}`.
 *
 * @param anchor - Node penanda posisi akhir blok `{#each}` di dalam DOM.
 * @param getList - Getter reaktif yang mengembalikan daftar item iterabel atau array.
 * @param getKey - Fungsi pembuat kunci unik item, atau `null`/`undefined` untuk menggunakan indeks.
 * @param renderItem - Renderer satu item yang menerima signal `item` dan `index`.
 * @param renderEmpty - Renderer cabang `{:else}` opsional ketika daftar kosong.
 * @returns Fungsi `dispose` untuk membersihkan seluruh item dan efek iterasi.
 */
export function eachBlock<T>(
  anchor: Node,
  getList: () => readonly T[] | Iterable<T>,
  getKey: ((item: T, index: number) => unknown) | null | undefined,
  renderItem: (item: ReadableSignal<T>, index: ReadableSignal<number>) => RenderOutput,
  renderEmpty?: () => RenderOutput,
): DisposeFn {
  let entriesByKey = new Map<unknown, EachEntry<T>>();
  let emptyNodes: Node[] = [];
  let emptyDispose: DisposeFn | null = null;

  const teardownEmpty = (): void => {
    if (emptyDispose !== null) {
      emptyDispose();
      emptyDispose = null;
    }
    if (emptyNodes.length > 0) {
      removeNodes(emptyNodes);
      emptyNodes = [];
    }
  };

  const teardownEntries = (): void => {
    for (const entry of entriesByKey.values()) {
      entry.dispose();
      removeNodes(entry.nodes);
    }
    entriesByKey.clear();
  };

  onCleanup(() => {
    teardownEmpty();
    teardownEntries();
  });

  const disposeEffect = effect(() => {
    const rawList = getList();
    const items = Array.isArray(rawList) ? rawList : Array.from(rawList);

    if (items.length === 0) {
      teardownEntries();
      if (renderEmpty !== undefined && emptyDispose === null) {
        const { value, dispose } = untrack(() =>
          runWithScope(renderEmpty, { autoDispose: false }),
        );
        emptyDispose = dispose;
        emptyNodes = normalizeNodes(value);
        insertBeforeAnchor(anchor, emptyNodes);
      }
      return;
    }

    teardownEmpty();

    const nextEntries = new Map<unknown, EachEntry<T>>();
    const orderedNodeGroups: Node[][] = [];

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i] as T;
      const key = getKey ? getKey(item, i) : i;

      if (nextEntries.has(key)) {
        throw new Error(`Kunci duplikat terdeteksi pada blok {#each}: "${String(key)}".`);
      }

      const existing = entriesByKey.get(key);
      if (existing !== undefined) {
        existing.itemSignal.set(item);
        existing.indexSignal.set(i);
        nextEntries.set(key, existing);
        orderedNodeGroups.push(existing.nodes);
        entriesByKey.delete(key);
      } else {
        const itemSignal = rawState<T>(item);
        const indexSignal = rawState<number>(i);
        const { value, dispose } = untrack(() =>
          runWithScope(() => renderItem(itemSignal, indexSignal), { autoDispose: false }),
        );
        const nodes = normalizeNodes(value);
        const entry: EachEntry<T> = {
          key,
          itemSignal,
          indexSignal,
          nodes,
          dispose,
        };
        nextEntries.set(key, entry);
        orderedNodeGroups.push(nodes);
      }
    }

    for (const staleEntry of entriesByKey.values()) {
      staleEntry.dispose();
      removeNodes(staleEntry.nodes);
    }

    entriesByKey = nextEntries;
    reorderBeforeAnchor(anchor, orderedNodeGroups);
  });

  return () => {
    disposeEffect();
    teardownEmpty();
    teardownEntries();
  };
}

/**
 * Merender hasil `{@render nama(arg)}` secara reaktif tepat sebelum node anchor.
 *
 * @param anchor - Node penanda posisi sisip snippet di dalam DOM.
 * @param render - Fungsi yang mengembalikan output DOM hasil pemanggilan snippet.
 * @returns Fungsi `dispose` untuk melepas DOM snippet dan efek di dalamnya.
 */
export function renderSnippet(anchor: Node, render: () => RenderOutput): DisposeFn {
  let snippetNodes: Node[] = [];
  let snippetDispose: DisposeFn | null = null;

  const teardown = (): void => {
    if (snippetDispose !== null) {
      snippetDispose();
      snippetDispose = null;
    }
    if (snippetNodes.length > 0) {
      removeNodes(snippetNodes);
      snippetNodes = [];
    }
  };

  onCleanup(teardown);

  const disposeEffect = effect(() => {
    teardown();
    const { value, dispose } = runWithScope(render, { autoDispose: false });
    snippetDispose = dispose;
    snippetNodes = normalizeNodes(value);
    insertBeforeAnchor(anchor, snippetNodes);
  });

  return () => {
    disposeEffect();
    teardown();
  };
}

/**
 * Menjalankan `<grum:boundary>` untuk menangkap error render maupun efek pada subtree anak.
 *
 * @param anchor - Node penanda posisi sisip boundary di dalam DOM.
 * @param renderChildren - Fungsi renderer subtree utama yang dilindungi.
 * @param renderFailed - Renderer fallback opsional ketika error tertangkap, menerima `(error, reset)`.
 * @returns Fungsi `dispose` untuk melepas subtree aktif dan fallback boundary.
 */
export function boundary(
  anchor: Node,
  renderChildren: () => RenderOutput,
  renderFailed?: (error: unknown, reset: () => void) => RenderOutput,
): DisposeFn {
  let activeNodes: Node[] = [];
  let activeDispose: DisposeFn | null = null;
  let disposed = false;
  let inFallback = false;

  const teardownActive = (): void => {
    if (activeDispose !== null) {
      activeDispose();
      activeDispose = null;
    }
    if (activeNodes.length > 0) {
      removeNodes(activeNodes);
      activeNodes = [];
    }
  };

  const showFallback = (error: unknown): void => {
    if (disposed || inFallback) {
      throw error;
    }
    teardownActive();
    inFallback = true;

    if (renderFailed === undefined) {
      return;
    }

    const { value, dispose } = untrack(() =>
      runWithScope(() => renderFailed(error, reset), { autoDispose: false }),
    );
    activeDispose = dispose;
    activeNodes = normalizeNodes(value);
    insertBeforeAnchor(anchor, activeNodes);
  };

  const mountChildren = (): void => {
    teardownActive();
    inFallback = false;

    try {
      const { value, dispose } = untrack(() =>
        runWithScope(renderChildren, {
          autoDispose: false,
          onError: (error) => {
            showFallback(error);
            return true;
          },
        }),
      );
      if (!inFallback) {
        activeDispose = dispose;
        activeNodes = normalizeNodes(value);
        insertBeforeAnchor(anchor, activeNodes);
      } else {
        dispose();
      }
    } catch (error) {
      showFallback(error);
    }
  };

  const reset = (): void => {
    if (disposed) {
      return;
    }
    mountChildren();
  };

  const disposeBoundary: DisposeFn = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    teardownActive();
  };

  onCleanup(disposeBoundary);
  mountChildren();
  return disposeBoundary;
}
