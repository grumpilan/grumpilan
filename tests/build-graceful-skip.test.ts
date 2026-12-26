import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import WebSocket from 'ws';
import { runBuild } from '../src/commands/build.js';
import { startDevServer } from '../src/commands/dev.js';
import { runInit } from '../src/commands/init.js';
import { createScopeHash } from '../src/compiler/index.js';
import { injectAssets, minifyHtml, processHtml } from '../src/bundler/html-processor.js';
import { resolveConfig } from '../src/config.js';

const tempDirs: string[] = [];

/**
 * Membuat direktori sementara terisolasi yang otomatis dihapus setelah tiap test selesai.
 *
 * @returns Path absolut direktori sementara.
 */
function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'grumpilan-build-'));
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

describe('html-processor', () => {
  it('mendeteksi Pola A dan Pola B serta menyuntikkan aset secara kondisional', () => {
    const cwd = createTempDir();
    mkdirSync(join(cwd, 'src', 'components', 'Badge'), { recursive: true });
    writeFileSync(join(cwd, 'src', 'components', 'App.grum'), '<main>App</main>', 'utf8');
    writeFileSync(join(cwd, 'src', 'components', 'Navbar.grum'), '<nav>Nav</nav>', 'utf8');
    writeFileSync(
      join(cwd, 'src', 'components', 'Badge', 'Badge.grum'),
      '<span>Badge</span>',
      'utf8',
    );

    const html = `<!doctype html>
<html>
  <head><title>Demo</title></head>
  <body>
    <!-- <Navbar ignored="true" /> -->
    <Navbar theme="dark" count={3} sticky />
    <Badge label="Baru"></Badge>
    <div id="app"></div>
  </body>
</html>`;

    const config = resolveConfig();
    const processed = processHtml(html, { cwd, config });

    assert.equal(processed.hasRootMount, true);
    assert.equal(processed.islands.length, 2);
    assert.deepEqual(processed.islands[0]?.props, { theme: 'dark', count: 3, sticky: true });
    assert.deepEqual(processed.islands[1]?.props, { label: 'Baru' });
    assert.match(processed.html, /<div data-grum-island="0"><\/div>/);
    assert.match(processed.html, /<div data-grum-island="1"><\/div>/);
    assert.match(processed.html, /<div id="app"><\/div>/);

    const noAssets = injectAssets(processed.html, { hasCss: false, hasJs: false });
    assert.doesNotMatch(noAssets, /<link/);
    assert.doesNotMatch(noAssets, /<script/);

    const minified = minifyHtml(
      '<div>  <p>Halo</p> <!-- hapus --> <pre>  spasi  \n  tetap  </pre> </div>',
    );
    assert.doesNotMatch(minified, /hapus/);
    assert.match(minified, /<pre>  spasi  \n  tetap  <\/pre>/);
  });
});

describe('build pipeline & graceful skip', () => {
  it('mem-build proyek penuh (Pola A + Pola B + Universal Reactivity .grum.ts + deduplikasi CSS)', async () => {
    const cwd = createTempDir();
    await runInit({ cwd, silent: true });

    writeFileSync(
      join(cwd, 'src', 'js', 'store.grum.ts'),
      `export let sharedCount: number = $state<number>(1);
export const sharedDouble: number = $derived(sharedCount * 2);
export function addShared(): void {
  sharedCount += 1;
}`,
      'utf8',
    );

    writeFileSync(
      join(cwd, 'src', 'components', 'Card.grum'),
      `<script>
  let { title = 'Card' } = $props();
</script>
<section class="card"><h3>{title}</h3></section>
<style>
  .card { border: 1px solid #cbd5e1; padding: 12px; }
</style>`,
      'utf8',
    );

    writeFileSync(
      join(cwd, 'src', 'components', 'Navbar.grum'),
      `<script>
  import Card from './Card.grum';
  let { theme = 'light' } = $props();
</script>
<nav class="nav" data-theme={theme}><Card title="NavCard" /></nav>
<style>
  .nav { padding: 8px; }
</style>`,
      'utf8',
    );

    writeFileSync(
      join(cwd, 'src', 'components', 'Counter.grum'),
      `<script>
  let { initial = 0, enabled = false } = $props();
  let count = $state(0);
</script>
<button disabled={!enabled} onclick={() => count += 1}>{initial}:{count}</button>`,
      'utf8',
    );

    writeFileSync(
      join(cwd, 'src', 'components', 'App.grum'),
      `<script>
  import Card from './Card.grum';
  import { sharedCount, sharedDouble, addShared } from '../js/store.grum.ts';
</script>
<main class="app">
  <Card title="AppCard" />
  <button onclick={addShared}>{sharedCount.get()} / {sharedDouble.get()}</button>
</main>
<style>
  .app { color: #0f172a; }
</style>`,
      'utf8',
    );

    writeFileSync(
      join(cwd, 'index.html'),
      `<!doctype html>
<html>
  <head><title>Full Build</title></head>
  <body>
    <Navbar theme="dark" />
    <Counter initial={5} enabled />
    <Counter initial={10} />
    <div id="app"></div>
  </body>
</html>`,
      'utf8',
    );

    writeFileSync(
      join(cwd, 'src', 'assets', 'logo.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      'utf8',
    );

    const result = await runBuild({ cwd, silent: true });
    assert.equal(result.hasCss, true);
    assert.equal(result.hasJs, true);
    assert.equal(result.hasRootMount, true);
    assert.equal(result.islands.length, 3);
    assert.equal(result.assetsCopied, true);

    const distHtml = readFileSync(join(cwd, 'dist', 'index.html'), 'utf8');
    const distCss = readFileSync(join(cwd, 'dist', 'style.min.css'), 'utf8');
    const distJs = readFileSync(join(cwd, 'dist', 'script.min.js'), 'utf8');

    assert.match(distHtml, /<link rel="stylesheet" href="\.\/style\.min\.css" \/>/);
    assert.match(distHtml, /<script type="module" src="\.\/script\.min\.js"><\/script>/);
    assert.match(distHtml, /data-grum-island="0"/);
    assert.match(distHtml, /data-grum-island="1"/);
    assert.match(distHtml, /data-grum-island="2"/);
    assert.doesNotMatch(distHtml, /<Navbar/);
    assert.doesNotMatch(distHtml, /<Counter/);

    assert.equal(existsSync(join(cwd, 'dist', 'assets', 'logo.svg')), true);

    const cardHash = createScopeHash(join(cwd, 'src', 'components', 'Card.grum'));
    const cardMatches = distCss.match(new RegExp(`\\.card\\.${cardHash}`, 'g')) ?? [];
    assert.equal(cardMatches.length, 1, 'Scoped CSS Card.grum tidak boleh terduplikasi');

    const globalCssIndex = distCss.indexOf('box-sizing:border-box');
    const componentCssIndex = distCss.indexOf(`.card.${cardHash}`);
    assert.ok(globalCssIndex !== -1 && componentCssIndex !== -1);
    assert.ok(globalCssIndex < componentCssIndex, 'CSS global harus dimuat sebelum Scoped CSS');

    assert.match(distJs, /theme:"dark"/);
    assert.match(distJs, /initial:5/);
    assert.match(distJs, /enabled:!0|enabled:true/);
    assert.match(distJs, /initial:10/);
  });

  it('tetap sukses saat src/js/ dihapus (Graceful Skip JS pengguna)', async () => {
    const cwd = createTempDir();
    await runInit({ cwd, silent: true });
    rmSync(join(cwd, 'src', 'js'), { recursive: true, force: true });

    const result = await runBuild({ cwd, silent: true });
    assert.equal(result.hasCss, true);
    assert.equal(result.hasJs, true);
    assert.equal(existsSync(join(cwd, 'dist', 'index.html')), true);
    assert.equal(existsSync(join(cwd, 'dist', 'style.min.css')), true);
    assert.equal(existsSync(join(cwd, 'dist', 'script.min.js')), true);
  });

  it('tetap sukses saat src/css/ dan src/assets/ dihapus serta tidak menyuntikkan <link> jika tanpa CSS komponen', async () => {
    const cwd = createTempDir();
    await runInit({ cwd, silent: true });
    rmSync(join(cwd, 'src', 'css'), { recursive: true, force: true });
    rmSync(join(cwd, 'src', 'assets'), { recursive: true, force: true });
    writeFileSync(
      join(cwd, 'src', 'components', 'App.grum'),
      '<script>let n = $state(0);</script><button onclick={() => n += 1}>{n}</button>',
      'utf8',
    );

    const result = await runBuild({ cwd, silent: true });
    assert.equal(result.hasCss, false);
    assert.equal(result.hasJs, true);
    assert.equal(result.assetsCopied, false);
    assert.equal(existsSync(join(cwd, 'dist', 'style.min.css')), false);
    assert.equal(existsSync(join(cwd, 'dist', 'assets')), false);

    const distHtml = readFileSync(join(cwd, 'dist', 'index.html'), 'utf8');
    assert.doesNotMatch(distHtml, /<link\b/i);
    assert.match(distHtml, /<script type="module" src="\.\/script\.min\.js"><\/script>/);
  });

  it('tetap sukses saat src/components/ dan src/js/ dihapus (mode CSS-only)', async () => {
    const cwd = createTempDir();
    await runInit({ cwd, silent: true });
    rmSync(join(cwd, 'src', 'components'), { recursive: true, force: true });
    rmSync(join(cwd, 'src', 'js'), { recursive: true, force: true });

    const result = await runBuild({ cwd, silent: true });
    assert.equal(result.hasCss, true);
    assert.equal(result.hasJs, false);
    assert.equal(existsSync(join(cwd, 'dist', 'style.min.css')), true);
    assert.equal(existsSync(join(cwd, 'dist', 'script.min.js')), false);

    const distHtml = readFileSync(join(cwd, 'dist', 'index.html'), 'utf8');
    assert.match(distHtml, /<link rel="stylesheet" href="\.\/style\.min\.css" \/>/);
    assert.doesNotMatch(distHtml, /<script\b/i);
  });
});

describe('dev server', () => {
  it('melayani bundle dev, src/assets/, dan mengirim pesan reload via WebSocket saat rebuild', async () => {
    const cwd = createTempDir();
    await runInit({ cwd, silent: true });
    writeFileSync(
      join(cwd, 'src', 'assets', 'icon.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      'utf8',
    );

    const server = await startDevServer({
      cwd,
      host: '127.0.0.1',
      port: 0,
      silent: true,
    });

    try {
      const htmlRes = await fetch(`${server.url}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.match(html, /\/__grum_ws/);
      assert.match(html, /style\.min\.css/);
      assert.match(html, /script\.min\.js/);

      const cssRes = await fetch(`${server.url}/style.min.css`);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get('content-type') ?? '', /text\/css/);

      const jsRes = await fetch(`${server.url}/script.min.js`);
      assert.equal(jsRes.status, 200);
      assert.match(jsRes.headers.get('content-type') ?? '', /text\/javascript/);

      const assetRes = await fetch(`${server.url}/assets/icon.svg`);
      assert.equal(assetRes.status, 200);
      assert.equal(assetRes.headers.get('content-type'), 'image/svg+xml');

      const wsUrl = `ws://${server.host}:${server.port}/__grum_ws`;
      const reloadPayload = await new Promise<string>((resolveMsg, rejectMsg) => {
        const client = new WebSocket(wsUrl);
        client.on('error', rejectMsg);
        client.on('open', () => {
          void server.rebuild().catch(rejectMsg);
        });
        client.on('message', (data) => {
          const text = String(data);
          client.close();
          resolveMsg(text);
        });
      });

      assert.deepEqual(JSON.parse(reloadPayload), { type: 'reload' });
    } finally {
      await server.close();
    }
  });
});
