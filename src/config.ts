import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  GrumpilanBuildConfig,
  GrumpilanConfig,
  GrumpilanEntryConfig,
  GrumpilanServerConfig,
  GrumpilanUserConfig,
  LoadedConfigResult,
} from './types.js';

export type {
  GrumpilanBuildConfig,
  GrumpilanConfig,
  GrumpilanEntryConfig,
  GrumpilanServerConfig,
  GrumpilanUserConfig,
  LoadedConfigResult,
} from './types.js';

/**
 * Nama standar file konfigurasi proyek Grumpilan.
 */
export const CONFIG_FILENAME = 'grumpilan.config.js';

/**
 * Nilai konfigurasi default Grumpilan yang digunakan ketika properti tidak diisi pengguna.
 */
export const DEFAULT_CONFIG: Readonly<GrumpilanConfig> = {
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

/**
 * Memeriksa apakah suatu nilai merupakan plain record object (bukan `null` dan bukan array).
 *
 * @param value - Nilai yang akan diperiksa.
 * @returns `true` jika nilai adalah objek key-value.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Memvalidasi properti bertipe string opsional pada objek konfigurasi.
 *
 * @param obj - Objek sumber yang sedang divalidasi.
 * @param key - Nama properti yang diperiksa.
 * @param label - Nama lengkap field untuk pesan error.
 * @param allowEmpty - Apakah string kosong diperbolehkan.
 * @returns Nilai string tervalidasi atau `undefined` jika properti tidak diisi.
 */
function readOptionalString(
  obj: Record<string, unknown>,
  key: string,
  label: string,
  allowEmpty = false,
): string | undefined {
  const value = obj[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new Error(`Konfigurasi tidak valid: "${label}" harus berupa string.`);
  }
  if (!allowEmpty && value.trim().length === 0) {
    throw new Error(`Konfigurasi tidak valid: "${label}" tidak boleh kosong.`);
  }
  return value;
}

/**
 * Memvalidasi properti bertipe boolean opsional pada objek konfigurasi.
 *
 * @param obj - Objek sumber yang sedang divalidasi.
 * @param key - Nama properti yang diperiksa.
 * @param label - Nama lengkap field untuk pesan error.
 * @returns Nilai boolean tervalidasi atau `undefined` jika properti tidak diisi.
 */
function readOptionalBoolean(
  obj: Record<string, unknown>,
  key: string,
  label: string,
): boolean | undefined {
  const value = obj[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'boolean') {
    throw new Error(`Konfigurasi tidak valid: "${label}" harus berupa boolean.`);
  }
  return value;
}

/**
 * Memvalidasi nomor port HTTP server opsional.
 *
 * @param obj - Objek sumber yang sedang divalidasi.
 * @param key - Nama properti port.
 * @param label - Nama lengkap field untuk pesan error.
 * @returns Nilai port integer (`0`–`65535`) atau `undefined` jika properti tidak diisi.
 */
function readOptionalPort(
  obj: Record<string, unknown>,
  key: string,
  label: string,
): number | undefined {
  const value = obj[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(
      `Konfigurasi tidak valid: "${label}" harus berupa angka bulat antara 0 sampai 65535.`,
    );
  }
  return value;
}

/**
 * Memvalidasi bagian `entry` pada konfigurasi pengguna.
 *
 * @param raw - Nilai mentah field `entry`.
 * @returns Override parsial konfigurasi entry yang telah tervalidasi.
 */
function validateEntryConfig(raw: unknown): Partial<GrumpilanEntryConfig> {
  if (!isPlainObject(raw)) {
    throw new Error('Konfigurasi tidak valid: "entry" harus berupa objek.');
  }

  const entry: Partial<GrumpilanEntryConfig> = {};
  const html = readOptionalString(raw, 'html', 'entry.html');
  const component = readOptionalString(raw, 'component', 'entry.component');
  const css = readOptionalString(raw, 'css', 'entry.css');
  const js = readOptionalString(raw, 'js', 'entry.js');
  const assets = readOptionalString(raw, 'assets', 'entry.assets');

  if (html !== undefined) entry.html = html;
  if (component !== undefined) entry.component = component;
  if (css !== undefined) entry.css = css;
  if (js !== undefined) entry.js = js;
  if (assets !== undefined) entry.assets = assets;

  return entry;
}

/**
 * Memvalidasi bagian konfigurasi server (`dev` atau `preview`).
 *
 * @param raw - Nilai mentah field server.
 * @param section - Nama bagian konfigurasi untuk pesan error.
 * @returns Override parsial konfigurasi server yang telah tervalidasi.
 */
function validateServerConfig(
  raw: unknown,
  section: 'dev' | 'preview',
): Partial<GrumpilanServerConfig> {
  if (!isPlainObject(raw)) {
    throw new Error(`Konfigurasi tidak valid: "${section}" harus berupa objek.`);
  }

  const server: Partial<GrumpilanServerConfig> = {};
  const port = readOptionalPort(raw, 'port', `${section}.port`);
  const host = readOptionalString(raw, 'host', `${section}.host`);

  if (port !== undefined) server.port = port;
  if (host !== undefined) server.host = host;

  return server;
}

/**
 * Memvalidasi bagian konfigurasi `build`.
 *
 * @param raw - Nilai mentah field `build`.
 * @returns Override parsial konfigurasi build yang telah tervalidasi.
 */
function validateBuildConfig(raw: unknown): Partial<GrumpilanBuildConfig> {
  if (!isPlainObject(raw)) {
    throw new Error('Konfigurasi tidak valid: "build" harus berupa objek.');
  }

  const build: Partial<GrumpilanBuildConfig> = {};
  const minify = readOptionalBoolean(raw, 'minify', 'build.minify');
  const sourcemap = readOptionalBoolean(raw, 'sourcemap', 'build.sourcemap');

  if (minify !== undefined) build.minify = minify;
  if (sourcemap !== undefined) build.sourcemap = sourcemap;

  return build;
}

/**
 * Memvalidasi export default dari file `grumpilan.config.js`.
 *
 * @param raw - Nilai export default yang dibaca dari modul konfigurasi.
 * @param configPath - Path file konfigurasi untuk konteks pesan error.
 * @returns Objek konfigurasi pengguna yang telah tervalidasi.
 */
export function validateUserConfig(raw: unknown, configPath: string): GrumpilanUserConfig {
  if (!isPlainObject(raw)) {
    throw new Error(
      `Konfigurasi tidak valid di ${configPath}: export default harus berupa objek.`,
    );
  }

  const validated: GrumpilanUserConfig = {};

  if (raw['entry'] !== undefined) {
    validated.entry = validateEntryConfig(raw['entry']);
  }

  const mountTarget = readOptionalString(raw, 'mountTarget', 'mountTarget');
  if (mountTarget !== undefined) {
    validated.mountTarget = mountTarget;
  }

  const outDir = readOptionalString(raw, 'outDir', 'outDir');
  if (outDir !== undefined) {
    validated.outDir = outDir;
  }

  if (raw['dev'] !== undefined) {
    validated.dev = validateServerConfig(raw['dev'], 'dev');
  }

  if (raw['preview'] !== undefined) {
    validated.preview = validateServerConfig(raw['preview'], 'preview');
  }

  if (raw['build'] !== undefined) {
    validated.build = validateBuildConfig(raw['build']);
  }

  return validated;
}

/**
 * Menggabungkan konfigurasi parsial pengguna dengan `DEFAULT_CONFIG` tanpa memutasi nilai default.
 *
 * @param userConfig - Objek konfigurasi parsial dari pengguna.
 * @returns Objek `GrumpilanConfig` baru yang lengkap.
 */
export function resolveConfig(userConfig: GrumpilanUserConfig = {}): GrumpilanConfig {
  return {
    entry: {
      ...DEFAULT_CONFIG.entry,
      ...userConfig.entry,
    },
    mountTarget: userConfig.mountTarget ?? DEFAULT_CONFIG.mountTarget,
    outDir: userConfig.outDir ?? DEFAULT_CONFIG.outDir,
    dev: {
      ...DEFAULT_CONFIG.dev,
      ...userConfig.dev,
    },
    preview: {
      ...DEFAULT_CONFIG.preview,
      ...userConfig.preview,
    },
    build: {
      ...DEFAULT_CONFIG.build,
      ...userConfig.build,
    },
  };
}

/**
 * Mencari nilai field `type` pada `package.json` terdekat di atas direktori target.
 *
 * @param startDir - Direktori awal pencarian.
 * @returns `'module'`, `'commonjs'` (termasuk bila field `type` tidak diisi), atau `null` jika tidak ada `package.json`.
 */
function findNearestPackageType(startDir: string): 'module' | 'commonjs' | null {
  let currentDir = startDir;

  while (true) {
    const pkgPath = join(currentDir, 'package.json');
    if (existsSync(pkgPath)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(pkgPath, 'utf8'));
        if (isPlainObject(parsed) && parsed['type'] === 'module') {
          return 'module';
        }
        return 'commonjs';
      } catch {
        return 'commonjs';
      }
    }

    const parentDir = dirname(currentDir);
    if (parentDir === currentDir) {
      return null;
    }
    currentDir = parentDir;
  }
}

/**
 * Memuat modul `grumpilan.config.js` secara aman pada proyek ESM, CommonJS, maupun tanpa `package.json`.
 *
 * @param configPath - Path absolut file konfigurasi.
 * @returns Nilai modul hasil dynamic `import()`.
 */
async function importConfigModule(configPath: string): Promise<unknown> {
  const cacheBust = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const pkgType = findNearestPackageType(dirname(configPath));

  if (pkgType === 'module') {
    return import(`${pathToFileURL(configPath).href}?t=${cacheBust}`);
  }

  const source = readFileSync(configPath, 'utf8');
  const looksLikeEsm = /\bexport\s+(?:default|\{|const|let|var|function|async|class)\b|^\s*import\s+/m.test(
    source,
  );
  if (!looksLikeEsm) {
    return import(`${pathToFileURL(configPath).href}?t=${cacheBust}`);
  }

  const hasImportOrReexport = /^\s*import\s|^\s*export\s+[\s\S]*?\bfrom\s+['"]/m.test(source);
  if (!hasImportOrReexport) {
    const codeWithBust = `${source}\n// grumpilan-cache-bust: ${cacheBust}\n`;
    const dataUrl = `data:text/javascript;base64,${Buffer.from(codeWithBust, 'utf8').toString('base64')}`;
    return import(dataUrl);
  }

  const tempConfigPath = join(dirname(configPath), `.grumpilan-config-${process.pid}-${cacheBust}.mjs`);
  writeFileSync(tempConfigPath, source, 'utf8');
  try {
    return await import(pathToFileURL(tempConfigPath).href);
  } finally {
    rmSync(tempConfigPath, { force: true });
  }
}

/**
 * Memuat dan memvalidasi `grumpilan.config.js` beserta metadata lokasi filenya.
 * Jika file tidak ditemukan, fungsi mengembalikan salinan `DEFAULT_CONFIG` tanpa error.
 *
 * @param cwd - Direktori root proyek tempat mencari `grumpilan.config.js`.
 * @returns Hasil pemuatan berisi konfigurasi final dan path file konfigurasi.
 */
export async function loadConfigWithMeta(cwd: string = process.cwd()): Promise<LoadedConfigResult> {
  const configPath = resolve(cwd, CONFIG_FILENAME);

  if (!existsSync(configPath)) {
    return {
      config: resolveConfig(),
      configPath: null,
    };
  }

  let loadedModule: unknown;
  try {
    loadedModule = await importConfigModule(configPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Gagal memuat ${configPath}: ${message}`);
  }

  if (!isPlainObject(loadedModule) || !('default' in loadedModule)) {
    throw new Error(
      `Konfigurasi tidak valid di ${configPath}: wajib memiliki "export default { ... }".`,
    );
  }

  const userConfig = validateUserConfig(loadedModule['default'], configPath);
  return {
    config: resolveConfig(userConfig),
    configPath,
  };
}

/**
 * Memuat dan memvalidasi `grumpilan.config.js` dari direktori proyek.
 *
 * @param cwd - Direktori root proyek tempat mencari `grumpilan.config.js`.
 * @returns Objek `GrumpilanConfig` lengkap yang telah digabung dengan nilai default.
 */
export async function loadConfig(cwd: string = process.cwd()): Promise<GrumpilanConfig> {
  const result = await loadConfigWithMeta(cwd);
  return result.config;
}
