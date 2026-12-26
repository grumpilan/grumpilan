# Referensi Konfigurasi & Setup VS Code

Grumpilan bersifat *zero-config*—seluruh properti di `grumpilan.config.js` bersifat opsional dan memiliki nilai default. Jika file `grumpilan.config.js` tidak ada di root proyek, Grumpilan otomatis memakai nilai default.

## Contoh `grumpilan.config.js`

```js
export default {
  entry: {
    html: 'index.html',
    component: 'src/components/App.grum',
    css: 'src/css/style.css',
    js: 'src/js/script.js',
    assets: 'src/assets',
  },
  mountTarget: '#app',
  outDir: 'dist',
  dev: {
    port: 3000,
    host: 'localhost',
  },
  preview: {
    port: 4173,
    host: 'localhost',
  },
  build: {
    minify: true,
    sourcemap: false,
  },
};
```

> Untuk mendapatkan autocomplete dan hover dokumentasi TSDoc saat menulis konfigurasi, Anda dapat menambahkan anotasi JSDoc:
> ```js
> /** @type {import('grumpilan').GrumpilanUserConfig} */
> export default {
>   outDir: 'public',
> };
> ```

## Daftar Properti

| Properti | Tipe | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `entry.html` | `string` | `'index.html'` | Path relatif file HTML utama dari root proyek. |
| `entry.component` | `string` | `'src/components/App.grum'` | Path relatif komponen root untuk Pola A. |
| `entry.css` | `string` | `'src/css/style.css'` | Path relatif entry point CSS global. |
| `entry.js` | `string` | `'src/js/script.js'` | Path relatif entry point JavaScript proyek. |
| `entry.assets` | `string` | `'src/assets'` | Path relatif folder aset statis. |
| `mountTarget` | `string` | `'#app'` | Selector CSS elemen target mount Pola A (`#id`, `.class`, `[attr]`, `[attr="val"]`, atau tag). |
| `outDir` | `string` | `'dist'` | Nama direktori output hasil `build` dan sumber server `preview`. |
| `dev.port` | `number` | `3000` | Port HTTP server `dev` (`0` untuk port acak OS, atau `1`–`65535`). |
| `dev.host` | `string` | `'localhost'` | Alamat host server `dev`. |
| `preview.port` | `number` | `4173` | Port HTTP server `preview`. |
| `preview.host` | `string` | `'localhost'` | Alamat host server `preview`. |
| `build.minify` | `boolean` | `true` | Mengaktifkan minifikasi JS, CSS, dan HTML pada perintah `build`. |
| `build.sourcemap` | `boolean` | `false` | Menghasilkan file `.map` (`script.min.js.map` & `style.min.css.map`) saat `build`. |

Nilai konfigurasi yang tidak valid (misalnya `default export` bukan objek, string path kosong, tipe boolean salah, atau port di luar `0`–`65535`) langsung dilaporkan dengan pesan error yang menyebut field bermasalah.

## Tips Syntax Highlighting `.grum` di VS Code

Sambil menunggu ekstensi editor khusus Grumpilan, Anda dapat memetakan file `.grum` ke mode syntax highlighting HTML atau Svelte di `.vscode/settings.json`:

```json
{
  "files.associations": {
    "*.grum": "svelte"
  }
}
```

Jika Anda belum memasang ekstensi *Svelte for VS Code*, gunakan fallback bawaan VS Code:

```json
{
  "files.associations": {
    "*.grum": "html"
  }
}
```

Dengan pengaturan ini, blok `<script>`, `<style>`, markup HTML, dan atribut `onclick={...}` akan langsung mendapat pewarnaan sintaks dan auto-indent yang nyaman.
