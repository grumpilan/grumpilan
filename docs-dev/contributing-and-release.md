# Kontribusi, Testing, & Rilis NPM

Panduan teknis untuk maintainer yang mengembangkan repositori `grumpilan`.

## Prasyarat & Setup Lokal

- Node.js `>= 18`
- npm

```bash
npm install
```

Dependensi utama dibatasi pada `esbuild`, `acorn`, `magic-string`, `chokidar`, dan `ws` (devDependencies: `typescript`, `@types/node`, `@types/ws`). Jangan menambahkan dependensi NPM baru tanpa diskusi/persetujuan eksplisit.

## Standar TypeScript & TSDoc

1. **Strict Mode:** `tsconfig.json` mengaktifkan `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: false`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`, dan `types: ["node"]`.
2. **Ekstensi `.js`:** Semua relative import di file TypeScript wajib memakai ekstensi `.js` sesuai resolusi `NodeNext`.
3. **Tanpa `any`:** Gunakan `unknown` dengan *type guard* atau definisikan tipe eksplisit di `src/types.ts`.
4. **TSDoc Wajib:** Tulis komentar `/** ... */` (beserta `@param` dan `@returns` bila relevan) pada seluruh simbol `export`, fungsi/method internal, `class` beserta propertinya, `interface`/`type` beserta setiap field-nya, dan konstanta level modul. Jangan menambahkan TSDoc pada variabel lokal di dalam blok fungsi.
5. **Browser Runtime Murni:** File di dalam `src/runtime/` dilarang mengimpor modul `node:*` atau library pihak ketiga.

## Struktur Pengujian (`node:test`)

Pengujian memakai runner bawaan Node.js (`node:test` dan `node:assert/strict`):

- `tests/cli-init.test.ts` — Pengujian `config`, `init` (termasuk overwrite/`--force`), parser CLI, dan `preview` (MIME types & path traversal guard).
- `tests/runtime-signals.test.ts` — Pengujian `state`, `rawState`, `snapshot`, `derived` (*diamond graph*), `effect` + cleanup, `dom.ts`, dan `blocks.ts`.
- `tests/compiler.test.ts` — Pengujian `hash`, `parse`, `scopeCss` (`:global`), transformasi Runes, `$props`/`$bindable`, `.grum.ts`, template/control flow/snippets/boundary, dan validitas ESM hasil kompilasi.
- `tests/build-graceful-skip.test.ts` — Pengujian `html-processor`, build penuh (Pola A + Pola B + `.grum.ts` + deduplikasi CSS), seluruh skenario *Graceful Skip*, dan dev server + WebSocket live-reload.

Karena `tsconfig.json` menjaga `rootDir: "src"` untuk output deklarasi `.d.ts` di `dist/types/`, file test dikompilasi melalui `tsconfig.test.json` ke folder sementara `.test-dist/` sebelum dijalankan.

## Gerbang Verifikasi Wajib

Jalankan perintah berikut sebelum commit atau membuka PR:

```bash
# 1. Type-check src/ (dan tests/)
npx tsc --noEmit
npm run typecheck

# 2. Jalankan seluruh unit & integration test
npm test

# 3. Build & minify distribusi package NPM
npm run build:pkg
```

## Prosedur Build & Rilis Canary (`npm publish --tag canary`)

Script `scripts/build-pkg.mjs` melakukan:
1. Menghapus folder `dist/`.
2. Mem-bundle dan me-minify:
   - `src/cli.ts` → `dist/cli.js` (`platform: 'node'`, dependencies ditandai `external`)
   - `src/config.ts` → `dist/config.js` (`platform: 'node'`)
   - `src/runtime/index.ts` → `dist/runtime.js` (`platform: 'browser'`)
3. Menjalankan `tsc -p tsconfig.json --emitDeclarationOnly --outDir dist/types` untuk menghasilkan seluruh `.d.ts` beserta TSDoc.

Langkah publikasi:

```bash
# 1. Pastikan seluruh gerbang verifikasi hijau
npx tsc --noEmit
npm run build:pkg
npm test

# 2. Periksa isi tarball hanya berisi file bersih (dist/, bin/, templates/, README.md, LICENSE)
npm pack --dry-run

# 3. Smoke test CLI hasil minify
node bin/grumpilan.js --version
node bin/grumpilan.js --help

# 4. Publikasikan dengan dist-tag canary
npm publish --tag canary
```

Setelah terpublikasi, verifikasi instalasi pengguna dengan `npx grumpilan@canary init smoke-app`.
