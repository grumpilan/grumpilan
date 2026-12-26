# Compiler `.grum` & Runtime Signals

Dokumen ini menjelaskan cara kerja internal tahap kompilasi (`src/compiler/`) dan mekanisme *fine-grained reactivity* tanpa Virtual DOM pada `src/runtime/`.

---

## 1. Pipeline Compiler (`src/compiler/`)

`compileGrum(source, options)` mengoordinasikan lima modul deterministik:

### 1.1 `hash.ts`
Menghasilkan class scope 6 karakter heksadesimal (`grum-<6hex>`) menggunakan SHA-256 terhadap path file yang dinormalisasi ke separator `/` agar hash identik antara Windows dan POSIX.

### 1.2 `parse.ts`
Pemindai karakter (bukan regex rapuh) yang memisahkan `<script>` (mendukung `lang="ts"`), `<style>` (boleh lebih dari satu blok), dan markup template. Tag di dalam komentar HTML (`<!-- ... -->`) diabaikan, sementara tag tak tertutup atau lebih dari satu blok `<script>` menghasilkan error dengan nomor baris.

### 1.3 `scope-css.ts`
Tokenizer/parser CSS ringan yang:
- Memecah daftar selector pada koma level atas dan compound selector di luar `(...)`/`[...]`.
- Menyisipkan `.grum-<hash>` sebelum pseudo-class (`:hover`) atau pseudo-element (`::before`).
- Membuka `:global(...)` (termasuk tanda kurung bersarang seperti `:global(a:not(.disabled))`) tanpa menambahkan hash.
- Memproses isi `@media`, `@supports`, `@layer`, `@container`, `@scope`, dan `@starting-style` secara rekursif.
- Membiarkan `@keyframes` (`from`/`to`/`50%`) dan `@font-face` tetap utuh.

### 1.4 `transform-js.ts`
Transformasi berbasis AST (`acorn`) + edit presisi berbasis offset (`magic-string`):

1. **Stripping TypeScript (`lang="ts"` atau `.grum.ts`):**
   Memanggil `esbuild.transformSync` dengan `loader: 'ts'` dan `tsconfigRaw.compilerOptions.verbatimModuleSyntax: true`. Opsi ini wajib agar value import seperti `import Card from './Card.grum'` yang hanya direferensikan di template tidak terhapus sebagai "unused import", sementara `import type` tetap dihilangkan.
2. **Pemilihan Alias Runtime:**
   Default memakai `$`; otomatis beralih ke `__grum` apabila pengguna sudah mendeklarasikan identifier top-level `$`.
3. **Pelacakan Scope Leksikal (`scopes` stack):**
   Setiap binding diklasifikasikan sebagai `'state'`, `'derived'`, `'prop'`, `'bindable'`, atau `'plain'`. Shadowing pada parameter fungsi, blok `let`/`const`, `catch`, `for..of`, dan non-computed property (`obj.count`) dihormati.
4. **Aturan Transformasi Runes:**
   - `let x = $state(init)` → `const x = $.state(init)`
   - `let x = $state.raw(init)` → `const x = $.rawState(init)`
   - `$state.snapshot(expr)` → `$.snapshot(expr)`
   - `let y = $derived(expr)` → `const y = $.derived(() => (expr))`
   - `let y = $derived.by(fn)` → `const y = $.derived(fn)`
   - `$effect(fn)` → `$.effect(fn)`
   - `let { a = 1, b = $bindable(0), ...rest } = $props()` → turunan reaktif berbasis `__props` (getter untuk props biasa, getter+setter dengan fallback state lokal untuk `$bindable`).
   - Pembacaan signal → `.get()`, assignment `=` → `.set()`, compound assignment `+=` → `.update((__v) => __v + (...))`, statement `x++` → `x.update((__v) => __v + 1)`, ekspresi prefix/postfix `x++` → IIFE dengan `$.untrack`.
   - Object shorthand `{ count }` → `{ count: count.get() }`.
5. **Hoisting Import:**
   Seluruh `ImportDeclaration` top-level dipisahkan ke array `imports` agar tetap berada di level modul (di luar `export default function (__props = {})`).
6. **Ekspresi Template (`transformExpression`):**
   Memakai ulang `runAstTransform` dengan pembungkus ekspresi `(${expr})` untuk mentransformasi setiap ekspresi di template secara aman terhadap binding lokal.

### 1.5 `transform-tpl.ts`
Parser *recursive-descent* + generator kode DOM:
- Elemen HTML menerima `$.el(tag, scopeClass)` (bila komponen memiliki CSS) dan `$.attr` yang otomatis menjaga `scopeClass` saat atribut `class` berubah dinamis.
- `on*` dikompilasi ke `$.listen`, `bind:value` ke `$.bindValue`, dan `bind:checked` ke `$.bindChecked`.
- Komponen PascalCase menerima object props berbasis `get` (dan `get`/`set` untuk `bind:<prop>`), snippet bernama sebagai prop fungsi, serta children selain snippet sebagai prop `children`.
- `{#if}/{:else if}/{:else}` → `$.ifBlock` bersarang di atas comment anchor.
- `{#each list as item, i (key)}/{:else}` → `$.eachBlock` (ekspresi kunci memakai binding `plain`, isi item memakai binding `derived` karena runtime mengirim signal `item` dan `index`).
- `{#snippet}` → fungsi lokal `const name = (...) => { ... }`; `{@render}` → `$.renderSnippet`.
- `<grum:boundary>` → `$.boundary` dengan snippet `failed` sebagai fallback.

---

## 2. Mekanisme Runtime Signals (`src/runtime/`)

Seluruh file di `src/runtime/` berjalan di **browser** tanpa dependensi eksternal maupun impor `node:*` (~9,5 KB minified / ~3,7 KB gzipped).

### 2.1 Push-Pull Graph (`signals.ts`)
Setiap `Subscriber` (`derived` atau `effect`) menyimpan `sources: Map<SignalSource, number>` (sumber → versi saat terakhir dibaca) dan status kesegaran:
- `Clean (0)` — Seluruh dependensi belum berubah.
- `Check (1)` — Dependensi transitif berubah; cek versi sumber setelah memperbarui `derived` hulu.
- `Dirty (2)` — Dependensi langsung berubah; wajib dievaluasi ulang.

Saat `signal.set()` mengubah nilai (dicek lewat `Object.is`), versi sumber naik, `derived` langsung ditandai `Dirty`, `derived` transitif ditandai `Check`, dan `effect` hilir dimasukkan ke antrean `pendingEffects`. Model ini memastikan:
- **Bebas Glitch pada *Diamond Graph*:** `effect` yang bergantung pada `d = b + c` (dengan `b, c` bergantung pada `a`) hanya berjalan **satu kali** saat `a` berubah.
- **Memoization Otomatis:** Jika `derived` menghasilkan nilai yang sama (`Object.is`), versinya tidak bertambah sehingga subscriber hilirnya tidak ikut berjalan.
- **Deteksi Siklus & Infinite Loop:** `derived` melacak flag `computing`, dan `flushEffects` membatasi iterasi beruntun pada `MAX_FLUSH_ITERATIONS = 1000`.

### 2.2 Lazy Deep Proxy (`state`)
- Hanya membungkus *plain object* (`proto === Object.prototype || proto === null`) dan array; objek seperti `Date`, `RegExp`, atau DOM node dibiarkan utuh.
- Menggunakan `WeakMap` (`proxyCache`) sehingga akses berulang ke nested object mengembalikan referensi Proxy yang identik.
- Metode mutasi array (`push`, `pop`, `shift`, `unshift`, `splice`, `sort`, `reverse`) dibungkus `batch(() => untrack(...))` agar perubahan indeks + `length` hanya memicu satu flush efek.
- `rawState` melewati Proxy sepenuhnya; `snapshot` menyalin ulang secara rekursif dengan `WeakMap` `seen` untuk keamanan terhadap siklus.

### 2.3 Ownership Scope, Disposal, & Error Boundary
- `runWithScope(fn, { onError, autoDispose })` menyediakan pohon kepemilikan untuk efek bersarang, event listener (`onCleanup`), dan propagasi error ke `<grum:boundary>`.
- `ifBlock`, `eachBlock`, dan `renderSnippet` memakai `autoDispose: false` pada scope cabang/item agar mutasi array pada `{#each}` tidak ikut men-dispose entri keyed yang tetap dipertahankan; pembersihan akhir didaftarkan lewat `onCleanup` pada scope induk.
- Error yang dilempar di dalam render awal maupun di dalam `effect` pada subtree `<grum:boundary>` merambat naik melalui `owner.parent` hingga `onError` terdekat menangani dan menampilkan fallback `failed(error, reset)`.
