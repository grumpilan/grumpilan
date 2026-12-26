import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { parseCliArgs, readCliVersion } from '../src/cli.js';
import { DEFAULT_CONFIG, loadConfig, loadConfigWithMeta, resolveConfig } from '../src/config.js';
import { runInit } from '../src/commands/init.js';
import { resolveMimeType, startPreviewServer } from '../src/commands/preview.js';

const tempDirs: string[] = [];

/**
 * Membuat direktori sementara terisolasi yang otomatis dibersihkan setelah pengujian selesai.
 *
 * @returns Path absolut direktori sementara baru.
 */
function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'grumpilan-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('config', () => {
  it('menyediakan nilai default sesuai spesifikasi PRD', () => {
    assert.deepEqual(DEFAULT_CONFIG, {
      entry: {
        html: 'index.html',
        component: 'src/components/App.grum',
        css: 'src/css/style.css',
        js: 'src/js/script.js',
        assets: 'src/assets',
      },
      mountTarget: '#app',
      outDir: 'dist',
      dev: { port: 3000, host: 'localhost' },
      preview: { port: 4173, host: 'localhost' },
      build: { minify: true, sourcemap: false },
    });
  });

  it('menggabungkan override parsial tanpa memutasi DEFAULT_CONFIG', () => {
    const resolved = resolveConfig({
      outDir: 'public',
      entry: { css: 'src/styles/main.css' },
      dev: { port: 5173 },
      build: { sourcemap: true },
    });

    assert.equal(resolved.outDir, 'public');
    assert.equal(resolved.entry.css, 'src/styles/main.css');
    assert.equal(resolved.entry.js, 'src/js/script.js');
    assert.equal(resolved.dev.port, 5173);
    assert.equal(resolved.dev.host, 'localhost');
    assert.equal(resolved.build.minify, true);
    assert.equal(resolved.build.sourcemap, true);

    assert.equal(DEFAULT_CONFIG.outDir, 'dist');
    assert.equal(DEFAULT_CONFIG.entry.css, 'src/css/style.css');
    assert.equal(DEFAULT_CONFIG.dev.port, 3000);
    assert.equal(DEFAULT_CONFIG.build.sourcemap, false);
  });

  it('mengembalikan default config jika grumpilan.config.js tidak ada', async () => {
    const dir = createTempDir();
    const result = await loadConfigWithMeta(dir);

    assert.equal(result.configPath, null);
    assert.deepEqual(result.config, DEFAULT_CONFIG);
  });

  it('memuat dan memvalidasi grumpilan.config.js kustom', async () => {
    const dir = createTempDir();
    const configPath = join(dir, 'grumpilan.config.js');
    writeFileSync(
      configPath,
      `export default {
        mountTarget: '#root',
        preview: { port: 8088 },
        build: { minify: false }
      };`,
      'utf8',
    );

    const result = await loadConfigWithMeta(dir);
    assert.equal(result.configPath, resolve(configPath));
    assert.equal(result.config.mountTarget, '#root');
    assert.equal(result.config.preview.port, 8088);
    assert.equal(result.config.preview.host, 'localhost');
    assert.equal(result.config.build.minify, false);
    assert.equal(result.config.entry.component, 'src/components/App.grum');
  });

  it('menolak konfigurasi yang tidak valid dengan pesan error jelas', async () => {
    const dir = createTempDir();
    writeFileSync(
      join(dir, 'grumpilan.config.js'),
      'export default { dev: { port: 70000 } };',
      'utf8',
    );

    await assert.rejects(() => loadConfig(dir), /dev\.port/);

    writeFileSync(
      join(dir, 'grumpilan.config.js'),
      'export default "bukan objek";',
      'utf8',
    );

    await assert.rejects(() => loadConfig(dir), /export default/);

    writeFileSync(
      join(dir, 'grumpilan.config.js'),
      'export default { build: { minify: "ya" } };',
      'utf8',
    );

    await assert.rejects(() => loadConfig(dir), /build\.minify/);
  });

  it('memuat grumpilan.config.js ESM di proyek CommonJS (npm init -y) dan dengan relative import', async () => {
    const cjsDir = createTempDir();
    writeFileSync(join(cjsDir, 'package.json'), JSON.stringify({ name: 'cjs-app', type: 'commonjs' }), 'utf8');
    writeFileSync(
      join(cjsDir, 'grumpilan.config.js'),
      'export default { outDir: "public", dev: { port: 4000 } };',
      'utf8',
    );

    const cjsConfig = await loadConfig(cjsDir);
    assert.equal(cjsConfig.outDir, 'public');
    assert.equal(cjsConfig.dev.port, 4000);

    const typelessDir = createTempDir();
    writeFileSync(join(typelessDir, 'package.json'), JSON.stringify({ name: 'typeless-app' }), 'utf8');
    writeFileSync(
      join(typelessDir, 'helper.mjs'),
      'export const targetDir = "build-out";',
      'utf8',
    );
    writeFileSync(
      join(typelessDir, 'grumpilan.config.js'),
      'import { targetDir } from "./helper.mjs";\nexport default { outDir: targetDir };',
      'utf8',
    );

    const typelessConfig = await loadConfig(typelessDir);
    assert.equal(typelessConfig.outDir, 'build-out');
    const leftover = readdirSync(typelessDir).filter((name) => name.startsWith('.grumpilan-config-'));
    assert.deepEqual(leftover, []);

    const esmDir = createTempDir();
    writeFileSync(join(esmDir, 'package.json'), JSON.stringify({ name: 'esm-app', type: 'module' }), 'utf8');
    writeFileSync(
      join(esmDir, 'grumpilan.config.js'),
      'export default { preview: { port: 9090 } };',
      'utf8',
    );

    const esmConfig = await loadConfig(esmDir);
    assert.equal(esmConfig.preview.port, 9090);
  });
});

describe('init command', () => {
  it('membuat seluruh struktur folder dan file sesuai PRD', async () => {
    const cwd = createTempDir();
    const result = await runInit({ cwd, targetDir: 'test-app', silent: true });
    const projectDir = join(cwd, 'test-app');

    assert.equal(result.projectDir, resolve(projectDir));
    assert.equal(result.overwrittenFiles.length, 0);
    assert.equal(result.skippedFiles.length, 0);

    const expectedFiles = [
      'grumpilan.config.js',
      'index.html',
      'src/components/App.grum',
      'src/css/style.css',
      'src/css/styles/styles.css',
      'src/js/script.js',
      'src/js/scripts/main.js',
    ];

    for (const relPath of expectedFiles) {
      assert.equal(existsSync(join(projectDir, relPath)), true, `${relPath} harus ada`);
    }

    const assetsDir = join(projectDir, 'src/assets');
    assert.equal(existsSync(assetsDir), true, 'src/assets harus ada');
    assert.equal(statSync(assetsDir).isDirectory(), true);
    assert.deepEqual(readdirSync(assetsDir), []);

    assert.equal(result.createdFiles.length, expectedFiles.length);

    const appSource = readFileSync(join(projectDir, 'src/components/App.grum'), 'utf8');
    assert.match(appSource, /\$state\(0\)/);
    assert.match(appSource, /onclick=/);
    assert.match(appSource, /<style>/);

    const cssEntry = readFileSync(join(projectDir, 'src/css/style.css'), 'utf8');
    assert.match(cssEntry, /@import "\.\/styles\/styles\.css";/);

    const jsEntry = readFileSync(join(projectDir, 'src/js/script.js'), 'utf8');
    assert.match(jsEntry, /import "\.\/scripts\/main\.js";/);

    const loaded = await loadConfig(projectDir);
    assert.deepEqual(loaded, DEFAULT_CONFIG);
  });

  it('menghormati perlindungan overwrite saat file sudah ada tanpa --force', async () => {
    const cwd = createTempDir();
    await runInit({ cwd, targetDir: 'existing', silent: true });

    const htmlPath = join(cwd, 'existing', 'index.html');
    writeFileSync(htmlPath, '<h1>Kustom</h1>', 'utf8');

    const declined = await runInit({
      cwd,
      targetDir: 'existing',
      silent: true,
      confirmOverwrite: async (files) => {
        assert.ok(files.includes('index.html'));
        return false;
      },
    });
    assert.equal(readFileSync(htmlPath, 'utf8'), '<h1>Kustom</h1>');
    assert.ok(declined.skippedFiles.includes('index.html'));
    assert.equal(declined.overwrittenFiles.length, 0);

    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      await assert.rejects(
        () => runInit({ cwd, targetDir: 'existing', silent: true }),
        /--force/,
      );
    }

    const forced = await runInit({
      cwd,
      targetDir: 'existing',
      force: true,
      silent: true,
    });
    assert.ok(forced.overwrittenFiles.includes('index.html'));
    assert.match(readFileSync(htmlPath, 'utf8'), /<div id="app"><\/div>/);
  });

  it('menolak target berupa file biasa', async () => {
    const cwd = createTempDir();
    const filePath = join(cwd, 'bukan-folder');
    writeFileSync(filePath, 'halo', 'utf8');

    await assert.rejects(
      () => runInit({ cwd, targetDir: 'bukan-folder', silent: true }),
      /bukan direktori/,
    );
  });
});

describe('cli parser', () => {
  it('mem-parse perintah dan flag dengan benar', () => {
    const initArgs = parseCliArgs(['init', 'my-app', '--force']);
    assert.equal(initArgs.command, 'init');
    assert.deepEqual(initArgs.positionals, ['my-app']);
    assert.equal(initArgs.force, true);

    const previewArgs = parseCliArgs([
      'preview',
      '-p',
      '8080',
      '--host',
      '127.0.0.1',
      '--outDir',
      'build',
    ]);
    assert.equal(previewArgs.command, 'preview');
    assert.equal(previewArgs.port, 8080);
    assert.equal(previewArgs.host, '127.0.0.1');
    assert.equal(previewArgs.outDir, 'build');

    assert.equal(parseCliArgs([]).command, 'help');
    assert.equal(parseCliArgs(['--help']).command, 'help');
    assert.equal(parseCliArgs(['--help', '--version']).command, 'help');
    assert.equal(parseCliArgs(['-v']).command, 'version');
    assert.equal(readCliVersion(), '0.0.1');
  });

  it('menolak perintah tidak dikenal dan port tidak valid', () => {
    assert.throws(() => parseCliArgs(['unknown-cmd']), /Perintah tidak dikenal/);
    assert.throws(() => parseCliArgs(['preview', '--port', 'abc']), /--port/);
    assert.throws(() => parseCliArgs(['preview', '--port', '99999']), /--port/);
  });
});

describe('preview server', () => {
  it('menampilkan error ramah jika folder dist/ belum ada', async () => {
    const cwd = createTempDir();
    await assert.rejects(
      () => startPreviewServer({ cwd, port: 0, host: '127.0.0.1', silent: true }),
      /npx grumpilan build/,
    );
  });

  it('melayani file statis dengan MIME type akurat dan memblokir path traversal', async () => {
    const cwd = createTempDir();
    const distDir = join(cwd, 'dist');
    mkdirSync(join(distDir, 'assets'), { recursive: true });
    writeFileSync(join(distDir, 'index.html'), '<!doctype html><h1>OK</h1>', 'utf8');
    writeFileSync(join(distDir, 'style.min.css'), 'body{margin:0}', 'utf8');
    writeFileSync(join(distDir, 'script.min.js'), 'export const x = 1;', 'utf8');
    writeFileSync(join(distDir, 'assets', 'icon.svg'), '<svg></svg>', 'utf8');

    assert.equal(resolveMimeType('index.HTML'), 'text/html; charset=utf-8');
    assert.equal(resolveMimeType('font.woff2'), 'font/woff2');
    assert.equal(resolveMimeType('data.unknownext'), 'application/octet-stream');

    const server = await startPreviewServer({
      cwd,
      host: '127.0.0.1',
      port: 0,
      silent: true,
    });

    try {
      const htmlRes = await fetch(`${server.url}/`);
      assert.equal(htmlRes.status, 200);
      assert.match(htmlRes.headers.get('content-type') ?? '', /text\/html/);
      assert.equal(await htmlRes.text(), '<!doctype html><h1>OK</h1>');

      const cssRes = await fetch(`${server.url}/style.min.css`);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get('content-type') ?? '', /text\/css/);

      const jsRes = await fetch(`${server.url}/script.min.js`);
      assert.equal(jsRes.status, 200);
      assert.match(jsRes.headers.get('content-type') ?? '', /text\/javascript/);

      const svgRes = await fetch(`${server.url}/assets/icon.svg`);
      assert.equal(svgRes.status, 200);
      assert.equal(svgRes.headers.get('content-type'), 'image/svg+xml');

      const headRes = await fetch(`${server.url}/`, { method: 'HEAD' });
      assert.equal(headRes.status, 200);
      assert.equal(await headRes.text(), '');

      const missingRes = await fetch(`${server.url}/tidak-ada.js`);
      assert.equal(missingRes.status, 404);

      const postRes = await fetch(`${server.url}/`, { method: 'POST' });
      assert.equal(postRes.status, 405);

      const traversalStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
        const req = httpGet(
          {
            hostname: server.host,
            port: server.port,
            path: '/%2e%2e/package.json',
          },
          (res) => {
            res.resume();
            resolveStatus(res.statusCode ?? 0);
          },
        );
        req.on('error', rejectStatus);
      });
      assert.equal(traversalStatus, 403);

      const rawTraversalStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
        const req = httpGet(
          {
            hostname: server.host,
            port: server.port,
            path: '/../package.json',
          },
          (res) => {
            res.resume();
            resolveStatus(res.statusCode ?? 0);
          },
        );
        req.on('error', rejectStatus);
      });
      assert.equal(rawTraversalStatus, 403);
    } finally {
      await server.close();
    }
  });
});
