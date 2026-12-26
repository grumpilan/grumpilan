import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

/**
 * Direktori root repositori package `grumpilan`.
 */
const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Direktori output distribusi package NPM.
 */
const DIST_DIR = join(ROOT_DIR, 'dist');

/**
 * Membaca daftar nama dependencies dari `package.json` untuk ditandai sebagai external saat bundling CLI.
 *
 * @returns Array nama package dependency eksternal.
 */
function readExternalDependencies() {
  const pkgPath = join(ROOT_DIR, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  return Object.keys(pkg.dependencies ?? {});
}

/**
 * Membangun dan me-minify seluruh entry point distribusi package `grumpilan` ke `dist/`,
 * lalu men-generate file deklarasi `.d.ts` beserta komentar TSDoc ke `dist/types/`.
 */
async function buildPackage() {
  const startedAt = performance.now();
  const externalDeps = readExternalDependencies();

  rmSync(DIST_DIR, { recursive: true, force: true });

  await Promise.all([
    build({
      entryPoints: [join(ROOT_DIR, 'src', 'cli.ts')],
      outfile: join(DIST_DIR, 'cli.js'),
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: ['node18'],
      minify: true,
      external: externalDeps,
      logLevel: 'info',
    }),
    build({
      entryPoints: [join(ROOT_DIR, 'src', 'config.ts')],
      outfile: join(DIST_DIR, 'config.js'),
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: ['node18'],
      minify: true,
      logLevel: 'info',
    }),
    build({
      entryPoints: [join(ROOT_DIR, 'src', 'runtime', 'index.ts')],
      outfile: join(DIST_DIR, 'runtime.js'),
      bundle: true,
      platform: 'browser',
      format: 'esm',
      target: ['es2020'],
      minify: true,
      logLevel: 'info',
    }),
  ]);

  const tscBin = join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [tscBin, '-p', join(ROOT_DIR, 'tsconfig.json'), '--emitDeclarationOnly', '--outDir', join(DIST_DIR, 'types')],
    { stdio: 'inherit', cwd: ROOT_DIR },
  );

  const elapsedMs = Math.round(performance.now() - startedAt);
  console.log(`Package grumpilan berhasil di-build ke dist/ dalam ${elapsedMs}ms.`);
}

await buildPackage();
