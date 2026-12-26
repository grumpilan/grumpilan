import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'esbuild';
import { compileGrum, transformJs } from '../compiler/index.js';

/**
 * Nama module specifier virtual entry point internal untuk pipeline bundler.
 */
export const VIRTUAL_ENTRY_ID = 'grum-virtual:entry';

/**
 * Opsi pembuatan plugin `esbuild` Grumpilan.
 */
export interface GrumPluginOptions {
  /** Kode sumber Virtual Entry Point yang dihasilkan secara dinamis. */
  virtualEntryCode: string;
  /** Direktori root proyek pengguna sebagai `resolveDir` virtual entry. */
  cwd: string;
  /** Mode build aktif (`dev` atau `build`). */
  mode: 'dev' | 'build';
}

/**
 * Mencari path entry point runtime Grumpilan (`src/runtime/index.ts` saat dev/test lokal,
 * atau `dist/runtime.js` pada package terpublikasi di NPM).
 *
 * @returns Path absolut file entry runtime Grumpilan.
 */
export function resolveRuntimeEntry(): string {
  let currentDir = dirname(fileURLToPath(import.meta.url));

  while (true) {
    const pkgPath = join(currentDir, 'package.json');
    if (existsSync(pkgPath)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(pkgPath, 'utf8'));
        if (
          typeof parsed === 'object' &&
          parsed !== null &&
          'name' in parsed &&
          (parsed as { name?: unknown }).name === 'grumpilan'
        ) {
          const srcEntry = join(currentDir, 'src', 'runtime', 'index.ts');
          const distEntry = join(currentDir, 'dist', 'runtime.js');
          if (existsSync(srcEntry)) {
            return srcEntry;
          }
          if (existsSync(distEntry)) {
            return distEntry;
          }
        }
      } catch {
        // lanjut mencari direktori induk jika package.json tidak terbaca
      }
    }

    const parentDir = dirname(currentDir);
    if (parentDir === currentDir) {
      break;
    }
    currentDir = parentDir;
  }

  throw new Error('Runtime "grumpilan/runtime" tidak ditemukan pada instalasi package grumpilan.');
}

/**
 * Membuat plugin `esbuild` untuk menangani:
 * - Virtual Entry Point (`grum-virtual:entry`)
 * - Resolusi `grumpilan/runtime`
 * - Kompilasi komponen `.grum`
 * - Transformasi Universal Reactivity (`.grum.js` / `.grum.ts`)
 * - Namespace CSS virtual `grum-css:<path>` agar gaya komponen tergabung tanpa duplikasi.
 *
 * @param options - Opsi plugin berisi virtual entry code, `cwd`, dan mode build.
 * @returns Instance `Plugin` siap dipasang pada konfigurasi `esbuild`.
 */
export function createGrumPlugin(options: GrumPluginOptions): Plugin {
  const cssStore = new Map<string, string>();
  const runtimeEntry = resolveRuntimeEntry();

  return {
    name: 'grumpilan',
    setup(build) {
      build.onResolve({ filter: /^grum-virtual:entry$/ }, () => ({
        path: VIRTUAL_ENTRY_ID,
        namespace: 'grum-virtual',
      }));

      build.onLoad({ filter: /.*/, namespace: 'grum-virtual' }, () => ({
        contents: options.virtualEntryCode,
        loader: 'js',
        resolveDir: options.cwd,
      }));

      build.onResolve({ filter: /^grumpilan\/runtime$/ }, () => ({
        path: runtimeEntry,
      }));

      build.onResolve({ filter: /^grum-css:/ }, (args) => {
        const rawPath = args.path.slice('grum-css:'.length).replaceAll('\\', '/');
        return {
          path: rawPath,
          namespace: 'grum-css',
        };
      });

      build.onLoad({ filter: /.*/, namespace: 'grum-css' }, (args) => ({
        contents: cssStore.get(args.path) ?? '',
        loader: 'css',
        resolveDir: dirname(args.path),
      }));

      build.onLoad({ filter: /\.grum$/ }, (args) => {
        const source = readFileSync(args.path, 'utf8');
        const normalizedPath = args.path.replaceAll('\\', '/');
        const compiled = compileGrum(source, {
          filename: args.path,
          dev: options.mode === 'dev',
          emitCssImport: true,
        });

        if (compiled.css.trim().length > 0) {
          cssStore.set(normalizedPath, compiled.css);
        } else {
          cssStore.delete(normalizedPath);
        }

        return {
          contents: compiled.js,
          loader: 'js',
          resolveDir: dirname(args.path),
        };
      });

      build.onLoad({ filter: /\.grum\.(js|ts)$/ }, (args) => {
        const source = readFileSync(args.path, 'utf8');
        const isTs = args.path.endsWith('.ts');
        const transformed = transformJs(source, {
          filename: args.path,
          isTs,
          isComponent: false,
          emitRuntimeImport: true,
        });

        return {
          contents: transformed.code,
          loader: 'js',
          resolveDir: dirname(args.path),
        };
      });
    },
  };
}
