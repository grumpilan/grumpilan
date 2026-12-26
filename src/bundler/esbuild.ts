import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build as esbuildBuild } from 'esbuild';
import type { BundleOptions, BundleResult, GrumpilanConfig, HtmlIsland } from '../types.js';
import { createGrumPlugin, VIRTUAL_ENTRY_ID } from './grum-plugin.js';
import { injectAssets, processHtml } from './html-processor.js';

/**
 * Nama file output stylesheet produksi.
 */
export const OUTPUT_CSS_FILENAME = 'style.min.css';

/**
 * Nama file output bundle JavaScript produksi.
 */
export const OUTPUT_JS_FILENAME = 'script.min.js';

/**
 * Nama file output HTML produksi.
 */
export const OUTPUT_HTML_FILENAME = 'index.html';

/**
 * Input yang dibutuhkan untuk membentuk kode Virtual Entry Point secara dinamis.
 */
interface VirtualEntryInput {
  /** Path absolut file entry CSS global jika tersedia, atau `null`. */
  cssEntryPath: string | null;
  /** Path absolut file entry JS pengguna jika tersedia, atau `null`. */
  jsEntryPath: string | null;
  /** Path absolut file komponen root Pola A jika aktif, atau `null`. */
  rootComponentPath: string | null;
  /** Selector target mount Pola A. */
  mountTarget: string;
  /** Daftar island Pola B hasil pemrosesan `index.html`. */
  islands: HtmlIsland[];
}

/**
 * Opsi lanjutan internal untuk eksekusi bundler.
 */
export interface RunBundleOptions extends BundleOptions {
  /** Snippet script WebSocket client opsional untuk live-reload pada mode `dev`. */
  devReloadScript?: string;
  /** Menentukan apakah `src/assets/` ikut disalin ke `outDir/assets/` (default: `true` pada `build`, `false` pada `dev`). */
  copyAssets?: boolean;
}

/**
 * Memeriksa apakah suatu path ada dan merupakan file reguler.
 *
 * @param targetPath - Path absolut kandidat file.
 * @returns `true` jika file ada.
 */
function isExistingFile(targetPath: string): boolean {
  return existsSync(targetPath) && statSync(targetPath).isFile();
}

/**
 * Menyusun kode JavaScript *Virtual Entry Point* berdasarkan ketersediaan aset (*Graceful Skip*).
 * Urutan import menempatkan CSS global paling awal agar Scoped CSS komponen dapat menimpanya secara natural.
 *
 * @param input - Daftar entry aktif (CSS, JS, Pola A, dan Pola B).
 * @returns Kode JS virtual entry, atau string kosong jika tidak ada aset yang perlu di-bundle.
 */
export function generateVirtualEntryCode(input: VirtualEntryInput): string {
  const lines: string[] = [];
  const needsMount = input.rootComponentPath !== null || input.islands.length > 0;

  if (input.cssEntryPath !== null) {
    lines.push(`import ${JSON.stringify(input.cssEntryPath.replaceAll('\\', '/'))};`);
  }

  if (input.jsEntryPath !== null) {
    lines.push(`import ${JSON.stringify(input.jsEntryPath.replaceAll('\\', '/'))};`);
  }

  if (needsMount) {
    lines.push('import { mount as __grumMount } from "grumpilan/runtime";');
  }

  if (input.rootComponentPath !== null) {
    lines.push(
      `import __GrumRootApp from ${JSON.stringify(input.rootComponentPath.replaceAll('\\', '/'))};`,
    );
    lines.push(`__grumMount(__GrumRootApp, ${JSON.stringify(input.mountTarget)});`);
  }

  if (input.islands.length > 0) {
    const importedByPath = new Map<string, string>();
    let cmpIndex = 0;

    for (const island of input.islands) {
      const normalized = island.componentPath.replaceAll('\\', '/');
      let ident = importedByPath.get(normalized);
      if (ident === undefined) {
        ident = `__GrumIsland${cmpIndex}`;
        cmpIndex += 1;
        importedByPath.set(normalized, ident);
        lines.push(`import ${ident} from ${JSON.stringify(normalized)};`);
      }

      const propsLiteral =
        Object.keys(island.props).length > 0 ? `, ${JSON.stringify(island.props)}` : '';
      lines.push(
        `{ const __target = document.querySelector(${JSON.stringify(`[data-grum-island="${island.index}"]`)}); if (__target) __grumMount(${ident}, __target${propsLiteral}); }`,
      );
    }
  }

  return lines.join('\n');
}

/**
 * Menyalin seluruh isi folder `src/assets/` ke `outDir/assets/` apabila folder ada dan tidak kosong.
 *
 * @param cwd - Direktori root proyek.
 * @param config - Konfigurasi Grumpilan aktif.
 * @param outDir - Path absolut folder output.
 * @returns `true` jika ada aset yang disalin, `false` jika dilewati.
 */
export function copyAssetsIfPresent(cwd: string, config: GrumpilanConfig, outDir: string): boolean {
  const assetsSrc = resolve(cwd, config.entry.assets);
  if (!existsSync(assetsSrc) || !statSync(assetsSrc).isDirectory()) {
    return false;
  }

  const entries = readdirSync(assetsSrc);
  if (entries.length === 0) {
    return false;
  }

  const assetsDest = join(outDir, 'assets');
  mkdirSync(assetsDest, { recursive: true });
  cpSync(assetsSrc, assetsDest, { recursive: true });
  return true;
}

/**
 * Mengganti komentar `sourceMappingURL` pada output bundle agar cocok dengan nama file final.
 *
 * @param code - Isi file JS atau CSS.
 * @param mapFilename - Nama file sourcemap final.
 * @param isCss - `true` jika konten adalah stylesheet CSS.
 * @returns Konten yang sudah diperbarui referensi map-nya.
 */
function rewriteSourceMapComment(code: string, mapFilename: string, isCss: boolean): string {
  const pattern = isCss
    ? /\/\*#\s*sourceMappingURL=.*?\*\//
    : /\/\/#\s*sourceMappingURL=.*/;
  const replacement = isCss
    ? `/*# sourceMappingURL=${mapFilename} */`
    : `//# sourceMappingURL=${mapFilename}`;
  return pattern.test(code) ? code.replace(pattern, replacement) : code;
}

/**
 * Menjalankan pipeline bundler `esbuild` Grumpilan lengkap dengan Dual-Mounting dan *Graceful Skip*.
 *
 * @param options - Opsi bundling (`cwd`, `config`, `mode`, `outDir`, dan opsi dev/assets).
 * @returns Ringkasan hasil bundle berisi status aset, HTML final, island, dan durasi eksekusi.
 */
export async function runBundle(options: RunBundleOptions): Promise<BundleResult> {
  const startedAt = performance.now();
  const { cwd, config, mode, outDir } = options;
  const htmlEntryPath = resolve(cwd, config.entry.html);

  if (!isExistingFile(htmlEntryPath)) {
    throw new Error(
      `File HTML utama "${config.entry.html}" tidak ditemukan di ${htmlEntryPath}.`,
    );
  }

  const rawHtml = readFileSync(htmlEntryPath, 'utf8');
  const processedHtml = processHtml(rawHtml, { cwd, config });

  const cssCandidate = resolve(cwd, config.entry.css);
  const jsCandidate = resolve(cwd, config.entry.js);
  const componentCandidate = resolve(cwd, config.entry.component);

  const cssEntryPath = isExistingFile(cssCandidate) ? cssCandidate : null;
  const jsEntryPath = isExistingFile(jsCandidate) ? jsCandidate : null;
  const rootComponentPath = processedHtml.hasRootMount ? componentCandidate : null;

  const hasJsSources =
    jsEntryPath !== null || rootComponentPath !== null || processedHtml.islands.length > 0;
  const virtualEntryCode = generateVirtualEntryCode({
    cssEntryPath,
    jsEntryPath,
    rootComponentPath,
    mountTarget: config.mountTarget,
    islands: processedHtml.islands,
  });

  mkdirSync(outDir, { recursive: true });

  let hasCss = false;
  let hasJs = false;
  let cssPath: string | null = null;
  let jsPath: string | null = null;

  const minify = mode === 'build' ? config.build.minify : false;
  const sourcemap = mode === 'build' ? config.build.sourcemap : true;

  if (virtualEntryCode.trim().length > 0) {
    const result = await esbuildBuild({
      entryPoints: [VIRTUAL_ENTRY_ID],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: ['es2020'],
      minify,
      sourcemap,
      write: false,
      outdir: outDir,
      entryNames: 'bundle',
      plugins: [
        createGrumPlugin({
          virtualEntryCode,
          cwd,
          mode,
        }),
      ],
      logLevel: 'silent',
    });

    for (const file of result.outputFiles) {
      if (file.path.endsWith('.js.map') && hasJsSources) {
        writeFileSync(join(outDir, `${OUTPUT_JS_FILENAME}.map`), file.contents);
      } else if (file.path.endsWith('.js') && hasJsSources) {
        const text = rewriteSourceMapComment(
          file.text,
          `${OUTPUT_JS_FILENAME}.map`,
          false,
        );
        if (text.trim().length > 0) {
          jsPath = join(outDir, OUTPUT_JS_FILENAME);
          writeFileSync(jsPath, text, 'utf8');
          hasJs = true;
        }
      } else if (file.path.endsWith('.css.map')) {
        if (file.contents.byteLength > 0) {
          writeFileSync(join(outDir, `${OUTPUT_CSS_FILENAME}.map`), file.contents);
        }
      } else if (file.path.endsWith('.css')) {
        const text = rewriteSourceMapComment(
          file.text,
          `${OUTPUT_CSS_FILENAME}.map`,
          true,
        );
        if (text.trim().length > 0) {
          cssPath = join(outDir, OUTPUT_CSS_FILENAME);
          writeFileSync(cssPath, text, 'utf8');
          hasCss = true;
        }
      }
    }
  }

  const finalHtml = injectAssets(processedHtml.html, {
    hasCss,
    hasJs,
    cssHref: `./${OUTPUT_CSS_FILENAME}`,
    jsSrc: `./${OUTPUT_JS_FILENAME}`,
    devReloadScript: options.devReloadScript,
    minify,
  });

  writeFileSync(join(outDir, OUTPUT_HTML_FILENAME), finalHtml, 'utf8');

  const shouldCopyAssets = options.copyAssets ?? mode === 'build';
  const assetsCopied = shouldCopyAssets ? copyAssetsIfPresent(cwd, config, outDir) : false;

  return {
    hasCss,
    hasJs,
    cssPath,
    jsPath,
    html: finalHtml,
    hasRootMount: processedHtml.hasRootMount,
    islands: processedHtml.islands,
    assetsCopied,
    durationMs: Math.round(performance.now() - startedAt),
  };
}
