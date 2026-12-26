import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { loadConfig } from '../config.js';
import type { PreviewCommandOptions, PreviewServerHandle } from '../types.js';

/**
 * Peta lengkap ekstensi file web ke header `Content-Type` yang sesuai.
 */
export const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
};

/**
 * Menentukan nilai MIME type berdasarkan ekstensi file.
 *
 * @param filePath - Path file yang akan dilayani server.
 * @returns String `Content-Type` yang sesuai atau `application/octet-stream` jika tidak dikenal.
 */
export function resolveMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

/**
 * Menyelesaikan URL request menjadi path file absolut yang aman di dalam `rootDir`.
 * Mengembalikan `null` jika path mencoba keluar dari `rootDir` (path traversal).
 *
 * @param rootDir - Path absolut folder output build (`dist/`).
 * @param pathname - Bagian pathname URL yang sudah di-decode.
 * @returns Path absolut file target di dalam `rootDir`, atau `null` jika tidak aman.
 */
function resolveSafeFilePath(rootDir: string, pathname: string): string | null {
  const normalizedRelative = pathname.replace(/^\/+/, '');
  const candidate = resolve(rootDir, normalizedRelative);
  const rel = relative(rootDir, candidate);

  if (rel.startsWith('..') || isAbsolute(rel)) {
    return null;
  }

  return candidate;
}

/**
 * Mengirim respons HTTP teks sederhana dengan status code tertentu.
 *
 * @param res - Objek respons HTTP Node.js.
 * @param statusCode - Kode status HTTP.
 * @param message - Pesan teks respons.
 */
function sendTextResponse(res: ServerResponse, statusCode: number, message: string): void {
  const body = Buffer.from(message, 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.byteLength,
  });
  res.end(body);
}

/**
 * Menangani satu request HTTP statis untuk direktori hasil build.
 *
 * @param req - Objek request HTTP masuk.
 * @param res - Objek respons HTTP keluar.
 * @param distDir - Path absolut folder `dist/` yang dilayani.
 */
function handlePreviewRequest(req: IncomingMessage, res: ServerResponse, distDir: string): void {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendTextResponse(res, 405, '405 Method Not Allowed');
    return;
  }

  let pathname: string;
  try {
    const rawUrl = req.url ?? '/';
    const rawPathname = rawUrl.split(/[?#]/, 1)[0] ?? '/';
    pathname = decodeURIComponent(rawPathname);
  } catch {
    sendTextResponse(res, 400, '400 Bad Request: URL tidak valid.');
    return;
  }

  const resolvedPath = resolveSafeFilePath(distDir, pathname);
  if (resolvedPath === null) {
    sendTextResponse(res, 403, '403 Forbidden');
    return;
  }

  let targetFile = resolvedPath;
  if (existsSync(targetFile) && statSync(targetFile).isDirectory()) {
    targetFile = join(targetFile, 'index.html');
  } else if (pathname === '/') {
    targetFile = join(distDir, 'index.html');
  }

  if (!existsSync(targetFile) || !statSync(targetFile).isFile()) {
    sendTextResponse(res, 404, `404 Not Found: ${pathname}`);
    return;
  }

  const stats = statSync(targetFile);
  res.writeHead(200, {
    'Content-Type': resolveMimeType(targetFile),
    'Content-Length': stats.size,
  });

  if (method === 'HEAD') {
    res.end();
    return;
  }

  const stream = createReadStream(targetFile);
  stream.on('error', () => {
    if (!res.headersSent) {
      sendTextResponse(res, 500, '500 Internal Server Error');
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}

/**
 * Mengubah error saat server preview mulai mendengarkan port menjadi pesan ramah developer.
 *
 * @param error - Error yang dipancarkan oleh `http.Server`.
 * @param host - Alamat host target.
 * @param port - Nomor port target.
 * @returns Objek `Error` baru dengan pesan yang jelas.
 */
function formatListenError(error: NodeJS.ErrnoException, host: string, port: number): Error {
  if (error.code === 'EADDRINUSE') {
    return new Error(
      `Port ${port} di ${host} sudah dipakai. Gunakan flag --port <nomor> untuk memilih port lain.`,
    );
  }
  return new Error(`Gagal menjalankan server preview di http://${host}:${port}: ${error.message}`);
}

/**
 * Memulai static HTTP server untuk melayani folder hasil build (`dist/`).
 *
 * @param options - Opsi direktori kerja, folder output, host, dan port.
 * @returns Handle server aktif beserta URL dan fungsi `close()`.
 */
export async function startPreviewServer(
  options: PreviewCommandOptions = {},
): Promise<PreviewServerHandle> {
  const cwd = options.cwd ?? process.cwd();
  const config = await loadConfig(cwd);
  const outDirName = options.outDir ?? config.outDir;
  const distDir = resolve(cwd, outDirName);
  const host = options.host ?? config.preview.host;
  const port = options.port ?? config.preview.port;

  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    throw new Error(
      `Folder hasil build "${outDirName}" tidak ditemukan di ${distDir}. Jalankan "npx grumpilan build" terlebih dahulu.`,
    );
  }

  const server = createServer((req, res) => {
    handlePreviewRequest(req, res, distDir);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: NodeJS.ErrnoException): void => {
      rejectListen(formatListenError(error, host, port));
    };

    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolveListen();
    });
  });

  const address = server.address() as AddressInfo | null;
  const actualPort = address?.port ?? port;
  const url = `http://${host}:${actualPort}`;

  const close = (): Promise<void> =>
    new Promise<void>((resolveClose, rejectClose) => {
      server.close((error) => {
        if (error) {
          rejectClose(error);
        } else {
          resolveClose();
        }
      });
    });

  return {
    url,
    port: actualPort,
    host,
    close,
  };
}

/**
 * Menjalankan perintah `grumpilan preview` dari CLI dan mencetak URL server aktif.
 *
 * @param options - Opsi konfigurasi server preview.
 * @returns Handle server preview yang sedang berjalan.
 */
export async function runPreview(
  options: PreviewCommandOptions = {},
): Promise<PreviewServerHandle> {
  const handle = await startPreviewServer(options);

  if (!options.silent) {
    console.log(`Grumpilan preview server berjalan di ${handle.url}`);
    console.log('Tekan Ctrl+C untuk menghentikan server.');
  }

  const shutdown = (): void => {
    void handle.close().finally(() => {
      process.exit(0);
    });
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return handle;
}
