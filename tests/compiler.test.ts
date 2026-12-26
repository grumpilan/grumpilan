import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parse as acornParse } from 'acorn';
import {
  compileGrum,
  createScopeHash,
  parseGrum,
  scopeCss,
  transformJs,
  transformTemplate,
} from '../src/compiler/index.js';

/**
 * Memastikan hasil kompilasi JavaScript merupakan modul ESM yang valid secara sintaks.
 *
 * @param code - Kode JavaScript hasil kompilasi.
 */
function assertValidEsm(code: string): void {
  assert.doesNotThrow(() => {
    acornParse(code, { ecmaVersion: 'latest', sourceType: 'module' });
  }, `Hasil kompilasi bukan ESM valid:\n${code}`);
}

describe('compiler hash & parse', () => {
  it('menghasilkan hash deterministik 6 karakter dengan normalisasi separator path', () => {
    const winHash = createScopeHash('src\\components\\App.grum');
    const posixHash = createScopeHash('src/components/App.grum');
    const otherHash = createScopeHash('src/components/Card.grum');

    assert.match(winHash, /^grum-[a-f0-9]{6}$/);
    assert.equal(winHash, posixHash);
    assert.notEqual(winHash, otherHash);
  });

  it('memisahkan script (js/ts), style, dan template serta mengabaikan tag dalam komentar', () => {
    const source = `
<!-- <script>ignored()</script> -->
<script lang="ts">
  let count: number = $state(0);
</script>

<div class="box">{count}</div>

<style>
  .box { color: red; }
</style>

<style>
  p { margin: 0; }
</style>
`;

    const parsed = parseGrum(source, 'Counter.grum');
    assert.equal(parsed.scriptLang, 'ts');
    assert.match(parsed.script, /let count: number = \$state\(0\);/);
    assert.match(parsed.template, /<div class="box">\{count\}<\/div>/);
    assert.match(parsed.style, /\.box \{ color: red; \}/);
    assert.match(parsed.style, /p \{ margin: 0; \}/);
  });

  it('menolak tag tidak tertutup atau lebih dari satu blok script', () => {
    assert.throws(() => parseGrum('<script>let x = 1;', 'Bad.grum'), /tidak ditemukan/);
    assert.throws(() => parseGrum('<style>.a{}', 'Bad.grum'), /tidak ditemukan/);
    assert.throws(
      () => parseGrum('<script>const a = 1;</script><script>const b = 2;</script>', 'Bad.grum'),
      /satu blok <script>/,
    );
  });
});

describe('compiler scopeCss', () => {
  it('menambahkan class hash ke selector biasa, pseudo, combinator, dan @media', () => {
    const css = `
      .card { padding: 1rem; }
      button:hover { opacity: 0.9; }
      div > p.lead::first-line { color: blue; }
      @media (max-width: 600px) {
        .card { padding: 0.5rem; }
      }
      @keyframes fade {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      @font-face {
        font-family: "Demo";
      }
    `;

    const scoped = scopeCss(css, 'grum-a1b2c3');
    assert.match(scoped, /\.card\.grum-a1b2c3\s*\{/);
    assert.match(scoped, /button\.grum-a1b2c3:hover\s*\{/);
    assert.match(scoped, /div\.grum-a1b2c3 > p\.lead\.grum-a1b2c3::first-line\s*\{/);
    assert.match(scoped, /@media \(max-width: 600px\)[\s\S]*\.card\.grum-a1b2c3\s*\{/);
    assert.match(scoped, /@keyframes fade[\s\S]*from \{ opacity: 0; \}[\s\S]*to \{ opacity: 1; \}/);
    assert.doesNotMatch(scoped, /from\.grum-a1b2c3/);
    assert.doesNotMatch(scoped, /@font-face\.grum-a1b2c3/);
  });

  it('tidak men-scope selector yang dibungkus :global(...)', () => {
    const css = `
      :global(body) { margin: 0; }
      :global(.dark) .panel { background: #111; }
      .panel :global(a:not(.disabled)) { color: cyan; }
      :global(.a), :global(.b) { display: block; }
    `;

    const scoped = scopeCss(css, 'grum-112233');
    assert.match(scoped, /\bbody\s*\{ margin: 0; \}/);
    assert.doesNotMatch(scoped, /body\.grum-112233/);
    assert.match(scoped, /\.dark \.panel\.grum-112233\s*\{/);
    assert.match(scoped, /\.panel\.grum-112233 a:not\(\.disabled\)\s*\{/);
    assert.doesNotMatch(scoped, /a\.grum-112233/);
    assert.match(scoped, /\.a,\s*\.b\s*\{/);
  });
});

describe('compiler transformJs & Universal Reactivity', () => {
  it('mentransformasi $state, $state.raw, $state.snapshot, $derived, $derived.by, dan $effect', () => {
    const source = `
      let count = $state(0);
      let rawList = $state.raw([1, 2]);
      let user = $state({ name: 'Andi' });
      let doubled = $derived((count + 0) * 2);
      let summary = $derived.by(() => count + rawList.length);

      $effect(() => {
        const snap = $state.snapshot(user);
        console.log(snap, { count }, summary, doubled);
      });

      function inc(count) {
        return count + 1;
      }

      function mutate() {
        count++;
        count += 2;
        count = (count + 3);
        const prev = count++;
        user.name = 'Budi';
        return prev + inc(1);
      }
    `;

    const result = transformJs(source, { filename: 'Demo.grum', isComponent: true });
    assertValidEsm(result.code);
    assert.equal(result.usesRuntime, true);

    assert.match(result.code, /const count = \$\.state\(0\);/);
    assert.match(result.code, /const rawList = \$\.rawState\(\[1, 2\]\);/);
    assert.match(result.code, /const doubled = \$\.derived\(\(\) => \(\(count\.get\(\) \+ 0\) \* 2\)\);/);
    assert.match(result.code, /const summary = \$\.derived\(\(\) => count\.get\(\) \+ rawList\.get\(\)\.length\);/);
    assert.match(result.code, /\$\.effect\(\(\) => \{/);
    assert.match(result.code, /\$\.snapshot\(user\.get\(\)\)/);
    assert.match(result.code, /\{ count: count\.get\(\) \}/);
    assert.match(result.code, /function inc\(count\) \{\s*return count \+ 1;\s*\}/);
    assert.match(result.code, /count\.update\(\(__v\) => __v \+ 1\);/);
    assert.match(result.code, /count\.update\(\(__v\) => __v \+ \(2\)\);/);
    assert.match(result.code, /count\.set\(\(count\.get\(\) \+ 3\)\);/);
    assert.match(result.code, /const prev = \(\(\) => \{ const __p = \$\.untrack\(\(\) => count\.get\(\)\); count\.set\(__p \+ 1\); return __p; \}\)\(\);/);
    assert.match(result.code, /user\.get\(\)\.name = 'Budi';/);
  });

  it('mentransformasi $props dan $bindable serta menolak mutasi ke $derived/$props', () => {
    const source = `
      let { title = 'Halo', value = $bindable(0), alias: local = $bindable(), ...rest } = $props();
      function bump() {
        value += 1;
        local = title.length;
      }
    `;

    const result = transformJs(source, {
      filename: 'Input.grum',
      isComponent: true,
      emitRuntimeImport: false,
    });

    assert.equal(result.usesProps, true);
    assert.equal(result.bindings.get('title'), 'prop');
    assert.equal(result.bindings.get('value'), 'bindable');
    assert.equal(result.bindings.get('local'), 'bindable');
    assert.equal(result.bindings.get('rest'), 'plain');
    assert.match(result.body, /const __bind_value_local = \$\.state\(0\);/);
    assert.match(result.body, /const __bind_local_local = \$\.state\(undefined\);/);
    assert.match(result.body, /value\.update\(\(__v\) => __v \+ \(1\)\);/);
    assert.match(result.body, /local\.set\(title\.get\(\)\.length\);/);

    assert.throws(
      () => transformJs('let d = $derived(1); d = 2;', { isComponent: true }),
      /\$derived/,
    );
    assert.throws(
      () => transformJs('let { a } = $props(); a = 2;', { isComponent: true }),
      /\$props/,
    );
    assert.throws(
      () => transformJs('let { a } = $props();', { isComponent: false }),
      /hanya dapat digunakan di dalam komponen/,
    );
  });

  it('mendukung Universal Reactivity pada file .grum.ts dan menghindari bentrok alias $', () => {
    const tsSource = `
      export interface CounterStore {
        total: number;
      }
      export let count: number = $state<number>(0);
      export const doubled: number = $derived(count * 2);
      export function increment(): void {
        count += 1;
      }
    `;

    const result = transformJs(tsSource, {
      filename: 'store.grum.ts',
      isTs: true,
      isComponent: false,
    });
    assertValidEsm(result.code);
    assert.match(result.code, /^import \* as \$ from "grumpilan\/runtime";/m);
    assert.match(result.code, /const count = \$\.state\(0\);/);
    assert.match(result.code, /const doubled = \$\.derived\(\(\) => \(count\.get\(\) \* 2\)\);/);
    assert.match(result.code, /export \{\s*count,\s*doubled,\s*increment\s*\};/);
    assert.match(result.code, /count\.update\(\(__v\) => __v \+ \(1\)\);/);
    assert.doesNotMatch(result.code, /interface CounterStore/);

    const clashResult = transformJs('const $ = "jquery"; let x = $state(1);', {
      filename: 'clash.grum.js',
    });
    assertValidEsm(clashResult.code);
    assert.equal(clashResult.runtimeAlias, '__grum');
    assert.match(clashResult.code, /import \* as __grum from "grumpilan\/runtime";/);
    assert.match(clashResult.code, /const x = __grum\.state\(1\);/);
  });
});

describe('compiler transformTemplate & compileGrum', () => {
  it('mengompilasi elemen, interpolasi, atribut dinamis/shorthand, event, dan binding', () => {
    const bindings = new Map([
      ['count', 'state' as const],
      ['name', 'state' as const],
      ['user', 'state' as const],
      ['done', 'state' as const],
      ['id', 'prop' as const],
      ['isActive', 'derived' as const],
    ]);

    const tpl = `
      <div {id} class="card {isActive ? 'on' : ''}" disabled={!isActive}>
        <span>{count}</span>
        <input bind:value={name} />
        <input bind:value={user.name} />
        <input type="checkbox" bind:checked={done} />
        <button onclick={() => count += 1}>Tambah</button>
      </div>
    `;

    const result = transformTemplate(tpl, {
      scopeClass: 'grum-abc123',
      bindings,
      filename: 'Form.grum',
    });

    assert.equal(result.usesRuntime, true);
    assert.match(result.code, /\$\.el\("div", "grum-abc123"\)/);
    assert.match(result.code, /\$\.attr\(__el1, "id", \(\) => \(id\.get\(\)\)\);/);
    assert.match(result.code, /\$\.attr\(__el1, "class", \(\) => `card \$\{isActive\.get\(\) \? 'on' : ''\}`\);/);
    assert.match(result.code, /\$\.attr\(__el1, "disabled", \(\) => \(!isActive\.get\(\)\)\);/);
    assert.match(result.code, /\$\.bindValue\(__el\d+, name\);/);
    assert.match(result.code, /\$\.bindValue\(__el\d+, \{ get\(\) \{ return user\.get\(\)\.name; \}, set\(__v\) \{ user\.get\(\)\.name = __v; \} \}\);/);
    assert.match(result.code, /\$\.bindChecked\(__el\d+, done\);/);
    assert.match(result.code, /\$\.listen\(__el\d+, "click", \(\) => count\.update\(\(__v\) => __v \+ \(1\)\)\);/);
  });

  it('mengompilasi control flow {#if}, {#each}, {#snippet}, {@render}, komponen anak, dan <grum:boundary>', () => {
    const bindings = new Map([
      ['items', 'state' as const],
      ['score', 'state' as const],
      ['selected', 'state' as const],
    ]);

    const tpl = `
      {#snippet badge(label)}
        <span class="badge">{label}</span>
      {/snippet}

      <grum:boundary>
        <Card title="Daftar" bind:value={selected}>
          {#snippet header(text)}
            <h2>{text}</h2>
          {/snippet}
          {#if score > 80}
            {@render badge('A')}
          {:else if score > 50}
            {@render badge('B')}
          {:else}
            <p>Ulang</p>
          {/if}
          {#each items as item, i (item.id)}
            <li>{i}: {item.name}</li>
          {:else}
            <li>Kosong</li>
          {/each}
        </Card>
        {#snippet failed(error, reset)}
          <button onclick={reset}>{error.message}</button>
        {/snippet}
      </grum:boundary>
    `;

    const result = transformTemplate(tpl, {
      scopeClass: 'grum-fedcba',
      bindings,
      filename: 'Complex.grum',
    });

    assertValidEsm(`import * as $ from "grumpilan/runtime"; export default function() { ${result.code} }`);
    assert.match(result.code, /const badge = \(label\) => \{/);
    assert.match(result.code, /\$\.boundary\(/);
    assert.match(result.code, /Card\(\{/);
    assert.match(result.code, /get value\(\) \{ return selected\.get\(\); \}, set value\(__v\) \{ selected\.set\(__v\); \}/);
    assert.match(result.code, /header: \(text\) => \{/);
    assert.match(result.code, /children: \(\) => \{/);
    assert.match(result.code, /\$\.ifBlock\(/);
    assert.match(result.code, /\$\.renderSnippet\(/);
    assert.match(result.code, /\$\.eachBlock\(/);
    assert.match(result.code, /\(item, i\) => \(item\.id\)/);
    assert.match(result.code, /i\.get\(\)/);
    assert.match(result.code, /item\.get\(\)\.name/);
    assert.match(result.code, /Kosong/);
  });

  it('compileGrum mengorkestrasi script TS, hoisted imports, scoped CSS, dan grum-css import', () => {
    const source = `
      <script lang="ts">
        import type { CounterStore } from './types';
        import Card from './Card.grum';
        let count: number = $state(0);
        const doubled = $derived(count * 2);
        function inc() { count += 1; }
      </script>

      <Card title="Counter">
        <button onclick={inc}>{count} / {doubled}</button>
      </Card>

      <style>
        button { padding: 8px; }
        :global(body) { margin: 0; }
      </style>
    `;

    const compiled = compileGrum(source, { filename: 'src\\components\\Counter.grum' });
    assertValidEsm(compiled.js);
    assert.equal(compiled.scopeClass, createScopeHash('src/components/Counter.grum'));
    assert.match(compiled.js, /^import \* as \$ from "grumpilan\/runtime";/m);
    assert.match(compiled.js, /import "grum-css:src\/components\/Counter\.grum";/);
    assert.match(compiled.js, /import Card from ["']\.\/Card\.grum["'];/);
    assert.doesNotMatch(compiled.js, /CounterStore/);
    assert.match(compiled.js, /export default function \(__props = \{\}\) \{/);
    assert.match(compiled.js, new RegExp(`"button", "${compiled.scopeClass}"`));
    assert.match(compiled.css, new RegExp(`button\\.${compiled.scopeClass}`));
    assert.doesNotMatch(compiled.css, new RegExp(`body\\.${compiled.scopeClass}`));
  });
});
