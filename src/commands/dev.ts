import { createReadStream, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { watch } from 'chokidar';
import { WebSocket, WebSocketServer } from 'ws';
import { runBundle } from '../bundler/esbuild.js';
import { CONFIG_FILENAME, loadConfig } from '../config.js';
import type { BundleResult, DevCommandOptions, DevServerHandle, GrumpilanConfig } from '../types.js';
import { resolveMimeType } from './preview.js';

/**
 * Nama folder cache sementara yang digunakan development server untuk menyimpan hasil build dev.
 */
export const DEV_CACHE_DIRNAME = '.grumpilan-cache';

/**
 * Path endpoint WebSocket internal untuk sinyal auto-reload.
 */
const WS_RELOAD_PATH = '/__grum_ws';

/**
 * Jeda debounce (ms) sebelum menjalankan rebuild otomatis setelah perubahan file.
 */
const REBUILD_DEBOUNCE_MS = 50;

/**
 * Snippet client WebSocket kecil yang disuntikkan ke HTML pada mode `dev` untuk auto-reload.
 */
const DEV_RELOAD_CLIENT_SCRIPT = `<script type="module">(() => {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(proto + '//' + location.host + '${WS_RELOAD_PATH}');
  ws.addEventListener('message', (event) => {
    try {
      const payload = JSON.parse(String(event.data));
      if (payload && payload.type === 'reload') {
        location.reload();
      }
    } catch {
      if (event.data === 'reload') {
        location.reload();
      }
    }
  });
})();</script>`;

/**
 * Menyelesaikan path URL menjadi lokasi file absolut yang aman di dalam root tertentu.
 *
 * @param rootDir - Direktori root yang diizinkan.
 * @param pathname - Pathname URL yang telah di-decode.
 * @returns Path absolut aman di dalam `rootDir`, atau `null` jika terjadi path traversal.
 */
function resolveSafePath(rootDir: string, pathname: string): string | null {
  const cleanRel = pathname.replace(/^\/+/, '');
  const candidate = resolve(rootDir, cleanRel);
  const rel = relative(rootDir, candidate);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    return null;
  }
  return candidate;
}

/**
 * Mengirim respons HTTP teks sederhana dengan status tertentu.
 *
 * @param res - Objek respons HTTP Node.js.
 * @param statusCode - Kode status HTTP.
 * @param message - Pesan teks respons.
 */
function sendText(res: ServerResponse, statusCode: number, message: string): void {
  const body = Buffer.from(message, 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.byteLength,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * Menangani request HTTP dev server dengan menyajikan aset dari `src/assets/` dan bundle dari cache.
 *
 * @param req - Objek request HTTP masuk.
 * @param res - Objek respons HTTP keluar.
 * @param cwd - Direktori root proyek pengguna.
 * @param cacheDir - Path absolut folder cache dev.
 * @param getConfig - Fungsi pengambil konfigurasi Grumpilan terkini.
 */
function handleDevRequest(
  req: IncomingMessage,
  res: ServerResponse,
  cwd: string,
  cacheDir: string,
  getConfig: () => GrumpilanConfig,
): void {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendText(res, 405, '405 Method Not Allowed');
    return;
  }

  let pathname: string;
  try {
    const rawUrl = req.url ?? '/';
    const rawPathname = rawUrl.split(/[?#]/, 1)[0] ?? '/';
    pathname = decodeURIComponent(rawPathname);
  } catch {
    sendText(res, 400, '400 Bad Request: URL tidak valid.');
    return;
  }

  let targetFile: string | null = null;
  if (pathname.startsWith('/assets/')) {
    const assetsDir = resolve(cwd, getConfig().entry.assets);
    const assetCandidate = resolveSafePath(assetsDir, pathname.slice('/assets/'.length));
    if (assetCandidate === null) {
      sendText(res, 403, '403 Forbidden');
      return;
    }
    if (existsSync(assetCandidate) && statSync(assetCandidate).isFile()) {
      targetFile = assetCandidate;
    }
  }

  if (targetFile === null) {
    const cacheCandidate = resolveSafePath(cacheDir, pathname);
    if (cacheCandidate === null) {
      sendText(res, 403, '403 Forbidden');
      return;
    }
    if (existsSync(cacheCandidate) && statSync(cacheCandidate).isDirectory()) {
      targetFile = join(cacheCandidate, 'index.html');
    } else if (pathname === '/') {
      targetFile = join(cacheDir, 'index.html');
    } else {
      targetFile = cacheCandidate;
    }
  }

  if (!existsSync(targetFile) || !statSync(targetFile).isFile()) {
    sendText(res, 404, `404 Not Found: ${pathname}`);
    return;
  }

  const stats = statSync(targetFile);
  res.writeHead(200, {
    'Content-Type': resolveMimeType(targetFile),
    'Content-Length': stats.size,
    'Cache-Control': 'no-store',
  });

  if (method === 'HEAD') {
    res.end();
    return;
  }

  const stream = createReadStream(targetFile);
  stream.on('error', () => {
    if (!res.headersSent) {
      sendText(res, 500, '500 Internal Server Error');
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}

/**
 * Mengubah error saat server dev mulai mendengarkan port menjadi pesan yang mudah dipahami.
 *
 * @param error - Error dari `http.Server`.
 * @param host - Alamat host target.
 * @param port - Nomor port target.
 * @returns Objek `Error` baru dengan pesan ramah developer.
 */
function formatDevListenError(error: NodeJS.ErrnoException, host: string, port: number): Error {
  if (error.code === 'EADDRINUSE') {
    return new Error(
      `Port ${port} di ${host} sudah dipakai. Gunakan flag --port <nomor> untuk memilih port lain.`,
    );
  }
  return new Error(`Gagal menjalankan dev server di http://${host}:${port}: ${error.message}`);
}

/**
 * Memulai development server Grumpilan lengkap dengan `.grumpilan-cache/`, WebSocket auto-reload,
 * dan pemantauan perubahan file menggunakan `chokidar`.
 *
 * @param options - Opsi direktori kerja, host, port, dan mode `silent`.
 * @returns Handle server aktif beserta URL, fungsi `rebuild()`, dan fungsi `close()`.
 */
export async function startDevServer(options: DevCommandOptions = {}): Promise<DevServerHandle> {
  const cwd = options.cwd ?? process.cwd();
  let config = await loadConfig(cwd);
  const host = options.host ?? config.dev.host;
  const port = options.port ?? config.dev.port;
  const cacheDir = resolve(cwd, DEV_CACHE_DIRNAME);

  const performBuild = async (): Promise<BundleResult> => {
    config = await loadConfig(cwd);
    rmSync(cacheDir, { recursive: true, force: true });
    mkdirSync(cacheDir, { recursive: true });
    return runBundle({
      cwd,
      config,
      mode: 'dev',
      outDir: cacheDir,
      devReloadScript: DEV_RELOAD_CLIENT_SCRIPT,
      copyAssets: false,
    });
  };

  await performBuild();

  const wss = new WebSocketServer({ noServer: true });
  const broadcastReload = (): void => {
    const message = JSON.stringify({ type: 'reload' });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    }
  };

  const server = createServer((req, res) => {
    handleDevRequest(req, res, cwd, cacheDir, () => config);
  });

  server.on('upgrade', (req, socket, head) => {
    const rawUrl = req.url ?? '/';
    const pathname = rawUrl.split(/[?#]/, 1)[0] ?? '/';
    if (pathname !== WS_RELOAD_PATH) {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: NodeJS.ErrnoException): void => {
      rejectListen(formatDevListenError(error, host, port));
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

  const watchPaths = [
    resolve(cwd, 'src'),
    resolve(cwd, config.entry.html),
    resolve(cwd, CONFIG_FILENAME),
  ];

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let rebuilding = false;
  let queuedRebuild = false;

  const triggerRebuild = async (): Promise<void> => {
    if (rebuilding) {
      queuedRebuild = true;
      return;
    }
    rebuilding = true;

    try {
      const result = await performBuild();
      broadcastReload();
      if (!options.silent) {
        console.log(`Rebuild selesai dalam ${result.durationMs}ms — mengirim reload.`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!options.silent) {
        console.error(`Build dev gagal: ${message}`);
      }
    } finally {
      rebuilding = false;
      if (queuedRebuild) {
        queuedRebuild = false;
        void triggerRebuild();
      }
    }
  };

  const watcher = watch(watchPaths, {
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: 40,
      pollInterval: 10,
    },
  });

  const scheduleRebuild = (): void => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void triggerRebuild();
    }, REBUILD_DEBOUNCE_MS);
  };

  watcher.on('add', scheduleRebuild);
  watcher.on('change', scheduleRebuild);
  watcher.on('unlink', scheduleRebuild);

  const rebuild = async (): Promise<BundleResult> => {
    const result = await performBuild();
    broadcastReload();
    return result;
  };

  const close = async (): Promise<void> => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    await watcher.close();
    for (const client of wss.clients) {
      client.close();
    }
    await new Promise<void>((resolveWs) => {
      wss.close(() => resolveWs());
    });
    await new Promise<void>((resolveHttp, rejectHttp) => {
      server.close((error) => {
        if (error) {
          rejectHttp(error);
        } else {
          resolveHttp();
        }
      });
    });
  };

  return {
    url,
    port: actualPort,
    host,
    rebuild,
    close,
  };
}

/**
 * Menjalankan perintah `grumpilan dev` dari CLI beserta handler penutupan bersih.
 *
 * @param options - Opsi konfigurasi server development.
 * @returns Handle dev server yang sedang aktif.
 */
export async function runDev(options: DevCommandOptions = {}): Promise<DevServerHandle> {
  const handle = await startDevServer(options);

  if (!options.silent) {
    console.log(`Grumpilan dev server berjalan di ${handle.url}`);
    console.log('Memantau perubahan pada src/**, index.html, dan grumpilan.config.js...');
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
