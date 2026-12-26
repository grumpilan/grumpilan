# Dual-Mounting, Aset, & Graceful Skip

Grumpilan dirancang agar Anda bisa membangun aplikasi SPA utuh **maupun** menyisipkan komponen interaktif di dalam HTML statis (seperti landing page klasik) secara bersamaan tanpa konflik.

## Pola A — Root Mount (`#app`)

Pola bawaan untuk aplikasi SPA. Jika `index.html` memuat elemen yang cocok dengan `config.mountTarget` (default: `#app`) **dan** file `config.entry.component` (default: `src/components/App.grum`) tersedia, Grumpilan otomatis me-mount komponen tersebut:

```html
<body>
  <div id="app"></div>
</body>
```

`config.mountTarget` mendukung selector `#id`, `.class`, `[attr]`, `[attr="value"]`, maupun nama tag HTML sederhana.

## Pola B — HTML Islands (Tag Komponen di `index.html`)

Anda dapat menulis tag komponen `.grum` berformat **PascalCase** langsung di dalam `index.html`, baik *self-closing* maupun berpasangan:

```html
<!doctype html>
<html lang="id">
  <head>
    <meta charset="UTF-8" />
    <title>Landing Page</title>
  </head>
  <body>
    <Navbar theme="dark" sticky />
    <section class="hero">
      <Counter initial={5} />
    </section>
    <Footer></Footer>
  </body>
</html>
```

Saat proses `build` / `dev`:

1. Grumpilan mencocokkan nama tag ke `src/components/<Nama>.grum` atau `src/components/<Nama>/<Nama>.grum` (juga memeriksa direktori yang sama dengan `config.entry.component`).
2. Tag diganti menjadi placeholder `<div data-grum-island="0"></div>`, `<div data-grum-island="1"></div>`, dan seterusnya.
3. Props statis (`string`, `number`, `boolean`) diekstrak dan diteruskan ke `mount()` pada *Virtual Entry Point*.
   - `theme="dark"` → `{ theme: "dark" }`
   - `initial={5}` → `{ initial: 5 }`
   - `sticky` atau `enabled={true}` → `{ sticky: true }` / `{ enabled: true }`
4. Jika suatu komponen dipakai beberapa kali sebagai island (misal dua `<Counter />`), file komponennya tetap hanya di-import **satu kali**.

### Kombinasi Pola A & Pola B

Keduanya dapat dipakai sekaligus dalam satu file `index.html`. Contohnya: `<Navbar theme="dark" />` di luar `<div id="app"></div>` untuk navigasi bersama, dan `App.grum` di dalam `<div id="app"></div>` untuk konten utama.

## Pengelolaan CSS Global (`src/css/`)

- File `src/css/style.css` adalah entry point CSS global. Gunakan `@import` standar untuk menggabungkan file CSS lain di dalam `src/css/`.
- CSS global dimuat **paling awal** pada *Virtual Entry Point* tanpa hash scoping, sehingga Scoped CSS milik komponen `.grum` dapat menimpanya secara natural.
- CSS komponen `.grum` diekstrak lewat namespace virtual `grum-css:<path>` dan otomatis dideduplikasi oleh `esbuild`. Jika `Card.grum` di-import oleh `App.grum` sekaligus `Navbar.grum`, blok CSS `Card.grum` hanya muncul **satu kali** di `dist/style.min.css`.

## Pengelolaan JavaScript (`src/js/`)

- File `src/js/script.js` adalah entry point JS berbasis ES Module standar (`import "./scripts/main.js";`).
- Modul utilitas yang di-import bersama oleh `src/js/script.js` dan komponen `.grum` otomatis dideduplikasi dan di-tree-shake ke dalam `dist/script.min.js`.
- File dengan ekstensi `.grum.js` atau `.grum.ts` di dalam `src/js/` otomatis diproses dengan transformasi Runes (Universal Reactivity).

## Aset Statis (`src/assets/`)

- Pada perintah `build`: jika folder `src/assets/` ada dan tidak kosong, seluruh isinya beserta struktur subfolder disalin ke `dist/assets/`.
- Pada perintah `dev`: request ke `/assets/...` dilayani langsung dari `src/assets/` agar perubahan gambar, font, atau ikon langsung tersedia tanpa proses salin ulang.

## Graceful Skip

Grumpilan tidak akan gagal apabila folder atau entry opsional tidak ada:

| Kondisi Proyek | Hasil Build di `dist/` | Tag yang Disuntikkan ke `dist/index.html` |
| :--- | :--- | :--- |
| Lengkap (`src/css`, `src/js`, `.grum`, `src/assets`) | `index.html`, `style.min.css`, `script.min.js`, `assets/` | `<link>` + `<script>` |
| `src/js/` dihapus | `index.html`, `style.min.css`, `script.min.js` (dari komponen `.grum`) | `<link>` + `<script>` |
| `src/css/` & `src/assets/` dihapus (komponen punya `<style>`) | `index.html`, `style.min.css` (dari `.grum`), `script.min.js` | `<link>` + `<script>` |
| `src/css/` & `src/assets/` dihapus (komponen tanpa `<style>`) | `index.html`, `script.min.js` | Hanya `<script>` (tanpa `<link>`) |
| `src/components/` & `src/js/` dihapus | `index.html`, `style.min.css` | Hanya `<link>` (tanpa `<script>`) |
| Semua folder `src/` kosong / dihapus | Hanya `index.html` | Tidak ada `<link>` maupun `<script>` |
