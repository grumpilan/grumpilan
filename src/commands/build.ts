import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  OUTPUT_CSS_FILENAME,
  OUTPUT_HTML_FILENAME,
  OUTPUT_JS_FILENAME,
  runBundle,
} from '../bundler/esbuild.js';
import { loadConfig } from '../config.js';
import type { BuildCommandOptions, BundleResult } from '../types.js';

/**
 * Menjalankan pipeline build produksi Grumpilan ke folder output (`dist/`).
 * Membersihkan folder output lama, mem-bundle aset yang tersedia dengan *Graceful Skip*,
 * menyalin `src/assets/` jika tidak kosong, dan menulis `index.html` final.
 *
 * @param options - Opsi build termasuk `cwd`, override `outDir`, dan flag `silent`.
 * @returns Ringkasan hasil bundle produksi beserta durasi eksekusi.
 */
export async function runBuild(options: BuildCommandOptions = {}): Promise<BundleResult> {
  const cwd = options.cwd ?? process.cwd();
  const config = await loadConfig(cwd);
  const outDirName = options.outDir ?? config.outDir;
  const outDir = resolve(cwd, outDirName);

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const result = await runBundle({
    cwd,
    config,
    mode: 'build',
    outDir,
    copyAssets: true,
  });

  if (!options.silent) {
    const outputs: string[] = [`${outDirName}/${OUTPUT_HTML_FILENAME}`];
    if (result.hasCss) {
      outputs.push(`${outDirName}/${OUTPUT_CSS_FILENAME}`);
    }
    if (result.hasJs) {
      outputs.push(`${outDirName}/${OUTPUT_JS_FILENAME}`);
    }
    if (result.assetsCopied) {
      outputs.push(`${outDirName}/assets/`);
    }

    console.log(`Build Grumpilan selesai dalam ${result.durationMs}ms:`);
    for (const file of outputs) {
      console.log(`  - ${file}`);
    }
  }

  return result;
}
