# Memulai dengan Grumpilan

**Grumpilan** adalah *frontend framework* sekaligus *zero-config build tool* ringan berbasis Node.js yang menggabungkan struktur web klasik (`index.html`, `src/css`, `src/js`, `src/assets`) dengan sistem komponen reaktif bergaya Svelte 5 (Signals & Runes) melalui file `.grum`.

## Prasyarat

- **Node.js** versi `>= 18`
- **npm** (bawaan Node.js)

## Instalasi & Membuat Proyek Baru

Gunakan tag `canary` untuk mencoba rilis perdana `0.0.1` langsung tanpa instalasi global:

```bash
# Membuat proyek baru di folder ./my-app
npx grumpilan@canary init my-app
cd my-app

# Atau inisialisasi di direktori saat ini
npx grumpilan@canary init

# Menimpa file Grumpilan yang sudah ada tanpa prompt konfirmasi
npx grumpilan@canary init my-app --force
```

Alias singkat `grum` juga tersedia ketika package terpasang di proyek atau secara global.

## Struktur Proyek

Perintah `init` menghasilkan struktur proyek siap pakai berikut:

```text
my-app/
├── grumpilan.config.js          # Konfigurasi proyek
├── index.html                   # Entry HTML utama (memuat <div id="app"></div>)
└── src/
    ├── assets/                  # Aset statis (gambar, font, ikon, dll.)
    ├── components/
    │   └── App.grum             # Komponen root contoh ($state & onclick)
    ├── css/
    │   ├── style.css            # Entry point CSS global (@import)
    │   └── styles/
    │       └── styles.css       # Stylesheet modular contoh
    └── js/
        ├── script.js            # Entry point JS (ES Module import)
        └── scripts/
            └── main.js          # Modul JS contoh
```

Anda bebas menambah, mengganti nama, atau menghapus subfolder di `src/css/` dan `src/js/`. Bahkan jika folder opsional seperti `src/js/`, `src/css/`, `src/assets/`, atau `src/components/` dihapus, Grumpilan tetap melakukan build secara aman lewat aturan [*Graceful Skip*](./mounting-and-assets.md#graceful-skip).

## Perintah CLI

| Perintah | Deskripsi |
| :--- | :--- |
| `npx grumpilan init [dir]` | Membuat struktur proyek standar. Meminta konfirmasi jika file Grumpilan sudah ada (gunakan `--force` / `-f` untuk menimpa langsung). |
| `npx grumpilan dev` | Menjalankan development server di `http://localhost:3000` dengan `.grumpilan-cache/`, pemantauan perubahan file (`src/**`, `index.html`, `grumpilan.config.js`), dan *auto-reload* WebSocket. |
| `npx grumpilan build` | Membersihkan `dist/`, mengompilasi `.grum` dan `.grum.js`/`.grum.ts`, membundle serta me-minify `dist/style.min.css` dan `dist/script.min.js`, menyalin `src/assets/` ke `dist/assets/`, dan menulis `dist/index.html`. |
| `npx grumpilan preview` | Menjalankan static HTTP server untuk melayani hasil build di folder `dist/` (`http://localhost:4173`). Menampilkan pesan error jelas jika `dist/` belum ada. |
| `npx grumpilan --help` / `-h` | Menampilkan daftar perintah dan flag CLI. |
| `npx grumpilan --version` / `-v` | Menampilkan versi package (`0.0.1`). |

### Flag CLI yang Didukung

- `-f`, `--force` — Menimpa file yang sudah ada saat menjalankan `init`.
- `-p`, `--port <nomor>` — Mengganti port HTTP server pada `dev` atau `preview` (`0`–`65535`).
- `--host <host>` — Mengganti alamat host HTTP server pada `dev` atau `preview`.
- `--outDir <folder>` — Mengganti direktori output pada `build` atau `preview`.

## Alur Kerja Cepat

```bash
# 1. Buat proyek
npx grumpilan@canary init my-app
cd my-app

# 2. Jalankan mode pengembangan (auto-reload)
npx grumpilan@canary dev

# 3. Build produksi ke folder dist/
npx grumpilan@canary build

# 4. Preview hasil build produksi
npx grumpilan@canary preview
```

## Baca Selanjutnya

- [Panduan Sintaks `.grum` & Runes](./syntax-grum.md)
- [Dual-Mounting (`#app` & HTML Islands), Aset, dan Graceful Skip](./mounting-and-assets.md)
- [Referensi Konfigurasi & Setup VS Code](./configuration.md)
