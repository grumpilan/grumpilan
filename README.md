# Grumpilan

**Grumpilan** adalah *frontend framework* sekaligus *zero-config build tool* ringan berbasis Node.js yang menggabungkan struktur web klasik (`index.html`, `src/css`, `src/js`, `src/assets`) dengan reaktivitas *fine-grained* bergaya Svelte 5 melalui komponen `.grum`.

## Mulai Cepat

```bash
npx grumpilan@canary init my-app
cd my-app
npx grumpilan@canary dev
```

Untuk build produksi dan preview lokal:

```bash
npx grumpilan@canary build
npx grumpilan@canary preview
```

## Fitur Utama

- **Fine-Grained Reactivity (~3,7 KB gzipped):** Signals tanpa Virtual DOM (`$state`, `$state.raw`, `$state.snapshot`, `$derived`, `$derived.by`, `$effect`, `$props`, `$bindable`).
- **Template Ekspresif:** `{#if}`, `{#each}` (keyed & `{:else}`), `{#snippet}` / `{@render}`, `<grum:boundary>`, `bind:value`, `bind:checked`, dan Scoped CSS dengan `:global(...)`.
- **Universal Reactivity:** Gunakan Runes di file `.grum.js` / `.grum.ts` untuk *shared state* lintas komponen.
- **Dual-Mounting:** Mendukung root mount SPA (`#app` / Pola A) sekaligus HTML Islands PascalCase di `index.html` (Pola B) secara bersamaan.
- **Graceful Skip:** Build tetap sukses meski `src/js/`, `src/css/`, `src/assets/`, atau `src/components/` tidak ada—tag `<link>` dan `<script>` hanya disuntikkan bila file output terbentuk.

## Dokumentasi

- [Memulai & CLI](https://github.com/grumpilan/grumpilan/blob/main/docs/getting-started.md)
- [Sintaks `.grum` & Runes](https://github.com/grumpilan/grumpilan/blob/main/docs/syntax-grum.md)
- [Dual-Mounting, Aset, & Graceful Skip](https://github.com/grumpilan/grumpilan/blob/main/docs/mounting-and-assets.md)
- [Konfigurasi `grumpilan.config.js` & Setup VS Code](https://github.com/grumpilan/grumpilan/blob/main/docs/configuration.md)

Untuk kontributor / maintainer:

- [Arsitektur Internal](https://github.com/grumpilan/grumpilan/blob/main/docs-dev/architecture.md)
- [Compiler `.grum` & Runtime Signals](https://github.com/grumpilan/grumpilan/blob/main/docs-dev/compiler-and-runtime.md)
- [Kontribusi, Testing, & Rilis Canary](https://github.com/grumpilan/grumpilan/blob/main/docs-dev/contributing-and-release.md)

## Lisensi

[MIT](https://github.com/grumpilan/grumpilan/blob/main/LICENSE)
