/**
 * Fungsi pembersih efek samping yang dijalankan sebelum efek dieksekusi ulang atau dihentikan.
 */
export type CleanupFn = () => void;

/**
 * Fungsi penghenti efek atau scope reaktif yang memutus seluruh langganan dependensi.
 */
export type DisposeFn = () => void;

/**
 * Callback efek samping yang dapat mengembalikan fungsi cleanup opsional.
 */
export type EffectFn = () => void | CleanupFn;

/**
 * Antarmuka signal baca-saja (`derived` dan view read-only).
 */
export interface ReadableSignal<T> {
  /** Membaca nilai signal saat ini dan mencatat dependensi jika dipanggil di dalam konteks reaktif. */
  get(): T;
}

/**
 * Antarmuka target dua arah yang dapat dibaca dan ditulis (`bind:value` / `bind:checked`).
 */
export interface BindableTarget<T> extends ReadableSignal<T> {
  /** Menulis nilai baru ke target reaktif. */
  set(nextValue: T): void;
}

/**
 * Antarmuka signal yang dapat dibaca, ditulis, dan diperbarui (`state` dan `rawState`).
 */
export interface WritableSignal<T> extends BindableTarget<T> {
  /**
   * Memperbarui nilai signal berdasarkan nilai saat ini tanpa melacak pembacaan awal.
   *
   * @param updater - Fungsi pemeta nilai lama ke nilai baru.
   */
  update(updater: (current: T) => T): void;
}

/**
 * Status kesegaran sebuah subscriber (`derived` atau `effect`) pada grafik Push-Pull.
 */
const enum Status {
  /** Seluruh dependensi sudah terverifikasi dan tidak berubah. */
  Clean = 0,
  /** Salah satu dependensi tidak langsung berubah; perlu verifikasi versi sebelum recompute. */
  Check = 1,
  /** Dependensi langsung berubah sehingga node wajib dihitung ulang. */
  Dirty = 2,
}

/**
 * Simpul sumber dependensi yang menyimpan daftar subscriber dan nomor versi perubahan.
 */
interface SignalSource {
  /** Daftar subscriber yang sedang mengamati sumber ini. */
  subs: Set<Subscriber>;
  /** Penghitung versi yang bertambah setiap kali nilai efektif berubah. */
  version: number;
  /** Referensi `DerivedNode` jika sumber ini dimiliki oleh computed signal. */
  owner?: DerivedNode<unknown>;
}

/**
 * Kontrak umum node reaktif yang dapat melacak sumber dependensi (`derived` dan `effect`).
 */
interface Subscriber {
  /** Peta sumber dependensi beserta nomor versi saat terakhir dibaca. */
  sources: Map<SignalSource, number>;
  /** Status kesegaran node saat ini. */
  status: Status;
  /** Menandai apakah node adalah `derived` atau `effect`. */
  kind: 'derived' | 'effect';
  /** Daftar node hilir jika subscriber ini adalah `derived`. */
  derivedSource?: SignalSource;
}

/**
 * Konteks kepemilikan untuk disposal otomatis efek bersarang dan penanganan error boundary.
 */
interface Owner {
  /** Owner induk yang membungkus scope ini. */
  parent: Owner | null;
  /** Daftar fungsi disposal milik child scope/effect. */
  children: Set<DisposeFn>;
  /** Daftar fungsi cleanup yang terdaftar pada scope ini. */
  cleanups: CleanupFn[];
  /** Penanda apakah scope telah di-dispose. */
  disposed: boolean;
  /** Handler opsional untuk menangkap error runtime dari efek di dalam subtree (`boundary`). */
  onError?: (error: unknown) => boolean;
}

/**
 * Node internal untuk computed signal (`derived`).
 */
interface DerivedNode<T> extends Subscriber {
  /** Penanda jenis node `derived`. */
  kind: 'derived';
  /** Fungsi komputasi nilai turunan. */
  compute: () => T;
  /** Nilai hasil komputasi terakhir yang di-cache. */
  value: T | undefined;
  /** Menandai apakah komputasi pernah selesai minimal satu kali. */
  hasValue: boolean;
  /** Menandai apakah node sedang dalam proses evaluasi untuk mendeteksi siklus. */
  computing: boolean;
  /** Sumber dependensi milik derived ini untuk subscriber hilirnya. */
  derivedSource: SignalSource;
}

/**
 * Node internal untuk efek samping (`effect`).
 */
interface EffectNode extends Subscriber, Owner {
  /** Penanda jenis node `effect`. */
  kind: 'effect';
  /** Fungsi efek yang dijalankan saat dependensi berubah. */
  fn: EffectFn;
  /** Fungsi cleanup yang dikembalikan oleh eksekusi efek terakhir. */
  returnedCleanup: CleanupFn | null;
  /** Penanda apakah efek sedang terjadwal di antrean flush. */
  queued: boolean;
}

/**
 * Symbol penanda bahwa sebuah objek adalah Proxy reaktif Grumpilan.
 */
const IS_PROXY = Symbol('grum.isProxy');

/**
 * Symbol untuk mengakses objek asli di balik Proxy reaktif Grumpilan.
 */
const RAW_TARGET = Symbol('grum.rawTarget');

/**
 * Symbol kunci virtual untuk melacak iterasi properti/indeks (`Object.keys`, `for..of`, `.map()`).
 */
const ITERATE_KEY = Symbol('grum.iterate');

/**
 * Daftar metode mutasi Array yang dijalankan dalam `batch` dan `untrack` agar notifikasi efisien.
 */
const ARRAY_MUTATORS = new Set<string>([
  'push',
  'pop',
  'shift',
  'unshift',
  'splice',
  'sort',
  'reverse',
]);

/**
 * Batas maksimum iterasi flush efek beruntun untuk mencegah infinite loop.
 */
const MAX_FLUSH_ITERATIONS = 1000;

/**
 * Cache lemah dari objek mentah ke Proxy reaktifnya agar identitas referensi konsisten.
 */
const proxyCache = new WeakMap<object, object>();

/**
 * Peta sumber dependensi per properti untuk setiap objek mentah yang diproxy.
 */
const targetSources = new WeakMap<object, Map<PropertyKey, SignalSource>>();

/**
 * Subscriber yang sedang dieksekusi untuk pencatatan dependensi otomatis.
 */
let activeSubscriber: Subscriber | null = null;

/**
 * Owner scope yang sedang aktif untuk pendaftaran efek anak dan cleanup.
 */
let activeOwner: Owner | null = null;

/**
 * Antrean efek yang menunggu dieksekusi pada siklus flush saat ini.
 */
const pendingEffects: EffectNode[] = [];

/**
 * Kedalaman nesting panggilan `batch()` saat ini.
 */
let batchDepth = 0;

/**
 * Menandai apakah loop flush efek sedang aktif berjalan.
 */
let isFlushing = false;

/**
 * Membuat instance `SignalSource` baru.
 *
 * @param owner - Node `derived` pemilik sumber bila ada.
 * @returns Objek `SignalSource` dengan versi awal `0`.
 */
function createSource(owner?: DerivedNode<unknown>): SignalSource {
  return {
    subs: new Set<Subscriber>(),
    version: 0,
    owner,
  };
}

/**
 * Mengambil atau membuat `SignalSource` untuk pasangan objek target dan kunci properti.
 *
 * @param target - Objek mentah pemilik properti.
 * @param key - Nama atau symbol properti yang diakses.
 * @returns Objek `SignalSource` unik untuk properti tersebut.
 */
function getPropertySource(target: object, key: PropertyKey): SignalSource {
  let map = targetSources.get(target);
  if (map === undefined) {
    map = new Map<PropertyKey, SignalSource>();
    targetSources.set(target, map);
  }
  let source = map.get(key);
  if (source === undefined) {
    source = createSource();
    map.set(key, source);
  }
  return source;
}

/**
 * Mengembalikan objek mentah asli apabila nilai adalah Proxy reaktif Grumpilan.
 *
 * @param value - Nilai yang mungkin berupa Proxy reaktif.
 * @returns Objek mentah asli atau nilai awal jika bukan Proxy.
 */
function toRaw<T>(value: T): T {
  if (typeof value === 'object' && value !== null && IS_PROXY in value) {
    return (value as Record<symbol, unknown>)[RAW_TARGET] as T;
  }
  return value;
}

/**
 * Memeriksa apakah suatu nilai layak dibungkus dengan deep reactive Proxy (plain object atau array).
 *
 * @param value - Nilai yang akan diperiksa.
 * @returns `true` jika nilai adalah plain object atau array yang belum menjadi Proxy.
 */
function isProxyable(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (IS_PROXY in value) {
    return false;
  }
  if (Array.isArray(value)) {
    return true;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/**
 * Mencatat langganan `activeSubscriber` terhadap suatu `SignalSource`.
 *
 * @param source - Sumber dependensi yang sedang dibaca.
 */
function trackSource(source: SignalSource): void {
  if (activeSubscriber === null) {
    return;
  }
  if (!activeSubscriber.sources.has(source)) {
    source.subs.add(activeSubscriber);
  }
  activeSubscriber.sources.set(source, source.version);
}

/**
 * Melepaskan seluruh langganan sumber dependensi milik sebuah subscriber.
 *
 * @param subscriber - Subscriber yang akan dibersihkan dependensinya.
 */
function clearSources(subscriber: Subscriber): void {
  for (const source of subscriber.sources.keys()) {
    source.subs.delete(subscriber);
  }
  subscriber.sources.clear();
}

/**
 * Menjadwalkan propagasi perubahan ke subscriber turunan secara Push-Pull.
 *
 * @param source - Sumber dependensi yang berubah.
 * @param isDirect - `true` jika dipicu langsung dari sumber yang berubah, `false` untuk propagasi transitif.
 */
function markSubscribers(source: SignalSource, isDirect: boolean): void {
  for (const sub of source.subs) {
    if (sub === activeSubscriber && sub.kind === 'effect') {
      continue;
    }

    if (sub.kind === 'derived') {
      const nextStatus = isDirect ? Status.Dirty : Status.Check;
      if (sub.status < nextStatus) {
        sub.status = nextStatus;
      }
      if (sub.derivedSource !== undefined) {
        markSubscribers(sub.derivedSource, false);
      }
    } else {
      const effectNode = sub as EffectNode;
      const nextStatus = isDirect ? Status.Dirty : Status.Check;
      if (effectNode.status < nextStatus) {
        effectNode.status = nextStatus;
      }
      if (!effectNode.disposed && !effectNode.queued) {
        effectNode.queued = true;
        pendingEffects.push(effectNode);
      }
    }
  }
}

/**
 * Menambah versi suatu `SignalSource`, menandai subscriber hilir, dan memicu flush jika tidak dalam batch.
 *
 * @param source - Sumber dependensi yang baru mengalami mutasi.
 */
function notifySource(source: SignalSource): void {
  source.version += 1;
  markSubscribers(source, true);
  if (batchDepth === 0) {
    flushEffects();
  }
}

/**
 * Memicu notifikasi mutasi untuk properti tertentu pada objek mentah bila ada pengamat.
 *
 * @param target - Objek mentah tempat mutasi terjadi.
 * @param key - Kunci properti yang berubah.
 */
function notifyProperty(target: object, key: PropertyKey): void {
  const map = targetSources.get(target);
  if (map === undefined) {
    return;
  }
  const source = map.get(key);
  if (source !== undefined) {
    notifySource(source);
  }
}

/**
 * Meneruskan error ke `onError` milik owner terdekat (dipakai oleh `boundary`).
 *
 * @param owner - Owner awal tempat error terjadi.
 * @param error - Nilai error yang dilempar.
 * @returns `true` jika error berhasil ditangkap oleh salah satu ancestor boundary.
 */
function dispatchError(owner: Owner | null, error: unknown): boolean {
  let current = owner;
  while (current !== null) {
    if (current.onError !== undefined && current.onError(error)) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

/**
 * Mengevaluasi ulang `DerivedNode` apabila statusnya `Dirty` atau salah satu sumbernya berubah.
 *
 * @param node - Node computed signal yang akan diperiksa.
 */
function updateDerived<T>(node: DerivedNode<T>): void {
  if (node.computing) {
    throw new Error('Terdeteksi siklus reaktivitas pada derived signal.');
  }

  if (node.status === Status.Clean && node.hasValue) {
    return;
  }

  if (node.status === Status.Check && node.hasValue && !hasSourceChanged(node)) {
    node.status = Status.Clean;
    return;
  }

  clearSources(node);
  const prevSubscriber = activeSubscriber;
  const prevOwner = activeOwner;
  node.computing = true;
  activeSubscriber = node;
  activeOwner = null;

  try {
    const nextValue = node.compute();
    const changed = !node.hasValue || !Object.is(node.value, nextValue);
    node.value = nextValue;
    node.status = Status.Clean;
    if (node.hasValue && changed) {
      node.derivedSource.version += 1;
    }
    node.hasValue = true;
  } finally {
    node.computing = false;
    activeSubscriber = prevSubscriber;
    activeOwner = prevOwner;
  }
}

/**
 * Memeriksa apakah salah satu sumber dependensi sebuah subscriber benar-benar berubah versinya.
 *
 * @param subscriber - Subscriber berstatus `Check`.
 * @returns `true` jika minimal satu sumber memiliki versi berbeda setelah diperbarui.
 */
function hasSourceChanged(subscriber: Subscriber): boolean {
  for (const [source, seenVersion] of subscriber.sources) {
    if (source.owner !== undefined) {
      updateDerived(source.owner);
    }
    if (source.version !== seenVersion) {
      return true;
    }
  }
  return false;
}

/**
 * Membersihkan child scope, fungsi cleanup terdaftar, dan cleanup hasil efek pada sebuah `Owner`.
 *
 * @param owner - Scope pemilik yang akan dibersihkan.
 */
function cleanupOwner(owner: Owner): void {
  const children = Array.from(owner.children);
  owner.children.clear();
  for (let i = children.length - 1; i >= 0; i -= 1) {
    const disposeChild = children[i];
    if (disposeChild !== undefined) {
      disposeChild();
    }
  }

  const cleanups = owner.cleanups.splice(0);
  for (let i = cleanups.length - 1; i >= 0; i -= 1) {
    const cleanup = cleanups[i];
    if (cleanup !== undefined) {
      cleanup();
    }
  }
}

/**
 * Menjalankan satu eksekusi `EffectNode` beserta siklus cleanup sebelumnya.
 *
 * @param node - Node efek yang akan dieksekusi.
 */
function runEffect(node: EffectNode): void {
  if (node.disposed) {
    return;
  }

  const prevCleanup = node.returnedCleanup;
  node.returnedCleanup = null;
  if (prevCleanup !== null) {
    prevCleanup();
  }

  cleanupOwner(node);
  clearSources(node);

  node.status = Status.Clean;
  const prevSubscriber = activeSubscriber;
  const prevOwner = activeOwner;
  activeSubscriber = node;
  activeOwner = node;

  try {
    const maybeCleanup = node.fn();
    if (typeof maybeCleanup === 'function') {
      if (node.disposed) {
        maybeCleanup();
      } else {
        node.returnedCleanup = maybeCleanup;
      }
    }
  } catch (error) {
    if (!dispatchError(node.parent, error)) {
      throw error;
    }
  } finally {
    activeSubscriber = prevSubscriber;
    activeOwner = prevOwner;
  }
}

/**
 * Mengosongkan antrean efek secara berurutan dengan perlindungan batas iterasi.
 */
function flushEffects(): void {
  if (isFlushing) {
    return;
  }

  isFlushing = true;
  let iterations = 0;

  try {
    while (pendingEffects.length > 0) {
      iterations += 1;
      if (iterations > MAX_FLUSH_ITERATIONS) {
        pendingEffects.length = 0;
        throw new Error('Terdeteksi loop reaktivitas tak terbatas pada effect.');
      }

      const node = pendingEffects.shift();
      if (node === undefined) {
        continue;
      }
      node.queued = false;

      if (node.disposed) {
        continue;
      }

      if (node.status === Status.Clean) {
        continue;
      }

      if (node.status === Status.Check) {
        if (!hasSourceChanged(node)) {
          node.status = Status.Clean;
          continue;
        }
      }

      runEffect(node);
    }
  } finally {
    isFlushing = false;
  }
}

/**
 * Membungkus plain object atau array menjadi deep reactive Proxy secara lazy.
 *
 * @param target - Objek atau array mentah yang akan diproxy.
 * @returns Proxy reaktif yang berkorespondensi dengan `target`.
 */
function toReactiveProxy<T extends object>(target: T): T {
  const existing = proxyCache.get(target);
  if (existing !== undefined) {
    return existing as T;
  }

  const proxy = new Proxy(target, {
    get(raw, key, receiver): unknown {
      if (key === IS_PROXY) {
        return true;
      }
      if (key === RAW_TARGET) {
        return raw;
      }

      if (Array.isArray(raw) && typeof key === 'string' && ARRAY_MUTATORS.has(key)) {
        const method = Reflect.get(raw, key, raw) as unknown;
        if (typeof method === 'function') {
          return (...args: unknown[]): unknown =>
            batch(() =>
              untrack(() => (method as (...innerArgs: unknown[]) => unknown).apply(receiver, args)),
            );
        }
      }

      trackSource(getPropertySource(raw, key));
      const value = Reflect.get(raw, key, raw) as unknown;

      const descriptor = Object.getOwnPropertyDescriptor(raw, key);
      if (descriptor !== undefined && !descriptor.configurable && !descriptor.writable) {
        return value;
      }

      return isProxyable(value) ? toReactiveProxy(value) : value;
    },

    set(raw, key, value): boolean {
      const nextRaw = toRaw(value);
      const hadKey = Object.prototype.hasOwnProperty.call(raw, key);
      const prevValue = Reflect.get(raw, key, raw) as unknown;
      const isArr = Array.isArray(raw);
      const prevLength = isArr ? raw.length : 0;

      const succeeded = Reflect.set(raw, key, nextRaw, raw);
      if (!succeeded) {
        return false;
      }

      batch(() => {
        if (!hadKey) {
          notifyProperty(raw, key);
          notifyProperty(raw, ITERATE_KEY);
          if (isArr && key !== 'length' && raw.length !== prevLength) {
            notifyProperty(raw, 'length');
          }
        } else if (!Object.is(prevValue, nextRaw)) {
          notifyProperty(raw, key);
          if (isArr && key === 'length') {
            const nextLength = raw.length;
            for (let i = nextLength; i < prevLength; i += 1) {
              notifyProperty(raw, String(i));
            }
            notifyProperty(raw, ITERATE_KEY);
          }
        }
      });

      return true;
    },

    deleteProperty(raw, key): boolean {
      const hadKey = Object.prototype.hasOwnProperty.call(raw, key);
      const deleted = Reflect.deleteProperty(raw, key);
      if (deleted && hadKey) {
        batch(() => {
          notifyProperty(raw, key);
          notifyProperty(raw, ITERATE_KEY);
          if (Array.isArray(raw)) {
            notifyProperty(raw, 'length');
          }
        });
      }
      return deleted;
    },

    has(raw, key): boolean {
      trackSource(getPropertySource(raw, key));
      return Reflect.has(raw, key);
    },

    ownKeys(raw): ArrayLike<string | symbol> {
      trackSource(getPropertySource(raw, ITERATE_KEY));
      return Reflect.ownKeys(raw);
    },
  });

  proxyCache.set(target, proxy);
  return proxy;
}

/**
 * Menjalankan callback tanpa mencatat pembacaan signal ke subscriber yang sedang aktif.
 *
 * @param fn - Fungsi yang akan dijalankan tanpa dependency tracking.
 * @returns Nilai kembalian dari `fn`.
 */
export function untrack<T>(fn: () => T): T {
  const prev = activeSubscriber;
  activeSubscriber = null;
  try {
    return fn();
  } finally {
    activeSubscriber = prev;
  }
}

/**
 * Mengelompokkan beberapa mutasi signal agar efek hanya di-flush satu kali di akhir blok.
 *
 * @param fn - Fungsi berisi satu atau lebih mutasi signal.
 * @returns Nilai kembalian dari `fn`.
 */
export function batch<T>(fn: () => T): T {
  batchDepth += 1;
  try {
    return fn();
  } finally {
    batchDepth -= 1;
    if (batchDepth === 0) {
      flushEffects();
    }
  }
}

/**
 * Mendaftarkan fungsi cleanup pada owner scope yang sedang aktif.
 *
 * @param fn - Fungsi pembersih yang akan dipanggil saat scope di-dispose atau dieksekusi ulang.
 */
export function onCleanup(fn: CleanupFn): void {
  if (activeOwner !== null && !activeOwner.disposed) {
    activeOwner.cleanups.push(fn);
  }
}

/**
 * Opsi konfigurasi scope kepemilikan saat menjalankan `runWithScope`.
 */
export interface ScopeOptions {
  /** Handler opsional penangkap error runtime dari efek di dalam scope ini. */
  onError?: (error: unknown) => boolean;
  /** Jika `false`, scope tetap mewarisi rantai `onError` induk tetapi tidak di-dispose otomatis saat efek induk re-run. */
  autoDispose?: boolean;
}

/**
 * Menjalankan fungsi di dalam owner scope baru yang terisolasi untuk disposal dan error boundary.
 *
 * @param fn - Fungsi yang membangun subtree DOM atau efek reaktif.
 * @param options - Opsi error handler atau pelekatan disposal ke scope induk.
 * @returns Pasangan fungsi `dispose` milik scope dan nilai kembalian `fn`.
 */
export function runWithScope<T>(
  fn: () => T,
  options?: ScopeOptions,
): { value: T; dispose: DisposeFn } {
  const autoDispose = options?.autoDispose ?? true;
  const owner: Owner = {
    parent: activeOwner,
    children: new Set<DisposeFn>(),
    cleanups: [],
    disposed: false,
    onError: options?.onError,
  };

  const dispose: DisposeFn = () => {
    if (owner.disposed) {
      return;
    }
    owner.disposed = true;
    if (autoDispose && owner.parent !== null) {
      owner.parent.children.delete(dispose);
    }
    cleanupOwner(owner);
  };

  if (autoDispose && owner.parent !== null) {
    owner.parent.children.add(dispose);
  }

  const prevOwner = activeOwner;
  activeOwner = owner;
  try {
    const value = fn();
    return { value, dispose };
  } catch (error) {
    dispose();
    throw error;
  } finally {
    activeOwner = prevOwner;
  }
}

/**
 * Membuat signal reaktif mendalam (deep reactive Proxy untuk plain object dan array secara lazy).
 *
 * @param initialValue - Nilai awal signal.
 * @returns Objek `WritableSignal<T>` dengan metode `get()`, `set()`, dan `update()`.
 */
export function state<T>(initialValue: T): WritableSignal<T> {
  const source = createSource();
  let currentRaw = toRaw(initialValue);

  const signal: WritableSignal<T> = {
    get(): T {
      trackSource(source);
      return isProxyable(currentRaw) ? toReactiveProxy(currentRaw) : currentRaw;
    },
    set(nextValue: T): void {
      const nextRaw = toRaw(nextValue);
      if (!Object.is(currentRaw, nextRaw)) {
        currentRaw = nextRaw;
        notifySource(source);
      }
    },
    update(updater: (current: T) => T): void {
      signal.set(updater(untrack(() => signal.get())));
    },
  };

  return signal;
}

/**
 * Membuat signal reaktif dangkal tanpa deep Proxy, ideal untuk data besar atau objek eksternal.
 *
 * @param initialValue - Nilai awal signal.
 * @returns Objek `WritableSignal<T>` yang hanya bereaksi saat referensi nilai diganti lewat `set()`.
 */
export function rawState<T>(initialValue: T): WritableSignal<T> {
  const source = createSource();
  let currentValue = initialValue;

  const signal: WritableSignal<T> = {
    get(): T {
      trackSource(source);
      return currentValue;
    },
    set(nextValue: T): void {
      if (!Object.is(currentValue, nextValue)) {
        currentValue = nextValue;
        notifySource(source);
      }
    },
    update(updater: (current: T) => T): void {
      signal.set(updater(currentValue));
    },
  };

  return signal;
}

/**
 * Menyalin nilai reaktif menjadi plain object/array JavaScript biasa tanpa Proxy.
 *
 * @param value - Nilai yang mungkin merupakan Proxy reaktif atau struktur bersarang.
 * @param seen - Peta internal untuk menangani referensi siklik secara aman.
 * @returns Salinan plain JS object/array yang terpisah dari reaktivitas.
 */
function cloneSnapshot<T>(value: T, seen: WeakMap<object, unknown>): T {
  const raw = toRaw(value);
  if (typeof raw !== 'object' || raw === null) {
    return raw;
  }

  if (seen.has(raw)) {
    return seen.get(raw) as T;
  }

  if (Array.isArray(raw)) {
    const copy: unknown[] = [];
    seen.set(raw, copy);
    for (let i = 0; i < raw.length; i += 1) {
      copy[i] = cloneSnapshot(raw[i], seen);
    }
    return copy as T;
  }

  const proto = Object.getPrototypeOf(raw) as object | null;
  if (proto === Object.prototype || proto === null) {
    const copy: Record<string, unknown> = proto === null ? Object.create(null) : {};
    seen.set(raw, copy);
    for (const key of Object.keys(raw)) {
      copy[key] = cloneSnapshot((raw as Record<string, unknown>)[key], seen);
    }
    return copy as T;
  }

  return raw;
}

/**
 * Mengembalikan salinan non-reaktif (plain JS object/array) dari suatu nilai state.
 *
 * @param value - Nilai state yang akan disalin (misalnya hasil `obj.get()`).
 * @returns Salinan plain JavaScript tanpa Proxy yang aman dikirim ke API eksternal atau di-log.
 */
export function snapshot<T>(value: T): T {
  return cloneSnapshot(value, new WeakMap<object, unknown>());
}

/**
 * Membuat computed signal yang dihitung secara lazy dan otomatis melacak dependensinya.
 *
 * @param fn - Fungsi penghitung nilai turunan.
 * @returns Objek `ReadableSignal<T>` yang hanya dievaluasi ulang ketika dependensinya berubah.
 */
export function derived<T>(fn: () => T): ReadableSignal<T> {
  const node: DerivedNode<T> = {
    kind: 'derived',
    compute: fn,
    value: undefined,
    hasValue: false,
    computing: false,
    sources: new Map<SignalSource, number>(),
    status: Status.Dirty,
    derivedSource: undefined as unknown as SignalSource,
  };
  node.derivedSource = createSource(node as DerivedNode<unknown>);

  return {
    get(): T {
      updateDerived(node);
      trackSource(node.derivedSource);
      return node.value as T;
    },
  };
}

/**
 * Menjalankan efek samping reaktif yang otomatis melacak dependensi dan mendukung fungsi cleanup.
 *
 * @param fn - Fungsi efek yang dapat mengembalikan fungsi cleanup (`return () => ...`).
 * @returns Fungsi `dispose` untuk menghentikan efek dan menjalankan cleanup terakhir.
 */
export function effect(fn: EffectFn): DisposeFn {
  const node: EffectNode = {
    kind: 'effect',
    fn,
    sources: new Map<SignalSource, number>(),
    status: Status.Clean,
    parent: activeOwner,
    children: new Set<DisposeFn>(),
    cleanups: [],
    disposed: false,
    returnedCleanup: null,
    queued: false,
  };

  const dispose: DisposeFn = () => {
    if (node.disposed) {
      return;
    }
    node.disposed = true;
    if (node.parent !== null) {
      node.parent.children.delete(dispose);
    }

    const prevCleanup = node.returnedCleanup;
    node.returnedCleanup = null;
    if (prevCleanup !== null) {
      prevCleanup();
    }

    cleanupOwner(node);
    clearSources(node);
  };

  if (node.parent !== null) {
    node.parent.children.add(dispose);
  }

  runEffect(node);
  return dispose;
}
