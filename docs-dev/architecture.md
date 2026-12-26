# Arsitektur Internal Grumpilan

Dokumen ini menjelaskan struktur internal repositori `grumpilan` dan bagaimana pipeline *Virtual Entry Point* menyatukan HTML, CSS, JavaScript, komponen `.grum`, dan aset statis.

## Peta Modul (`src/`)

```text
src/
├── cli.ts                    # Router CLI (node:util parseArgs)
├── config.ts                 # DEFAULT_CONFIG, validator, dan loader grumpilan.config.js
├── types.ts                  # Seluruh interface & type bersama (TSDoc lengkap)
├── commands/
│   ├── init.ts               # Generator proyek dari templates/default/
│   ├── build.ts              # Build produksi ke dist/
│   ├── dev.ts                # HTTP dev server + .grumpilan-cache/ + chokidar + ws
│   └── preview.ts            # Static HTTP server untuk dist/ (MIME types & traversal guard)
├── bundler/
│   ├── html-processor.ts     # Deteksi Pola A, transformasi Pola B Islands, injeksi aset & minify HTML
│   ├── grum-plugin.ts        # Plugin esbuild (.grum, .grum.js/.ts, runtime, grum-css:)
│   └── esbuild.ts            # Generator Virtual Entry Point & eksekusi esbuild write:false
├── compiler/
│   ├── hash.ts               # Hash SHA-256 6 karakter deterministik (normalisasi path)
│   ├── parse.ts              # Ekstraktor <script>, <style>, dan template
│   ├── scope-css.ts          # Scoping selector CSS & penanganan :global(...)
│   ├── transform-js.ts       # Transformasi AST Runes (acorn + magic-string + esbuild TS strip)
│   ├── transform-tpl.ts      # Parser & codegen template ke instruksi grumpilan/runtime
│   └── index.ts              # Orkestrator compileGrum()
└── runtime/
    ├── signals.ts            # Push-Pull reactivity graph, deep Proxy, owner scope
    ├── dom.ts                # Helper DOM (el, text, attr, listen, bind*, mount)
    ├── blocks.ts             # ifBlock, eachBlock, renderSnippet, boundary
    └── index.ts              # Public export `grumpilan/runtime` (zero-dependency)
```

## Alur Virtual Entry Point (`src/bundler/esbuild.ts`)

Alih-alih mewajibkan satu file JS utama yang meng-import segalanya, Grumpilan menyusun *Virtual Entry Point* secara dinamis di memori (`grum-virtual:entry`):

```text
index.html
   │
   ▼
html-processor.ts ──▶ hasRootMount (Pola A) + islands[] (Pola B)
   │
   ▼
generateVirtualEntryCode()
   ├─ import "<abs>/src/css/style.css"          (jika file ada)
   ├─ import "<abs>/src/js/script.js"           (jika file ada)
   ├─ import { mount as __grumMount } from "grumpilan/runtime"  (jika Pola A/B aktif)
   ├─ import __GrumRootApp + __grumMount(...)   (jika Pola A aktif)
   └─ import __GrumIslandN + __grumMount(...)   (deduplikasi per path komponen)
   │
   ▼
esbuild (bundle: true, write: false) + createGrumPlugin()
   ├─ script.min.js  (+ .map opsional, hanya ditulis jika hasJsSources & non-empty)
   └─ style.min.css  (+ .map opsional, hanya ditulis jika non-empty)
   │
   ▼
injectAssets() ──▶ <link> dan/atau <script> hanya jika output terkait terbentuk
   │
   ▼
dist/index.html (+ copyAssetsIfPresent ke dist/assets/ saat mode build)
```

### Mengapa `write: false`?

Saat `esbuild` membundle entry JS yang juga meng-import CSS, `esbuild` default menamai file CSS mengikuti nama entry JS (misalnya `bundle.css` di sebelah `bundle.js`). Dengan `write: false`, Grumpilan dapat:

1. Menamai ulang output secara deterministik menjadi `script.min.js` dan `style.min.css` (beserta penulisan ulang komentar `sourceMappingURL`).
2. Melewati penulisan `script.min.js` saat proyek hanya memiliki CSS (*CSS-only*), atau melewati `style.min.css` saat tidak ada CSS global maupun `<style>` komponen.
3. Mengetahui nilai pasti `hasCss` dan `hasJs` sebelum memanggil `injectAssets()`.

## Cara Kerja `grum-plugin.ts`

Plugin `esbuild` menangani lima tanggung jawab:

1. **Virtual Entry (`grum-virtual:entry`):** Mengembalikan string `virtualEntryCode` dengan `resolveDir: cwd`.
2. **Resolusi `grumpilan/runtime`:** Mencari root package `grumpilan` terdekat dari `import.meta.url`. Saat berjalan di repositori lokal (dev/test), memilih `src/runtime/index.ts`; saat berjalan dari instalasi NPM terpublikasi, memilih `dist/runtime.js`.
3. **Kompilasi `.grum`:** Memanggil `compileGrum()`, menyimpan hasil CSS ke `Map` `cssStore` yang diindeks oleh path absolut ternormalisasi (`/`), lalu mengembalikan JS ESM hasil kompilasi.
4. **Universal Reactivity (`.grum.js` / `.grum.ts`):** Memanggil `transformJs()` dengan `isComponent: false` dan `emitRuntimeImport: true`.
5. **Namespace Virtual `grum-css:`:** Setiap file `.grum` yang memiliki CSS menyisipkan `import "grum-css:<normalizedAbsPath>";`. Karena path tersebut unik dan konsisten, `esbuild` otomatis menggabungkan dan mendeduplikasi CSS komponen ke satu `style.min.css`.

## Urutan Pemisahan CSS & JS

- **CSS global** diimpor pertama kali pada *Virtual Entry Point*, sehingga aturan global berada di bagian awal `style.min.css` dan dapat ditimpa oleh aturan Scoped CSS komponen yang muncul setelahnya.
- **JavaScript** selalu dibundle dalam format ESM tertutup sehingga variabel internal komponen maupun modul `src/js/` tidak mencemari scope global `window`.

## Development Server (`src/commands/dev.ts`)

- Menggunakan `.grumpilan-cache/` sebagai direktori output sementara (dibersihkan sebelum tiap rebuild agar file yang dihapus tidak meninggalkan artefak basi).
- Menjalankan `http.createServer` dan `WebSocketServer` (`ws`, `noServer: true` pada path `/__grum_ws`) pada satu port yang sama.
- Memantau `src`, `config.entry.html`, dan `grumpilan.config.js` melalui `chokidar` dengan debounce `50ms`, lalu mem-broadcast `{ "type": "reload" }` ke seluruh tab yang terhubung setelah rebuild berhasil.
- Error saat rebuild dicatat tanpa menjatuhkan server agar sesi pengembangan dapat langsung pulih saat file diperbaiki.
- Aset di bawah `/assets/...` dilayani langsung dari `src/assets/` agar tidak perlu disalin ulang setiap perubahan.
