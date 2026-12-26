/**
 * Konfigurasi path entry point untuk proyek Grumpilan.
 */
export interface GrumpilanEntryConfig {
  /** Path relatif file HTML utama dari root proyek (default: `index.html`). */
  html: string;
  /** Path relatif komponen root Pola A dari root proyek (default: `src/components/App.grum`). */
  component: string;
  /** Path relatif entry point CSS global dari root proyek (default: `src/css/style.css`). */
  css: string;
  /** Path relatif entry point JavaScript dari root proyek (default: `src/js/script.js`). */
  js: string;
  /** Path relatif folder aset statis dari root proyek (default: `src/assets`). */
  assets: string;
}

/**
 * Konfigurasi jaringan untuk HTTP server (`dev` maupun `preview`).
 */
export interface GrumpilanServerConfig {
  /** Nomor port HTTP server (`0` untuk port acak dari OS, atau `1`–`65535`). */
  port: number;
  /** Alamat host tempat server mendengarkan koneksi (default: `localhost`). */
  host: string;
}

/**
 * Konfigurasi output build produksi Grumpilan.
 */
export interface GrumpilanBuildConfig {
  /** Mengaktifkan minifikasi JavaScript, CSS, dan HTML (default: `true`). */
  minify: boolean;
  /** Menghasilkan file sourcemap untuk bundle output (default: `false`). */
  sourcemap: boolean;
}

/**
 * Konfigurasi lengkap Grumpilan setelah digabungkan dengan nilai default.
 */
export interface GrumpilanConfig {
  /** Kumpulan path entry point proyek. */
  entry: GrumpilanEntryConfig;
  /** Selector CSS elemen root mount untuk Pola A (default: `#app`). */
  mountTarget: string;
  /** Direktori output build produksi (default: `dist`). */
  outDir: string;
  /** Konfigurasi development server (`grumpilan dev`). */
  dev: GrumpilanServerConfig;
  /** Konfigurasi static preview server (`grumpilan preview`). */
  preview: GrumpilanServerConfig;
  /** Opsi optimasi build produksi (`grumpilan build`). */
  build: GrumpilanBuildConfig;
}

/**
 * Konfigurasi parsial yang dapat ditulis pengguna pada `grumpilan.config.js`.
 */
export interface GrumpilanUserConfig {
  /** Override parsial untuk path entry point proyek. */
  entry?: Partial<GrumpilanEntryConfig>;
  /** Selector CSS elemen root mount untuk Pola A. */
  mountTarget?: string;
  /** Direktori output build produksi. */
  outDir?: string;
  /** Override parsial untuk konfigurasi development server. */
  dev?: Partial<GrumpilanServerConfig>;
  /** Override parsial untuk konfigurasi preview server. */
  preview?: Partial<GrumpilanServerConfig>;
  /** Override parsial untuk konfigurasi build produksi. */
  build?: Partial<GrumpilanBuildConfig>;
}

/**
 * Hasil pemuatan konfigurasi beserta lokasi file yang ditemukan.
 */
export interface LoadedConfigResult {
  /** Objek konfigurasi final yang telah tervalidasi dan digabung dengan default. */
  config: GrumpilanConfig;
  /** Path absolut `grumpilan.config.js` jika ditemukan, atau `null` jika memakai default. */
  configPath: string | null;
}

/**
 * Bahasa blok `<script>` yang didukung di dalam file `.grum`.
 */
export type GrumScriptLang = 'js' | 'ts';

/**
 * Hasil tahap parsing awal sebuah file komponen `.grum`.
 */
export interface ParsedGrumFile {
  /** Isi kode mentah di dalam blok `<script>` (kosong jika tidak ada). */
  script: string;
  /** Bahasa blok `<script>` (`js` atau `ts`). */
  scriptLang: GrumScriptLang;
  /** Isi stylesheet mentah di dalam blok `<style>` (kosong jika tidak ada). */
  style: string;
  /** Potongan markup template di luar `<script>` dan `<style>`. */
  template: string;
}

/**
 * Opsi kompilasi untuk compiler komponen `.grum`.
 */
export interface CompileGrumOptions {
  /** Path file komponen `.grum` yang digunakan untuk menghasilkan hash CSS deterministik. */
  filename: string;
  /** Menandai apakah kompilasi dijalankan dalam mode development. */
  dev?: boolean;
  /** Menyertakan impor virtual `grum-css:<filename>` ketika CSS tidak kosong. */
  emitCssImport?: boolean;
}

/**
 * Hasil akhir kompilasi satu file komponen `.grum`.
 */
export interface CompileGrumResult {
  /** Kode JavaScript ESM hasil kompilasi yang menggunakan `grumpilan/runtime`. */
  js: string;
  /** Kode CSS yang telah di-scope dengan class hash komponen. */
  css: string;
  /** Nama class scope deterministik (contoh: `grum-7f3a1b`). */
  scopeClass: string;
}

/**
 * Hasil transformasi Runes untuk modul JavaScript/TypeScript (termasuk `.grum.js` / `.grum.ts`).
 */
export interface TransformJsResult {
  /** Kode JavaScript hasil transformasi Runes. */
  code: string;
  /** Representasi serialized source map jika tersedia. */
  map?: string | null;
}

/**
 * Tipe nilai prop statis yang dapat diekstrak dari tag HTML Island (Pola B).
 */
export type IslandPropValue = string | number | boolean;

/**
 * Representasi satu komponen island (Pola B) yang ditemukan di dalam `index.html`.
 */
export interface HtmlIsland {
  /** Indeks unik island untuk atribut `data-grum-island="<index>"`. */
  index: number;
  /** Nama tag komponen PascalCase asli di HTML (contoh: `Navbar`). */
  tagName: string;
  /** Path absolut file komponen `.grum` yang cocok dengan tag. */
  componentPath: string;
  /** Props statis yang diekstrak dari atribut tag HTML. */
  props: Record<string, IslandPropValue>;
}

/**
 * Hasil pemrosesan file `index.html` untuk Dual-Mounting (Pola A dan Pola B).
 */
export interface ProcessedHtmlResult {
  /** Isi HTML setelah penggantian tag island dan sebelum/sesudah injeksi aset. */
  html: string;
  /** Menandai apakah target mount Pola A ditemukan di HTML dan `App.grum` tersedia. */
  hasRootMount: boolean;
  /** Daftar seluruh island Pola B yang terdeteksi di dalam HTML. */
  islands: HtmlIsland[];
}

/**
 * Opsi eksekusi pipeline bundler `esbuild`.
 */
export interface BundleOptions {
  /** Direktori root proyek pengguna. */
  cwd: string;
  /** Konfigurasi Grumpilan aktif. */
  config: GrumpilanConfig;
  /** Mode eksekusi pipeline (`dev` atau `build`). */
  mode: 'dev' | 'build';
  /** Path absolut direktori output hasil bundling. */
  outDir: string;
}

/**
 * Ringkasan hasil eksekusi pipeline bundler.
 */
export interface BundleResult {
  /** Menandai apakah file CSS output benar-benar dihasilkan. */
  hasCss: boolean;
  /** Menandai apakah file JavaScript output benar-benar dihasilkan. */
  hasJs: boolean;
  /** Path absolut file CSS output jika ada, atau `null`. */
  cssPath: string | null;
  /** Path absolut file JS output jika ada, atau `null`. */
  jsPath: string | null;
  /** Isi HTML final setelah injeksi aset dan minifikasi opsional. */
  html: string;
  /** Menandai apakah mount Pola A diaktifkan. */
  hasRootMount: boolean;
  /** Daftar komponen island Pola B yang ikut di-mount. */
  islands: HtmlIsland[];
  /** Menandai apakah aset statis dari `src/assets/` berhasil disalin. */
  assetsCopied: boolean;
  /** Durasi total proses bundling dalam milidetik. */
  durationMs: number;
}

/**
 * Nama perintah CLI yang dikenali Grumpilan.
 */
export type CliCommandName = 'init' | 'dev' | 'build' | 'preview' | 'help' | 'version';

/**
 * Hasil parsing argumen baris perintah CLI Grumpilan.
 */
export interface ParsedCliArgs {
  /** Perintah utama yang dipilih pengguna. */
  command: CliCommandName;
  /** Daftar argumen posisional setelah nama perintah. */
  positionals: string[];
  /** Flag `--force` / `-f` untuk menimpa file yang sudah ada saat `init`. */
  force: boolean;
  /** Override port dari flag `--port` / `-p`. */
  port?: number;
  /** Override host dari flag `--host`. */
  host?: string;
  /** Override direktori output dari flag `--outDir`. */
  outDir?: string;
  /** Menandai apakah pengguna meminta bantuan (`--help` / `-h`). */
  help: boolean;
  /** Menandai apakah pengguna meminta versi (`--version` / `-v`). */
  version: boolean;
}

/**
 * Opsi untuk perintah `grumpilan init`.
 */
export interface InitCommandOptions {
  /** Nama atau path folder tujuan (relatif terhadap `cwd` jika tidak absolut). */
  targetDir?: string;
  /** Menimpa file template yang sudah ada tanpa meminta konfirmasi. */
  force?: boolean;
  /** Direktori kerja dasar saat menyelesaikan `targetDir`. */
  cwd?: string;
  /** Callback konfirmasi opsional ketika file yang ada akan ditimpa. */
  confirmOverwrite?: (conflictingFiles: string[]) => Promise<boolean>;
  /** Menonaktifkan output log ke console (berguna untuk pengujian otomatis). */
  silent?: boolean;
}

/**
 * Hasil eksekusi perintah `grumpilan init`.
 */
export interface InitCommandResult {
  /** Path absolut direktori proyek yang diinisialisasi. */
  projectDir: string;
  /** Daftar path relatif file baru yang dibuat. */
  createdFiles: string[];
  /** Daftar path relatif file lama yang ditimpa. */
  overwrittenFiles: string[];
  /** Daftar path relatif file yang dilewati. */
  skippedFiles: string[];
}

/**
 * Opsi untuk perintah `grumpilan preview`.
 */
export interface PreviewCommandOptions {
  /** Direktori root proyek pengguna (default: `process.cwd()`). */
  cwd?: string;
  /** Override direktori hasil build yang dilayani. */
  outDir?: string;
  /** Override nomor port server preview. */
  port?: number;
  /** Override alamat host server preview. */
  host?: string;
  /** Menonaktifkan output log ke console (berguna untuk pengujian otomatis). */
  silent?: boolean;
}

/**
 * Handle server HTTP aktif yang dikembalikan oleh server `preview`.
 */
export interface PreviewServerHandle {
  /** URL lengkap tempat server dapat diakses (contoh: `http://localhost:4173`). */
  url: string;
  /** Nomor port aktual yang digunakan server. */
  port: number;
  /** Alamat host tempat server mendengarkan koneksi. */
  host: string;
  /** Menutup server HTTP secara bersih. */
  close: () => Promise<void>;
}

/**
 * Opsi untuk perintah `grumpilan build`.
 */
export interface BuildCommandOptions {
  /** Direktori root proyek pengguna (default: `process.cwd()`). */
  cwd?: string;
  /** Override direktori output build produksi. */
  outDir?: string;
  /** Menonaktifkan output log ke console (berguna untuk pengujian otomatis). */
  silent?: boolean;
}

/**
 * Opsi untuk perintah `grumpilan dev`.
 */
export interface DevCommandOptions {
  /** Direktori root proyek pengguna (default: `process.cwd()`). */
  cwd?: string;
  /** Override nomor port development server. */
  port?: number;
  /** Override alamat host development server. */
  host?: string;
  /** Menonaktifkan output log ke console (berguna untuk pengujian otomatis). */
  silent?: boolean;
}

/**
 * Handle server development aktif lengkap dengan WebSocket live-reload dan file watcher.
 */
export interface DevServerHandle extends PreviewServerHandle {
  /** Menjalankan ulang build dev secara manual dan mengirim sinyal reload ke klien. */
  rebuild: () => Promise<BundleResult>;
}
