import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runBuild } from './commands/build.js';
import { runDev } from './commands/dev.js';
import { runInit } from './commands/init.js';
import { runPreview } from './commands/preview.js';
import type { CliCommandName, ParsedCliArgs } from './types.js';

/**
 * Versi fallback CLI jika file `package.json` tidak dapat dibaca saat runtime.
 */
const FALLBACK_CLI_VERSION = '0.0.1';

/**
 * Teks bantuan resmi untuk perintah `grumpilan --help`.
 */
export const HELP_TEXT = `Grumpilan — Zero-config frontend framework & build tool (.grum)

Penggunaan:
  grumpilan <perintah> [opsi]
  grum <perintah> [opsi]

Perintah:
  init [dir]    Membuat struktur proyek Grumpilan baru
  dev           Menjalankan development server dengan auto-reload
  build         Mem-build aplikasi produksi ke folder dist/
  preview       Menjalankan static preview server untuk folder dist/

Opsi:
  -f, --force       Menimpa file yang sudah ada saat menjalankan init
  -p, --port <num>  Mengatur port HTTP server (dev/preview)
      --host <host> Mengatur alamat host HTTP server (dev/preview)
      --outDir <d>  Mengatur direktori output build/preview
  -h, --help        Menampilkan bantuan ini
  -v, --version     Menampilkan versi Grumpilan
`;

/**
 * Daftar perintah CLI utama yang dikenali oleh parser.
 */
const KNOWN_COMMANDS = new Set<string>(['init', 'dev', 'build', 'preview']);

/**
 * Membaca versi package `grumpilan` dari `package.json` terdekat.
 *
 * @returns String versi package (contoh: `0.0.1`).
 */
export function readCliVersion(): string {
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
          (parsed as { name?: unknown }).name === 'grumpilan' &&
          'version' in parsed &&
          typeof (parsed as { version?: unknown }).version === 'string'
        ) {
          return (parsed as { version: string }).version;
        }
      } catch {
        // lanjut mencari ke direktori induk jika package.json tidak terbaca
      }
    }

    const parentDir = dirname(currentDir);
    if (parentDir === currentDir) {
      return FALLBACK_CLI_VERSION;
    }
    currentDir = parentDir;
  }
}

/**
 * Memvalidasi dan mengonversi nilai flag `--port` menjadi angka bulat valid.
 *
 * @param rawPort - String mentah dari flag `--port`.
 * @returns Nomor port antara `0` sampai `65535`.
 */
function parsePortFlag(rawPort: string): number {
  if (!/^\d+$/.test(rawPort)) {
    throw new Error(`Nilai --port tidak valid: "${rawPort}". Gunakan angka bulat 0-65535.`);
  }
  const parsed = Number(rawPort);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Nilai --port di luar rentang: ${rawPort}. Gunakan angka bulat 0-65535.`);
  }
  return parsed;
}

/**
 * Mem-parse argumen baris perintah menggunakan `node:util` `parseArgs`.
 *
 * @param argv - Daftar argumen CLI tanpa executable Node dan path script.
 * @returns Struktur argumen CLI yang sudah divalidasi dan dinormalisasi.
 */
export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
      force: { type: 'boolean', short: 'f', default: false },
      port: { type: 'string', short: 'p' },
      host: { type: 'string' },
      outDir: { type: 'string' },
    },
  });

  const help = Boolean(values.help);
  const version = Boolean(values.version);
  const force = Boolean(values.force);
  const rawCommand = positionals[0];

  let command: CliCommandName;
  if (help) {
    command = 'help';
  } else if (version) {
    command = 'version';
  } else if (rawCommand === undefined) {
    command = 'help';
  } else if (KNOWN_COMMANDS.has(rawCommand)) {
    command = rawCommand as CliCommandName;
  } else {
    throw new Error(
      `Perintah tidak dikenal: "${rawCommand}". Jalankan "grumpilan --help" untuk melihat daftar perintah.`,
    );
  }

  const parsed: ParsedCliArgs = {
    command,
    positionals: positionals.slice(1),
    force,
    help,
    version,
  };

  if (values.port !== undefined) {
    parsed.port = parsePortFlag(values.port);
  }
  if (values.host !== undefined) {
    parsed.host = values.host;
  }
  if (values.outDir !== undefined) {
    parsed.outDir = values.outDir;
  }

  return parsed;
}

/**
 * Menjalankan router utama CLI Grumpilan berdasarkan argumen baris perintah.
 *
 * @param argv - Daftar argumen CLI (default: `process.argv.slice(2)`).
 * @returns Kode keluar CLI (`0` untuk sukses, `1` untuk kegagalan).
 */
export async function runCli(argv: string[] = process.argv.slice(2)): Promise<number> {
  try {
    const parsed = parseCliArgs(argv);

    switch (parsed.command) {
      case 'help': {
        console.log(HELP_TEXT);
        return 0;
      }
      case 'version': {
        console.log(readCliVersion());
        return 0;
      }
      case 'init': {
        await runInit({
          targetDir: parsed.positionals[0],
          force: parsed.force,
        });
        return 0;
      }
      case 'preview': {
        await runPreview({
          outDir: parsed.outDir,
          port: parsed.port,
          host: parsed.host,
        });
        return 0;
      }
      case 'dev': {
        await runDev({
          port: parsed.port,
          host: parsed.host,
        });
        return 0;
      }
      case 'build': {
        await runBuild({
          outDir: parsed.outDir,
        });
        return 0;
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Error: ${message}`);
    process.exitCode = 1;
    return 1;
  }
}

const entryArg = process.argv[1];
if (entryArg !== undefined && resolve(entryArg) === fileURLToPath(import.meta.url)) {
  void runCli(process.argv.slice(2));
}
