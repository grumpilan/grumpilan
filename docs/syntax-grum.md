# Panduan Sintaks `.grum` & Runes

Setiap file komponen `.grum` dapat berisi tiga bagian opsional:

- `<script>` atau `<script lang="ts">` (maksimal satu blok `<script>` per komponen)
- Markup template HTML reaktif
- `<style>` (boleh lebih dari satu blok; otomatis di-scope per komponen)

```svelte
<script>
  let count = $state(0);
  const doubled = $derived(count * 2);

  function increment() {
    count += 1;
  }
</script>

<main class="card">
  <h1>Hitungan: {count}</h1>
  <p>Dua kali lipat: {doubled}</p>
  <button onclick={increment}>Tambah</button>
</main>

<style>
  .card {
    padding: 1.5rem;
    border-radius: 12px;
  }
</style>
```

---

## Runes Reaktivitas

Runes dikompilasi ke runtime Signals minimal (`grumpilan/runtime`) tanpa Virtual DOM.

### `$state(initialValue)`
Membuat state reaktif dengan *deep reactivity* berbasis lazy `Proxy` untuk plain object dan array:

```svelte
<script>
  let count = $state(0);
  let user = $state({ name: 'Andi', tags: ['baru'] });

  function update() {
    count += 1;
    user.name = 'Budi';
    user.tags.push('aktif');
  }
</script>
```

### `$state.raw(initialValue)`
Membuat state reaktif dangkal tanpa deep `Proxy`. Cocok untuk array/objek besar yang diganti referensinya secara utuh:

```svelte
<script>
  let rows = $state.raw([]);

  function replace(nextRows) {
    rows = nextRows;
  }
</script>
```

### `$state.snapshot(value)`
Mengembalikan salinan plain JavaScript object/array tanpa `Proxy`, aman untuk `console.log` atau dikirim ke API eksternal:

```svelte
<script>
  let form = $state({ name: 'Sari' });

  function submit() {
    const payload = $state.snapshot(form);
    fetch('/api/users', { method: 'POST', body: JSON.stringify(payload) });
  }
</script>
```

### `$derived(expression)` & `$derived.by(fn)`
Nilai turunan yang dihitung ulang secara *lazy* dan di-memoize ketika dependensinya berubah:

```svelte
<script>
  let price = $state(10000);
  let qty = $state(2);
  const subtotal = $derived(price * qty);
  const label = $derived.by(() => {
    return subtotal >= 20000 ? 'Diskon tersedia' : 'Normal';
  });
</script>
```

> **Catatan:** Nilai `$derived` dan `$props` bersifat baca-saja; menetapkannya ulang akan menghasilkan error kompilasi.

### `$effect(fn)`
Menjalankan efek samping ketika dependensi berubah. Kembalikan fungsi untuk melakukan *cleanup* sebelum efek dijalankan ulang atau saat komponen di-*unmount*:

```svelte
<script>
  let delay = $state(1000);

  $effect(() => {
    const id = setInterval(() => {
      console.log('tick');
    }, delay);

    return () => clearInterval(id);
  });
</script>
```

### `$props()` & `$bindable(fallback?)`
Menerima props dari komponen induk dengan dukungan nilai default, alias, rest (`...rest`), dan *two-way binding* (`bind:prop`):

```svelte
<script lang="ts">
  let {
    title = 'Judul Default',
    value = $bindable(''),
    ...rest
  } = $props();
</script>

<label>
  <span>{title}</span>
  <input bind:value={value} />
</label>
```

Pada komponen induk:

```svelte
<script>
  import TextField from './TextField.grum';
  let username = $state('');
</script>

<TextField title="Nama Pengguna" bind:value={username} />
```

---

## Template, Event, & Binding

- **Interpolasi teks:** `{expr}` (nilai `null`/`undefined` dirender sebagai string kosong `""`, `0` tetap `"0"`).
- **Atribut statis & dinamis:** `class="box"`, `class={cls}`, `class="btn {isActive ? 'on' : ''}"`, `disabled={isDisabled}`.
- **Shorthand atribut:** `{id}` sama dengan `id={id}`.
- **Boolean atribut:** `<button disabled>Tutup</button>`.
- **Standard DOM Events:** Gunakan atribut event standar `on*`, misalnya `onclick={handler}`, `oninput={fn}`, `onsubmit={fn}`:
  ```svelte
  <button onclick={() => count += 1}>Tambah</button>
  ```
- **Two-way DOM Binding:**
  - `bind:value={text}` pada `<input>`, `<textarea>`, atau `<select>` (mendukung variabel `$state`, prop `$bindable`, maupun member expression seperti `bind:value={user.name}`).
  - `bind:checked={isAccepted}` pada `<input type="checkbox">`.

---

## Control Flow

### Kondisional (`{#if}` / `{:else if}` / `{:else}` / `{/if}`)

```svelte
{#if score >= 80}
  <p>Lulus dengan baik</p>
{:else if score >= 60}
  <p>Lulus</p>
{:else}
  <p>Perlu mengulang</p>
{/if}
```

### Perulangan (`{#each}` / `{:else}` / `{/each}`)

Mendukung kunci unik `(key)` agar node DOM tetap dipertahankan dan diurutkan ulang secara minimal saat daftar berubah:

```svelte
{#each items as item, i (item.id)}
  <li>{i + 1}. {item.name}</li>
{:else}
  <li>Belum ada data.</li>
{/each}
```

---

## Komposisi Komponen, Snippets, & `{@render}`

Komponen `.grum` diimpor menggunakan ES Module biasa dan dipanggil dengan tag **PascalCase**:

```svelte
<script>
  import Card from './Card.grum';
</script>

{#snippet badge(label)}
  <span class="badge">{label}</span>
{/snippet}

<Card title="Profil">
  {#snippet header(text)}
    <h2>{text}</h2>
  {/snippet}

  <p>Konten utama masuk ke prop implisit <code>children</code>.</p>
  {@render badge('Aktif')}
</Card>
```

Di dalam `Card.grum`:

```svelte
<script>
  let { title, header, children } = $props();
</script>

<section>
  {#if header}
    {@render header(title)}
  {/if}
  {#if children}
    {@render children()}
  {/if}
</section>
```

---

## Error Boundary (`<grum:boundary>`)

Menangkap error runtime saat render awal maupun saat eksekusi `$effect` pada subtree komponen:

```svelte
<grum:boundary>
  <RiskyWidget />

  {#snippet failed(error, reset)}
    <div class="error">
      <p>Terjadi kesalahan: {error.message}</p>
      <button onclick={reset}>Coba Lagi</button>
    </div>
  {/snippet}
</grum:boundary>
```

---

## Scoped CSS & `:global(...)`

Setiap blok `<style>` diberi class hash deterministik 6 karakter berbasis path file (contoh: `.card.grum-7f3a1b`) sehingga aturan CSS tidak bocor ke komponen lain. Aturan `@media`, `@supports`, `@layer`, dan `@container` di-scope secara rekursif, sedangkan `@keyframes` dan `@font-face` dibiarkan utuh.

Gunakan `:global(...)` bila ingin menarget selector global atau elemen di luar komponen:

```css
.card {
  padding: 1rem;
}

.card:hover {
  border-color: #2563eb;
}

:global(body) {
  margin: 0;
}

.card :global(a:not(.disabled)) {
  color: #2563eb;
}
```

---

## Universal Reactivity (`.grum.js` / `.grum.ts`)

Anda dapat berbagi state reaktif lintas komponen dengan menaruh Runes di file berekstensi `.grum.js` atau `.grum.ts`. File ini ditransformasi oleh compiler yang sama tanpa memerlukan `<script>`/`<style>`.

```ts
// src/js/counter.grum.ts
export interface CounterMeta {
  label: string;
}

export let count: number = $state<number>(0);
export const doubled: number = $derived(count * 2);

export function increment(): void {
  count += 1;
}
```

Saat diimpor ke komponen `.grum` atau modul JS lain, binding signal yang diekspor adalah objek signal runtime (`get()` / `set()` / `update()`):

```svelte
<script lang="ts">
  import { count, doubled, increment } from '../js/counter.grum.ts';
</script>

<button onclick={increment}>
  {count.get()} (2x: {doubled.get()})
</button>
```

> **Catatan:** `$props()` dan `$bindable()` hanya valid di dalam file komponen `.grum`.
