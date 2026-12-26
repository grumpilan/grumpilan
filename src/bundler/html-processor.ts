import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type {
  GrumpilanConfig,
  HtmlIsland,
  IslandPropValue,
  ProcessedHtmlResult,
} from '../types.js';

/**
 * Opsi pemrosesan dokumen HTML untuk Dual-Mounting (Pola A dan Pola B).
 */
export interface ProcessHtmlOptions {
  /** Direktori root proyek pengguna. */
  cwd: string;
  /** Konfigurasi aktif Grumpilan. */
  config: GrumpilanConfig;
}

/**
 * Opsi injeksi tag aset (`<link>` dan `<script>`) serta minifikasi HTML.
 */
export interface InjectAssetsOptions {
  /** Menandai apakah output CSS benar-benar dihasilkan. */
  hasCss: boolean;
  /** Menandai apakah output JavaScript benar-benar dihasilkan. */
  hasJs: boolean;
  /** URL relatif stylesheet produksi (default: `./style.min.css`). */
  cssHref?: string;
  /** URL relatif bundle JS produksi (default: `./script.min.js`). */
  jsSrc?: string;
  /** Snippet HTML `<script>` tambahan untuk live-reload saat mode `dev`. */
  devReloadScript?: string;
  /** Mengaktifkan minifikasi HTML ringan saat `build.minify` bernilai `true`. */
  minify?: boolean;
}

/**
 * Memeriksa apakah isi HTML (di luar komentar) memiliki elemen yang cocok dengan `mountTarget`.
 * Mendukung selector sederhana `#id`, `.class`, `[attr]`, `[attr="val"]`, dan nama tag HTML.
 *
 * @param html - Isi dokumen HTML sumber.
 * @param mountTarget - Selector CSS target mount Pola A (default: `#app`).
 * @returns `true` jika elemen target ditemukan di HTML.
 */
export function hasMountTargetInHtml(html: string, mountTarget: string): boolean {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const selector = mountTarget.trim();
  if (selector.length === 0) {
    return false;
  }

  if (selector.startsWith('#')) {
    const id = selector.slice(1).trim();
    if (id.length === 0) {
      return false;
    }
    const escaped = escapeRegExp(id);
    const idPattern = new RegExp(`\\bid\\s*=\\s*(?:"${escaped}"|'${escaped}'|${escaped}(?=[\\s/>]))`, 'i');
    return idPattern.test(withoutComments);
  }

  if (selector.startsWith('.')) {
    const className = selector.slice(1).trim();
    if (className.length === 0) {
      return false;
    }
    const escaped = escapeRegExp(className);
    const classPattern = new RegExp(
      `\\bclass\\s*=\\s*(?:"[^"]*(?:^|\\s)${escaped}(?:\\s|$)[^"]*"|'[^']*(?:^|\\s)${escaped}(?:\\s|$)[^']*')`,
      'i',
    );
    return classPattern.test(withoutComments);
  }

  const attrMatch = /^\[([A-Za-z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\]$/.exec(
    selector,
  );
  if (attrMatch !== null) {
    const attrName = escapeRegExp(attrMatch[1] ?? '');
    const attrValue = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4]?.trim();
    if (attrValue === undefined) {
      return new RegExp(`\\b${attrName}(?=[\\s=/>])`, 'i').test(withoutComments);
    }
    const escapedVal = escapeRegExp(attrValue);
    return new RegExp(
      `\\b${attrName}\\s*=\\s*(?:"${escapedVal}"|'${escapedVal}'|${escapedVal}(?=[\\s/>]))`,
      'i',
    ).test(withoutComments);
  }

  if (/^[A-Za-z][A-Za-z0-9-]*$/.test(selector)) {
    return new RegExp(`<${escapeRegExp(selector)}(?=[\\s/>])`, 'i').test(withoutComments);
  }

  return false;
}

/**
 * Meng-escape karakter khusus regular expression.
 *
 * @param value - String mentah.
 * @returns String yang aman dimasukkan ke `new RegExp(...)`.
 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Mencari path absolut file komponen `.grum` untuk tag island PascalCase di `index.html`.
 *
 * @param cwd - Direktori root proyek.
 * @param tagName - Nama tag PascalCase (contoh: `Navbar`).
 * @param componentEntryPath - Path absolut komponen root Pola A dari config.
 * @returns Path absolut file `.grum` yang ditemukan, atau `null` jika tidak ada yang cocok.
 */
function resolveIslandComponentPath(
  cwd: string,
  tagName: string,
  componentEntryPath: string,
): string | null {
  const searchDirs = Array.from(
    new Set([dirname(componentEntryPath), resolve(cwd, 'src', 'components')]),
  );

  for (const dir of searchDirs) {
    const directFile = resolve(dir, `${tagName}.grum`);
    if (existsSync(directFile)) {
      return directFile;
    }
    const nestedFile = resolve(dir, tagName, `${tagName}.grum`);
    if (existsSync(nestedFile)) {
      return nestedFile;
    }
  }

  return null;
}

/**
 * Mengonversi nilai ekspresi kurung kurawal `{...}` pada atribut HTML Island menjadi prop statis.
 *
 * @param rawExpr - String mentah di dalam `{...}`.
 * @returns Nilai primitif `string`, `number`, atau `boolean`.
 */
function parseIslandExprValue(rawExpr: string): IslandPropValue {
  const trimmed = rawExpr.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Mengekstrak props statis (string, number, boolean) dari string atribut tag HTML Island.
 *
 * @param rawAttrs - String atribut mentah di dalam tag pembuka `<Navbar ... />`.
 * @returns Peta prop statis yang siap diteruskan ke `mount()`.
 */
function parseIslandProps(rawAttrs: string): Record<string, IslandPropValue> {
  const props: Record<string, IslandPropValue> = {};
  let cursor = 0;

  while (cursor < rawAttrs.length) {
    while (cursor < rawAttrs.length && /\s/.test(rawAttrs[cursor] ?? '')) {
      cursor += 1;
    }
    if (cursor >= rawAttrs.length) {
      break;
    }

    const nameMatch = /^([A-Za-z_][A-Za-z0-9_:-]*)/.exec(rawAttrs.slice(cursor));
    if (nameMatch === null) {
      cursor += 1;
      continue;
    }

    const name = nameMatch[1] ?? '';
    cursor += name.length;

    while (cursor < rawAttrs.length && /\s/.test(rawAttrs[cursor] ?? '')) {
      cursor += 1;
    }

    if (rawAttrs[cursor] !== '=') {
      props[name] = true;
      continue;
    }

    cursor += 1;
    while (cursor < rawAttrs.length && /\s/.test(rawAttrs[cursor] ?? '')) {
      cursor += 1;
    }

    const ch = rawAttrs[cursor];
    if (ch === '"' || ch === "'") {
      const close = rawAttrs.indexOf(ch, cursor + 1);
      if (close === -1) {
        props[name] = rawAttrs.slice(cursor + 1);
        break;
      }
      props[name] = rawAttrs.slice(cursor + 1, close);
      cursor = close + 1;
      continue;
    }

    if (ch === '{') {
      let depth = 0;
      let end = cursor;
      for (let i = cursor; i < rawAttrs.length; i += 1) {
        if (rawAttrs[i] === '{') depth += 1;
        else if (rawAttrs[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      props[name] = parseIslandExprValue(rawAttrs.slice(cursor + 1, end));
      cursor = end + 1;
      continue;
    }

    const unquotedMatch = /^([^\s/>]+)/.exec(rawAttrs.slice(cursor));
    const rawValue = unquotedMatch?.[1] ?? '';
    props[name] = rawValue;
    cursor += rawValue.length;
  }

  return props;
}

/**
 * Mencari indeks akhir tag pembuka (`>` atau `/>`) sambil menghormati nilai atribut berkutip dan `{...}`.
 *
 * @param html - Dokumen HTML lengkap.
 * @param startIndex - Indeks karakter tepat setelah nama tag.
 * @returns Info apakah tag self-closing dan indeks akhir setelah `>` / `/>`, atau `null` jika tak tertutup.
 */
function findHtmlOpenTagEnd(
  html: string,
  startIndex: number,
): { selfClosing: boolean; attrsEnd: number; end: number } | null {
  let quote: string | null = null;
  let braceDepth = 0;

  for (let i = startIndex; i < html.length; i += 1) {
    const ch = html[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (braceDepth === 0 && ch === '/' && html[i + 1] === '>') {
      return { selfClosing: true, attrsEnd: i, end: i + 2 };
    } else if (braceDepth === 0 && ch === '>') {
      return { selfClosing: false, attrsEnd: i, end: i + 1 };
    }
  }

  return null;
}

/**
 * Memproses `index.html` untuk mendeteksi mount Pola A dan mengganti tag island Pola B
 * menjadi placeholder `<div data-grum-island="n"></div>`.
 *
 * @param html - Isi mentah `index.html`.
 * @param options - Konteks proyek dan konfigurasi Grumpilan.
 * @returns Hasil pemrosesan berisi HTML yang telah ditransformasi, status Pola A, dan daftar island Pola B.
 */
export function processHtml(html: string, options: ProcessHtmlOptions): ProcessedHtmlResult {
  const { cwd, config } = options;
  const componentEntryPath = resolve(cwd, config.entry.component);
  const hasRootMount =
    existsSync(componentEntryPath) && hasMountTargetInHtml(html, config.mountTarget);

  const islands: HtmlIsland[] = [];
  let output = '';
  let cursor = 0;

  while (cursor < html.length) {
    const ltIndex = html.indexOf('<', cursor);
    if (ltIndex === -1) {
      output += html.slice(cursor);
      break;
    }

    output += html.slice(cursor, ltIndex);

    if (html.startsWith('<!--', ltIndex)) {
      const commentEnd = html.indexOf('-->', ltIndex + 4);
      if (commentEnd === -1) {
        output += html.slice(ltIndex);
        break;
      }
      output += html.slice(ltIndex, commentEnd + 3);
      cursor = commentEnd + 3;
      continue;
    }

    const rawBlockMatch = /^<(script|style)(?=[\s/>])/i.exec(html.slice(ltIndex));
    if (rawBlockMatch !== null) {
      const tag = (rawBlockMatch[1] ?? '').toLowerCase();
      const openEndInfo = findHtmlOpenTagEnd(html, ltIndex + 1 + tag.length);
      if (openEndInfo === null) {
        output += html.slice(ltIndex);
        break;
      }
      if (openEndInfo.selfClosing) {
        output += html.slice(ltIndex, openEndInfo.end);
        cursor = openEndInfo.end;
        continue;
      }
      const closeRegex = new RegExp(`</${tag}\\s*>`, 'ig');
      closeRegex.lastIndex = openEndInfo.end;
      const closeMatch = closeRegex.exec(html);
      const endPos = closeMatch ? closeMatch.index + closeMatch[0].length : html.length;
      output += html.slice(ltIndex, endPos);
      cursor = endPos;
      continue;
    }

    const pascalMatch = /^<([A-Z][A-Za-z0-9]*)(?=[\s/>])/.exec(html.slice(ltIndex));
    if (pascalMatch === null) {
      output += '<';
      cursor = ltIndex + 1;
      continue;
    }

    const tagName = pascalMatch[1] ?? '';
    const componentPath = resolveIslandComponentPath(cwd, tagName, componentEntryPath);
    if (componentPath === null) {
      output += '<';
      cursor = ltIndex + 1;
      continue;
    }

    const openInfo = findHtmlOpenTagEnd(html, ltIndex + 1 + tagName.length);
    if (openInfo === null) {
      throw new Error(`Tag komponen <${tagName}> di ${config.entry.html} tidak tertutup.`);
    }

    const rawAttrs = html.slice(ltIndex + 1 + tagName.length, openInfo.attrsEnd);
    let replaceEnd = openInfo.end;

    if (!openInfo.selfClosing) {
      const closeRegex = new RegExp(`</${escapeRegExp(tagName)}\\s*>`, 'g');
      closeRegex.lastIndex = openInfo.end;
      const closeMatch = closeRegex.exec(html);
      if (closeMatch === null) {
        throw new Error(`Tag penutup </${tagName}> tidak ditemukan di ${config.entry.html}.`);
      }
      replaceEnd = closeMatch.index + closeMatch[0].length;
    }

    const index = islands.length;
    islands.push({
      index,
      tagName,
      componentPath,
      props: parseIslandProps(rawAttrs),
    });

    output += `<div data-grum-island="${index}"></div>`;
    cursor = replaceEnd;
  }

  return {
    html: output,
    hasRootMount,
    islands,
  };
}

/**
 * Melakukan minifikasi HTML ringan dengan melindungi isi `<pre>`, `<code>`, `<script>`, `<style>`, dan `<textarea>`.
 *
 * @param html - Dokumen HTML yang akan diminify.
 * @returns Dokumen HTML yang lebih ringkas.
 */
export function minifyHtml(html: string): string {
  const preserved: string[] = [];
  const placeholderPrefix = '__GRUM_HTML_KEEP_';

  let masked = html.replace(
    /<(pre|code|script|style|textarea)\b[\s\S]*?<\/\1\s*>/gi,
    (match) => {
      const index = preserved.length;
      preserved.push(match);
      return `${placeholderPrefix}${index}__`;
    },
  );

  masked = masked
    .replace(/<!--(?!\[if)[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return masked.replace(
    new RegExp(`${placeholderPrefix}(\\d+)__`, 'g'),
    (_, idx: string) => preserved[Number(idx)] ?? '',
  );
}

/**
 * Menyuntikkan tag `<link>` CSS dan `<script type="module">` JS secara kondisional ke dalam HTML.
 * Tag hanya disuntikkan apabila aset terkait benar-benar terbentuk.
 *
 * @param html - Dokumen HTML hasil `processHtml`.
 * @param options - Status keberadaan CSS/JS, script live-reload opsional, dan opsi minifikasi.
 * @returns Dokumen HTML final siap ditulis ke `dist/index.html` atau dilayani dev server.
 */
export function injectAssets(html: string, options: InjectAssetsOptions): string {
  const cssHref = options.cssHref ?? './style.min.css';
  const jsSrc = options.jsSrc ?? './script.min.js';
  let result = html;

  if (options.hasCss) {
    const linkTag = `<link rel="stylesheet" href="${cssHref}" />`;
    if (/<\/head>/i.test(result)) {
      result = result.replace(/<\/head>/i, `  ${linkTag}\n  </head>`);
    } else {
      result = `${linkTag}\n${result}`;
    }
  }

  const bodyAdditions: string[] = [];
  if (options.hasJs) {
    bodyAdditions.push(`<script type="module" src="${jsSrc}"></script>`);
  }
  if (options.devReloadScript !== undefined && options.devReloadScript.length > 0) {
    bodyAdditions.push(options.devReloadScript);
  }

  if (bodyAdditions.length > 0) {
    const block = bodyAdditions.map((tag) => `  ${tag}`).join('\n');
    if (/<\/body>/i.test(result)) {
      result = result.replace(/<\/body>/i, `${block}\n  </body>`);
    } else {
      result = `${result}\n${block}`;
    }
  }

  return options.minify ? minifyHtml(result) : result;
}
