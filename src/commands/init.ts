import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import type { InitCommandOptions, InitCommandResult } from '../types.js';

/**
 * Nama file penanda direktori kosong di template yang tidak ikut disalin ke proyek pengguna.
 */
const GITKEEP_FILENAME = '.gitkeep';

/**
 * Subpath relatif folder template bawaan dari root package `grumpilan`.
 */
const DEFAULT_TEMPLATE_SUBPATH = join('templates', 'default');

/**
 * Memeriksa apakah suatu direktori adalah root package `grumpilan` yang memiliki folder template.
 *
 * @param dir - Path absolut direktori kandidat.
 * @returns `true` jika `package.json` milik `grumpilan` dan `templates/default` tersedia.
 */
function isGrumpilanPackageRoot(dir: string): boolean {
  const pkgPath = join(dir, 'package.json');
  const templatePath = join(dir, DEFAULT_TEMPLATE_SUBPATH);
  if (!existsSync(pkgPath) || !existsSync(templatePath)) {
    return false;
  }

  try {
    const raw = readFileSync(pkgPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'name' in parsed &&
      (parsed as { name?: unknown }).name === 'grumpilan'
    );
  } catch {
    return false;
  }
}

/**
 * Mencari path absolut folder `templates/default` dari lokasi modul saat runtime.
 * Berfungsi baik dari `src/`, `dist/`, maupun `.test-dist/src/`.
 *
 * @returns Path absolut direktori template default Grumpilan.
 */
export function resolveTemplateDir(): string {
  let currentDir = dirname(fileURLToPath(import.meta.url));

  while (true) {
    if (isGrumpilanPackageRoot(currentDir)) {
      return join(currentDir, DEFAULT_TEMPLATE_SUBPATH);
    }

    const parentDir = dirname(currentDir);
    if (parentDir === currentDir) {
      break;
    }
    currentDir = parentDir;
  }

  throw new Error(
    'Folder template "templates/default" tidak ditemukan. Pastikan instalasi package grumpilan tidak rusak.',
  );
}

/**
 * Daftar entri hasil pemindaian rekursif folder template.
 */
interface TemplateEntries {
  /** Path relatif seluruh direktori di dalam template (menggunakan separator `/`). */
  directories: string[];
  /** Path relatif seluruh file template selain `.gitkeep` (menggunakan separator `/`). */
  files: string[];
}

/**
 * Mengonversi separator path OS menjadi slash POSIX (`/`) agar konsisten lintas platform.
 *
 * @param filePath - Path relatif yang akan dinormalisasi.
 * @returns Path relatif dengan separator `/`.
 */
function toPosixPath(filePath: string): string {
  return filePath.replaceAll('\\', '/');
}

/**
 * Memindai struktur direktori dan file template secara rekursif.
 *
 * @param rootDir - Path absolut root template.
 * @param currentDir - Path absolut direktori yang sedang dipindai.
 * @param acc - Akumulator hasil pemindaian.
 * @returns Daftar direktori dan file template relatif terhadap `rootDir`.
 */
function collectTemplateEntries(
  rootDir: string,
  currentDir: string = rootDir,
  acc: TemplateEntries = { directories: [], files: [] },
): TemplateEntries {
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  for (const entry of entries) {
    const fullPath = join(currentDir, entry.name);
    const relPath = toPosixPath(relative(rootDir, fullPath));

    if (entry.isDirectory()) {
      acc.directories.push(relPath);
      collectTemplateEntries(rootDir, fullPath, acc);
    } else if (entry.isFile() && entry.name !== GITKEEP_FILENAME) {
      acc.files.push(relPath);
    }
  }

  return acc;
}

/**
 * Meminta konfirmasi interaktif kepada pengguna di terminal sebelum menimpa file yang ada.
 *
 * @param conflictingFiles - Daftar path relatif file yang akan tertimpa.
 * @returns `true` jika pengguna menyetujui penimpaan file.
 */
async function promptOverwriteConfirmation(conflictingFiles: string[]): Promise<boolean> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const listPreview = conflictingFiles.map((file) => `  - ${file}`).join('\n');
    const answer = await rl.question(
      `File Grumpilan berikut sudah ada:\n${listPreview}\nTimpa file tersebut? (y/N): `,
    );
    const normalized = answer.trim().toLowerCase();
    return normalized === 'y' || normalized === 'yes';
  } finally {
    rl.close();
  }
}

/**
 * Memastikan path target bukan file biasa (harus belum ada atau berupa direktori).
 *
 * @param projectDir - Path absolut direktori proyek target.
 */
function assertTargetIsDirectory(projectDir: string): void {
  if (!existsSync(projectDir)) {
    return;
  }

  if (!statSync(projectDir).isDirectory()) {
    throw new Error(
      `Target "${projectDir}" sudah ada dan bukan direktori. Pilih nama folder lain.`,
    );
  }
}

/**
 * Menjalankan perintah `grumpilan init` untuk membuat struktur proyek standar baru.
 *
 * @param options - Opsi inisialisasi proyek termasuk target direktori dan flag `force`.
 * @returns Ringkasan direktori proyek dan daftar file yang dibuat, ditimpa, atau dilewati.
 */
export async function runInit(options: InitCommandOptions = {}): Promise<InitCommandResult> {
  const cwd = options.cwd ?? process.cwd();
  const targetDir = options.targetDir?.trim();
  const projectDir = targetDir && targetDir.length > 0 ? resolve(cwd, targetDir) : resolve(cwd);
  const templateDir = resolveTemplateDir();

  assertTargetIsDirectory(projectDir);

  const entries = collectTemplateEntries(templateDir);
  const conflictingFiles = entries.files.filter((relPath) =>
    existsSync(join(projectDir, relPath)),
  );

  let shouldOverwrite = Boolean(options.force);
  if (conflictingFiles.length > 0 && !shouldOverwrite) {
    if (options.confirmOverwrite) {
      shouldOverwrite = await options.confirmOverwrite(conflictingFiles);
    } else if (process.stdin.isTTY && process.stdout.isTTY) {
      shouldOverwrite = await promptOverwriteConfirmation(conflictingFiles);
    } else {
      const fileList = conflictingFiles.join(', ');
      throw new Error(
        `Direktori "${projectDir}" sudah berisi file Grumpilan (${fileList}). Gunakan flag --force untuk menimpa.`,
      );
    }
  }

  mkdirSync(projectDir, { recursive: true });
  for (const relDir of entries.directories) {
    mkdirSync(join(projectDir, relDir), { recursive: true });
  }

  const createdFiles: string[] = [];
  const overwrittenFiles: string[] = [];
  const skippedFiles: string[] = [];

  for (const relFile of entries.files) {
    const srcPath = join(templateDir, relFile);
    const destPath = join(projectDir, relFile);
    const existed = existsSync(destPath);

    if (existed && !shouldOverwrite) {
      skippedFiles.push(relFile);
      continue;
    }

    mkdirSync(dirname(destPath), { recursive: true });
    copyFileSync(srcPath, destPath);

    if (existed) {
      overwrittenFiles.push(relFile);
    } else {
      createdFiles.push(relFile);
    }
  }

  if (!options.silent) {
    const displayDir = targetDir && targetDir.length > 0 ? targetDir : '.';
    console.log(`Proyek Grumpilan siap di ${projectDir}`);
    if (createdFiles.length > 0) {
      console.log(`  Dibuat: ${createdFiles.length} file`);
    }
    if (overwrittenFiles.length > 0) {
      console.log(`  Ditimpa: ${overwrittenFiles.length} file`);
    }
    if (skippedFiles.length > 0) {
      console.log(`  Dilewati: ${skippedFiles.length} file`);
    }
    console.log('');
    console.log('Langkah berikutnya:');
    if (displayDir !== '.') {
      console.log(`  cd ${displayDir}`);
    }
    console.log('  npx grumpilan dev');
    console.log('  npx grumpilan build');
  }

  return {
    projectDir,
    createdFiles,
    overwrittenFiles,
    skippedFiles,
  };
}
