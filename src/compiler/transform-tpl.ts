import { transformExpression, type BindingKind } from './transform-js.js';

/**
 * Daftar tag HTML void yang otomatis menutup sendiri tanpa tag penutup.
 */
const VOID_TAGS = new Set<string>([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/**
 * Atribut pada elemen HTML, komponen anak, atau `<grum:boundary>`.
 */
interface TemplateAttr {
  /** Nama atribut asli (contoh: `class`, `onclick`, `bind:value`). */
  name: string;
  /** Jenis atribut template. */
  kind: 'static' | 'boolean' | 'expr' | 'mixed' | 'bind';
  /** Nilai string statis, ekspresi JS, atau potongan nilai campuran. */
  value: string;
  /** Potongan bagian atribut bertipe campuran (contoh: `class="btn {cls}"`). */
  parts?: Array<{ isExpr: boolean; content: string }>;
}

/**
 * Node teks statis pada AST template.
 */
interface TplTextNode {
  /** Penanda jenis node teks. */
  type: 'text';
  /** Isi teks mentah. */
  value: string;
}

/**
 * Node interpolasi ekspresi `{expr}` pada AST template.
 */
interface TplMustacheNode {
  /** Penanda jenis node interpolasi. */
  type: 'mustache';
  /** Teks ekspresi JS di dalam `{...}`. */
  expr: string;
}

/**
 * Node elemen HTML, komponen PascalCase, atau `<grum:boundary>`.
 */
interface TplElementNode {
  /** Penanda jenis node elemen. */
  type: 'element';
  /** Nama tag elemen atau komponen. */
  tag: string;
  /** Daftar atribut pada tag pembuka. */
  attrs: TemplateAttr[];
  /** Daftar node anak di dalam elemen. */
  children: TplNode[];
}

/**
 * Satu cabang `{#if}` atau `{:else if}` beserta daftar node anaknya.
 */
interface IfBranch {
  /** Teks kondisi JS cabang. */
  test: string;
  /** Isi cabang jika kondisi bernilai truthy. */
  children: TplNode[];
}

/**
 * Node blok kondisional `{#if} / {:else if} / {:else} / {/if}`.
 */
interface TplIfNode {
  /** Penanda jenis node kondisional. */
  type: 'if';
  /** Daftar cabang kondisi berurutan. */
  branches: IfBranch[];
  /** Isi cabang `{:else}` opsional. */
  alternate: TplNode[];
}

/**
 * Node blok iterasi `{#each list as item, i (key)} ... {:else} ... {/each}`.
 */
interface TplEachNode {
  /** Penanda jenis node iterasi. */
  type: 'each';
  /** Ekspresi daftar yang diiterasi. */
  listExpr: string;
  /** Nama variabel item. */
  itemName: string;
  /** Nama variabel indeks opsional. */
  indexName: string | null;
  /** Ekspresi kunci unik opsional di dalam `(...)`. */
  keyExpr: string | null;
  /** Isi template untuk setiap item. */
  children: TplNode[];
  /** Isi cabang `{:else}` opsional saat daftar kosong. */
  empty: TplNode[];
}

/**
 * Node definisi snippet `{#snippet nama(param1, param2)} ... {/snippet}`.
 */
interface TplSnippetNode {
  /** Penanda jenis node snippet. */
  type: 'snippet';
  /** Nama fungsi snippet. */
  name: string;
  /** Daftar parameter snippet mentah (contoh: `['title', 'count = 0']`). */
  params: string[];
  /** Isi template di dalam snippet. */
  children: TplNode[];
}

/**
 * Node pemanggilan snippet `{@render nama(arg)}`.
 */
interface TplRenderNode {
  /** Penanda jenis node render tag. */
  type: 'render';
  /** Ekspresi pemanggilan snippet. */
  expr: string;
}

/**
 * Gabungan seluruh jenis node AST template `.grum`.
 */
type TplNode =
  | TplTextNode
  | TplMustacheNode
  | TplElementNode
  | TplIfNode
  | TplEachNode
  | TplSnippetNode
  | TplRenderNode;

/**
 * Opsi kompilasi markup template `.grum`.
 */
export interface CompileTemplateOptions {
  /** Class hash Scoped CSS yang ditambahkan ke elemen HTML komponen. */
  scopeClass: string;
  /** Peta binding variabel reaktif top-level dari blok `<script>`. */
  bindings: ReadonlyMap<string, BindingKind>;
  /** Alias namespace runtime Grumpilan (default: `$`). */
  runtimeAlias?: string;
  /** Nama atau path file untuk konteks pesan error. */
  filename?: string;
}

/**
 * Hasil kompilasi markup template menjadi blok kode pembuat DOM.
 */
export interface CompileTemplateResult {
  /** Pernyataan JS yang membangun dan mengembalikan node akar template. */
  code: string;
  /** Menandai apakah kode template memerlukan impor runtime Grumpilan. */
  usesRuntime: boolean;
}

/**
 * Menghitung nomor baris 1-based untuk posisi karakter pada template.
 *
 * @param source - String template mentah.
 * @param index - Indeks karakter target.
 * @returns Nomor baris 1-based.
 */
function getLine(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

/**
 * Membaca ekspresi `{...}` seimbang mulai dari karakter `{` pada `openIndex`.
 * Menghormati string literal, template literal bersarang, dan komentar JS.
 *
 * @param source - String template mentah.
 * @param openIndex - Indeks karakter `{`.
 * @param filename - Nama file untuk konteks error.
 * @returns Objek berisi teks ekspresi di dalam `{...}` dan indeks tepat setelah `}`.
 */
function readBalancedBrace(
  source: string,
  openIndex: number,
  filename: string,
): { expr: string; end: number } {
  let depth = 0;
  let quote: string | null = null;
  let inTemplate = false;
  const templateBraceStack: number[] = [];

  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];

    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (inTemplate) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === '`') {
        inTemplate = false;
        continue;
      }
      if (ch === '$' && next === '{') {
        templateBraceStack.push(depth);
        depth += 1;
        inTemplate = false;
        i += 1;
        continue;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      const nl = source.indexOf('\n', i + 2);
      if (nl === -1) {
        break;
      }
      i = nl;
      continue;
    }

    if (ch === '/' && next === '*') {
      const endComment = source.indexOf('*/', i + 2);
      if (endComment === -1) {
        break;
      }
      i = endComment + 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '`') {
      inTemplate = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          expr: source.slice(openIndex + 1, i).trim(),
          end: i + 1,
        };
      }
      if (
        templateBraceStack.length > 0 &&
        templateBraceStack[templateBraceStack.length - 1] === depth
      ) {
        templateBraceStack.pop();
        inTemplate = true;
      }
    }
  }

  throw new Error(
    `Kurung kurawal "{" tidak tertutup di ${filename}:${getLine(source, openIndex)}.`,
  );
}

/**
 * Memecah daftar parameter snippet dengan koma level atas.
 *
 * @param rawParams - String parameter di dalam tanda kurung `{#snippet name(...)}`.
 * @returns Array teks parameter yang sudah dirapikan.
 */
function splitTopLevelParams(rawParams: string): string[] {
  const trimmed = rawParams.trim();
  if (trimmed.length === 0) {
    return [];
  }

  const params: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth -= 1;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      braceDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth -= 1;
    } else if (ch === ',' && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
      params.push(trimmed.slice(start, i).trim());
      start = i + 1;
    }
  }

  params.push(trimmed.slice(start).trim());
  return params.filter((p) => p.length > 0);
}

/**
 * Mengekstrak nama parameter identifier sederhana dari deklarasi parameter snippet.
 *
 * @param paramDecl - String deklarasi satu parameter (contoh: `title = 'Default'`).
 * @returns Nama identifier parameter jika ditemukan, atau `null`.
 */
function extractParamIdentifier(paramDecl: string): string | null {
  const match = /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(paramDecl.trim());
  return match?.[1] ?? null;
}

/**
 * Mem-parse header blok `{#each list as item, i (key)}`.
 *
 * @param header - Isi header setelah `#each `.
 * @param filename - Nama file untuk konteks pesan error.
 * @returns Detail ekspresi list, nama item, nama indeks opsional, dan ekspresi kunci opsional.
 */
function parseEachHeader(
  header: string,
  filename: string,
): { listExpr: string; itemName: string; indexName: string | null; keyExpr: string | null } {
  const asIndex = findTopLevelAsKeyword(header);
  if (asIndex === -1) {
    throw new Error(`Sintaks {#each} tidak valid (kata kunci "as" hilang) di ${filename}: "${header}".`);
  }

  const listExpr = header.slice(0, asIndex).trim();
  const rest = header.slice(asIndex + 4).trim();
  if (listExpr.length === 0 || rest.length === 0) {
    throw new Error(`Sintaks {#each} tidak lengkap di ${filename}: "${header}".`);
  }

  let keyExpr: string | null = null;
  let bindingsPart = rest;

  if (rest.endsWith(')')) {
    let depth = 0;
    let keyOpen = -1;
    for (let i = rest.length - 1; i >= 0; i -= 1) {
      const ch = rest[i];
      if (ch === ')') depth += 1;
      else if (ch === '(') {
        depth -= 1;
        if (depth === 0) {
          keyOpen = i;
          break;
        }
      }
    }
    if (keyOpen !== -1) {
      keyExpr = rest.slice(keyOpen + 1, -1).trim();
      bindingsPart = rest.slice(0, keyOpen).trim();
    }
  }

  const commaIndex = bindingsPart.indexOf(',');
  const itemName = (commaIndex === -1 ? bindingsPart : bindingsPart.slice(0, commaIndex)).trim();
  const indexName = commaIndex === -1 ? null : bindingsPart.slice(commaIndex + 1).trim();

  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(itemName)) {
    throw new Error(`Nama variabel item {#each} tidak valid di ${filename}: "${itemName}".`);
  }
  if (indexName !== null && indexName.length > 0 && !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(indexName)) {
    throw new Error(`Nama variabel indeks {#each} tidak valid di ${filename}: "${indexName}".`);
  }

  return {
    listExpr,
    itemName,
    indexName: indexName && indexName.length > 0 ? indexName : null,
    keyExpr: keyExpr && keyExpr.length > 0 ? keyExpr : null,
  };
}

/**
 * Mencari posisi kata kunci ` as ` pada level teratas header `{#each}`.
 *
 * @param header - Isi header setelah `#each `.
 * @returns Indeks awal ` as `, atau `-1` jika tidak ditemukan.
 */
function findTopLevelAsKeyword(header: string): number {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let quote: string | null = null;

  for (let i = 0; i < header.length; i += 1) {
    const ch = header[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth -= 1;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      braceDepth -= 1;
    } else if (
      parenDepth === 0 &&
      bracketDepth === 0 &&
      braceDepth === 0 &&
      /\s/.test(ch ?? '') &&
      header.startsWith('as', i + 1) &&
      /\s/.test(header[i + 3] ?? '')
    ) {
      return i;
    }
  }

  return -1;
}

/**
 * Memecah nilai atribut berkutip yang mungkin mengandung interpolasi `{expr}` menjadi bagian-bagian.
 *
 * @param rawValue - Isi string di dalam tanda kutip atribut.
 * @param filename - Nama file untuk konteks pesan error.
 * @returns Array potongan statis/ekspresi beserta flag apakah mengandung ekspresi.
 */
function parseMixedAttributeValue(
  rawValue: string,
  filename: string,
): { hasExpr: boolean; parts: Array<{ isExpr: boolean; content: string }> } {
  const parts: Array<{ isExpr: boolean; content: string }> = [];
  let cursor = 0;
  let hasExpr = false;

  while (cursor < rawValue.length) {
    const open = rawValue.indexOf('{', cursor);
    if (open === -1) {
      parts.push({ isExpr: false, content: rawValue.slice(cursor) });
      break;
    }
    if (open > cursor) {
      parts.push({ isExpr: false, content: rawValue.slice(cursor, open) });
    }
    const braced = readBalancedBrace(rawValue, open, filename);
    parts.push({ isExpr: true, content: braced.expr });
    hasExpr = true;
    cursor = braced.end;
  }

  return { hasExpr, parts };
}

/**
 * Mem-parse daftar atribut di dalam tag HTML/komponen pembuka.
 *
 * @param source - String template mentah.
 * @param startIndex - Indeks tepat setelah nama tag.
 * @param filename - Nama file untuk konteks pesan error.
 * @returns Daftar atribut, status self-closing (`/>`), dan indeks tepat setelah `>`.
 */
function parseAttributes(
  source: string,
  startIndex: number,
  filename: string,
): { attrs: TemplateAttr[]; selfClosing: boolean; end: number } {
  const attrs: TemplateAttr[] = [];
  let cursor = startIndex;

  while (cursor < source.length) {
    while (cursor < source.length && /\s/.test(source[cursor] ?? '')) {
      cursor += 1;
    }

    if (source.startsWith('/>', cursor)) {
      return { attrs, selfClosing: true, end: cursor + 2 };
    }
    if (source[cursor] === '>') {
      return { attrs, selfClosing: false, end: cursor + 1 };
    }

    if (source[cursor] === '{') {
      const braced = readBalancedBrace(source, cursor, filename);
      if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(braced.expr)) {
        throw new Error(
          `Atribut shorthand tidak valid di ${filename}:${getLine(source, cursor)}: "{${braced.expr}}".`,
        );
      }
      attrs.push({
        name: braced.expr,
        kind: 'expr',
        value: braced.expr,
      });
      cursor = braced.end;
      continue;
    }

    const nameMatch = /^([^\s=/>]+)/.exec(source.slice(cursor));
    if (nameMatch === null) {
      throw new Error(
        `Atribut tag tidak valid di ${filename}:${getLine(source, cursor)}.`,
      );
    }

    const attrName = nameMatch[1] ?? '';
    cursor += attrName.length;

    while (cursor < source.length && /\s/.test(source[cursor] ?? '')) {
      cursor += 1;
    }

    if (source[cursor] !== '=') {
      if (attrName.startsWith('bind:')) {
        const propName = attrName.slice('bind:'.length);
        attrs.push({
          name: attrName,
          kind: 'bind',
          value: propName,
        });
      } else {
        attrs.push({
          name: attrName,
          kind: 'boolean',
          value: 'true',
        });
      }
      continue;
    }

    cursor += 1;
    while (cursor < source.length && /\s/.test(source[cursor] ?? '')) {
      cursor += 1;
    }

    const ch = source[cursor];
    if (ch === '{') {
      const braced = readBalancedBrace(source, cursor, filename);
      attrs.push({
        name: attrName,
        kind: attrName.startsWith('bind:') ? 'bind' : 'expr',
        value: braced.expr,
      });
      cursor = braced.end;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const closeQuote = source.indexOf(ch, cursor + 1);
      if (closeQuote === -1) {
        throw new Error(
          `Kutipan atribut "${attrName}" tidak tertutup di ${filename}:${getLine(source, cursor)}.`,
        );
      }
      const rawVal = source.slice(cursor + 1, closeQuote);
      if (attrName.startsWith('bind:')) {
        attrs.push({ name: attrName, kind: 'bind', value: rawVal.trim() });
      } else {
        const mixed = parseMixedAttributeValue(rawVal, filename);
        if (mixed.hasExpr) {
          attrs.push({
            name: attrName,
            kind: 'mixed',
            value: rawVal,
            parts: mixed.parts,
          });
        } else {
          attrs.push({ name: attrName, kind: 'static', value: rawVal });
        }
      }
      cursor = closeQuote + 1;
      continue;
    }

    const unquotedMatch = /^([^\s>]+)/.exec(source.slice(cursor));
    const rawUnquoted = unquotedMatch?.[1] ?? '';
    attrs.push({
      name: attrName,
      kind: attrName.startsWith('bind:') ? 'bind' : 'static',
      value: rawUnquoted,
    });
    cursor += rawUnquoted.length;
  }

  throw new Error(
    `Tag pembuka tidak tertutup di ${filename}:${getLine(source, startIndex)}.`,
  );
}

/**
 * Konteks parser rekursif untuk mem-parse template menjadi pohon AST.
 */
class TemplateParser {
  /** Teks template mentah. */
  private readonly source: string;
  /** Nama file untuk konteks pesan error. */
  private readonly filename: string;
  /** Posisi indeks pembacaan saat ini. */
  private cursor = 0;

  /**
   * Membuat instance `TemplateParser`.
   *
   * @param source - Teks template mentah.
   * @param filename - Nama atau path file komponen.
   */
  constructor(source: string, filename: string) {
    this.source = source;
    this.filename = filename;
  }

  /**
   * Mem-parse seluruh isi template menjadi daftar node akar.
   *
   * @returns Daftar node AST template level teratas.
   */
  parse(): TplNode[] {
    const result = this.parseChildren(() => false);
    return result.nodes;
  }

  /**
   * Mem-parse daftar node anak sampai fungsi penghenti mengembalikan `true` atau input habis.
   *
   * @param isStop - Predikat pengecek penanda akhir blok (`{:else}`, `{/if}`, `</tag>`, dll.).
   * @returns Daftar node anak beserta penanda blok penghenti yang ditemui.
   */
  private parseChildren(
    isStop: (preview: string) => boolean,
  ): { nodes: TplNode[]; stopToken: string | null } {
    const nodes: TplNode[] = [];

    while (this.cursor < this.source.length) {
      if (isStop(this.source.slice(this.cursor))) {
        return { nodes, stopToken: this.source.slice(this.cursor) };
      }

      if (this.source.startsWith('<!--', this.cursor)) {
        const endComment = this.source.indexOf('-->', this.cursor + 4);
        this.cursor = endComment === -1 ? this.source.length : endComment + 3;
        continue;
      }

      const ch = this.source[this.cursor];
      if (ch === '{') {
        const braced = readBalancedBrace(this.source, this.cursor, this.filename);
        const content = braced.expr;

        if (content.startsWith('#if ')) {
          this.cursor = braced.end;
          nodes.push(this.parseIfBlock(content.slice(4).trim()));
          continue;
        }
        if (content.startsWith('#each ')) {
          this.cursor = braced.end;
          nodes.push(this.parseEachBlock(content.slice(6).trim()));
          continue;
        }
        if (content.startsWith('#snippet ')) {
          this.cursor = braced.end;
          nodes.push(this.parseSnippetBlock(content.slice(9).trim()));
          continue;
        }
        if (content.startsWith('@render ')) {
          this.cursor = braced.end;
          nodes.push({ type: 'render', expr: content.slice(8).trim() });
          continue;
        }

        this.cursor = braced.end;
        nodes.push({ type: 'mustache', expr: content });
        continue;
      }

      if (ch === '<') {
        if (this.source.startsWith('</', this.cursor)) {
          throw new Error(
            `Tag penutup tak terduga di ${this.filename}:${getLine(this.source, this.cursor)}.`,
          );
        }
        nodes.push(this.parseElement());
        continue;
      }

      const nextSpecial = this.findNextSpecial(this.cursor);
      const textChunk = this.source.slice(this.cursor, nextSpecial);
      this.cursor = nextSpecial;
      if (textChunk.length > 0) {
        nodes.push({ type: 'text', value: textChunk });
      }
    }

    return { nodes, stopToken: null };
  }

  /**
   * Mencari indeks `<` atau `{` berikutnya mulai dari `start`.
   *
   * @param start - Indeks awal pencarian teks.
   * @returns Indeks karakter khusus berikutnya atau panjang string template.
   */
  private findNextSpecial(start: number): number {
    for (let i = start; i < this.source.length; i += 1) {
      const ch = this.source[i];
      if (ch === '<' || ch === '{') {
        return i;
      }
    }
    return this.source.length;
  }

  /**
   * Mem-parse satu elemen HTML, komponen anak PascalCase, atau `<grum:boundary>`.
   *
   * @returns Node AST `TplElementNode`.
   */
  private parseElement(): TplElementNode {
    const start = this.cursor;
    const tagMatch = /^<([A-Za-z][A-Za-z0-9:_-]*)/.exec(this.source.slice(start));
    if (tagMatch === null) {
      throw new Error(
        `Tag pembuka tidak valid di ${this.filename}:${getLine(this.source, start)}.`,
      );
    }

    const tag = tagMatch[1] ?? '';
    const { attrs, selfClosing, end } = parseAttributes(
      this.source,
      start + 1 + tag.length,
      this.filename,
    );
    this.cursor = end;

    if (selfClosing || VOID_TAGS.has(tag.toLowerCase())) {
      return { type: 'element', tag, attrs, children: [] };
    }

    const closePattern = new RegExp(`^</${escapeRegExp(tag)}\\s*>`, 'i');
    const result = this.parseChildren((preview) => closePattern.test(preview));
    const closeMatch = closePattern.exec(this.source.slice(this.cursor));
    if (closeMatch === null) {
      throw new Error(
        `Tag penutup </${tag}> tidak ditemukan di ${this.filename}:${getLine(this.source, start)}.`,
      );
    }
    this.cursor += closeMatch[0].length;

    return { type: 'element', tag, attrs, children: result.nodes };
  }

  /**
   * Mem-parse blok `{#if} / {:else if} / {:else} / {/if}`.
   *
   * @param firstCondition - Ekspresi kondisi cabang pertama.
   * @returns Node AST `TplIfNode`.
   */
  private parseIfBlock(firstCondition: string): TplIfNode {
    const branches: IfBranch[] = [];
    let currentTest = firstCondition;
    let alternate: TplNode[] = [];

    while (true) {
      const { nodes, stopToken } = this.parseChildren((preview) =>
        /^\{(:else\b|\/if\s*\})/.test(preview),
      );
      if (stopToken === null) {
        throw new Error(`Blok {#if} tidak ditutup dengan {/if} di ${this.filename}.`);
      }

      const tag = readBalancedBrace(this.source, this.cursor, this.filename);
      this.cursor = tag.end;
      branches.push({ test: currentTest, children: nodes });

      if (tag.expr === '/if') {
        break;
      }
      if (tag.expr.startsWith(':else if ')) {
        currentTest = tag.expr.slice(9).trim();
        continue;
      }
      if (tag.expr === ':else') {
        const elseResult = this.parseChildren((preview) => /^\{(\/if\s*\})/.test(preview));
        if (elseResult.stopToken === null) {
          throw new Error(`Cabang {:else} tidak ditutup dengan {/if} di ${this.filename}.`);
        }
        const closeTag = readBalancedBrace(this.source, this.cursor, this.filename);
        this.cursor = closeTag.end;
        alternate = elseResult.nodes;
        break;
      }
      throw new Error(`Token blok {#if} tidak dikenal di ${this.filename}: "{${tag.expr}}".`);
    }

    return { type: 'if', branches, alternate };
  }

  /**
   * Mem-parse blok `{#each list as item, i (key)} ... {:else} ... {/each}`.
   *
   * @param header - Header mentah setelah `#each `.
   * @returns Node AST `TplEachNode`.
   */
  private parseEachBlock(header: string): TplEachNode {
    const parsedHeader = parseEachHeader(header, this.filename);
    const { nodes, stopToken } = this.parseChildren((preview) =>
      /^\{(:else\s*\}|\/each\s*\})/.test(preview),
    );
    if (stopToken === null) {
      throw new Error(`Blok {#each} tidak ditutup dengan {/each} di ${this.filename}.`);
    }

    const tag = readBalancedBrace(this.source, this.cursor, this.filename);
    this.cursor = tag.end;

    let empty: TplNode[] = [];
    if (tag.expr === ':else') {
      const elseResult = this.parseChildren((preview) => /^\{(\/each\s*\})/.test(preview));
      if (elseResult.stopToken === null) {
        throw new Error(`Cabang {:else} pada {#each} tidak ditutup dengan {/each} di ${this.filename}.`);
      }
      const closeTag = readBalancedBrace(this.source, this.cursor, this.filename);
      this.cursor = closeTag.end;
      empty = elseResult.nodes;
    }

    return {
      type: 'each',
      listExpr: parsedHeader.listExpr,
      itemName: parsedHeader.itemName,
      indexName: parsedHeader.indexName,
      keyExpr: parsedHeader.keyExpr,
      children: nodes,
      empty,
    };
  }

  /**
   * Mem-parse definisi `{#snippet nama(param1, param2)} ... {/snippet}`.
   *
   * @param header - Header mentah setelah `#snippet `.
   * @returns Node AST `TplSnippetNode`.
   */
  private parseSnippetBlock(header: string): TplSnippetNode {
    const match = /^([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([\s\S]*)\)$/.exec(header.trim());
    if (match === null) {
      throw new Error(`Sintaks {#snippet} tidak valid di ${this.filename}: "${header}".`);
    }

    const name = match[1] ?? '';
    const params = splitTopLevelParams(match[2] ?? '');

    const { nodes, stopToken } = this.parseChildren((preview) =>
      /^\{(\/snippet\s*\})/.test(preview),
    );
    if (stopToken === null) {
      throw new Error(`Blok {#snippet ${name}} tidak ditutup dengan {/snippet} di ${this.filename}.`);
    }

    const closeTag = readBalancedBrace(this.source, this.cursor, this.filename);
    this.cursor = closeTag.end;

    return { type: 'snippet', name, params, children: nodes };
  }
}

/**
 * Meng-escape karakter khusus regular expression pada nama tag HTML.
 *
 * @param value - String nama tag mentah.
 * @returns String yang aman dipakai dalam `new RegExp(...)`.
 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Memeriksa apakah sebuah nama tag adalah komponen Grumpilan (diawali huruf kapital).
 *
 * @param tag - Nama tag template.
 * @returns `true` jika tag mengikuti konvensi komponen PascalCase.
 */
function isComponentTag(tag: string): boolean {
  return /^[A-Z]/.test(tag);
}

/**
 * Menormalkan spasi pada teks template agar indentasi antar tag tidak menghasilkan node kosong.
 *
 * @param nodes - Daftar node AST template.
 * @returns Daftar node tanpa teks spasi murni antar-blok.
 */
function pruneWhitespaceNodes(nodes: TplNode[]): TplNode[] {
  const result: TplNode[] = [];

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node === undefined) {
      continue;
    }
    if (node.type === 'text') {
      if (node.value.trim().length === 0) {
        if (node.value.includes('\n')) {
          continue;
        }
        const hasPrev = result.length > 0;
        const hasNext = i + 1 < nodes.length;
        if (!hasPrev || !hasNext) {
          continue;
        }
      }
      const cleaned = node.value.replace(/\s+/g, ' ');
      result.push({ type: 'text', value: cleaned });
    } else {
      result.push(node);
    }
  }

  return result;
}

/**
 * Generator kode JavaScript DOM & Signals dari AST template `.grum`.
 */
class TemplateCodegen {
  /** Class hash Scoped CSS komponen. */
  private readonly scopeClass: string;
  /** Alias namespace runtime Grumpilan. */
  private readonly alias: string;
  /** Nama file untuk pesan error. */
  private readonly filename: string;
  /** Penghitung unik untuk nama variabel lokal hasil kompilasi. */
  private uid = 0;
  /** Penanda apakah template memanggil helper dari runtime. */
  usesRuntime = false;

  /**
   * Membuat instance `TemplateCodegen`.
   *
   * @param options - Opsi kompilasi template.
   */
  constructor(options: CompileTemplateOptions) {
    this.scopeClass = options.scopeClass;
    this.alias = options.runtimeAlias ?? '$';
    this.filename = options.filename ?? 'template.grum';
  }

  /**
   * Menghasilkan nama variabel unik dengan prefix tertentu.
   *
   * @param prefix - Awalan nama variabel.
   * @returns Nama variabel unik (contoh: `__el0`).
   */
  private nextId(prefix: string): string {
    const id = `__${prefix}${this.uid}`;
    this.uid += 1;
    return id;
  }

  /**
   * Mengompilasi satu ekspresi JS terhadap peta binding reaktif yang sedang aktif.
   *
   * @param expr - Teks ekspresi mentah.
   * @param bindings - Peta binding signal saat ini.
   * @returns Ekspresi JS hasil transformasi.
   */
  private tx(expr: string, bindings: ReadonlyMap<string, BindingKind>): string {
    return transformExpression(expr, bindings, this.alias, this.filename);
  }

  /**
   * Membuat ekspresi template literal dari bagian atribut campuran (`class="btn {cls}"`).
   *
   * @param parts - Potongan statis dan ekspresi dari nilai atribut.
   * @param bindings - Peta binding signal aktif.
   * @returns Ekspresi template literal JavaScript valid.
   */
  private buildMixedExpr(
    parts: Array<{ isExpr: boolean; content: string }>,
    bindings: ReadonlyMap<string, BindingKind>,
  ): string {
    const body = parts
      .map((part) => {
        if (!part.isExpr) {
          return part.content.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${');
        }
        return `\${${this.tx(part.content, bindings)}}`;
      })
      .join('');
    return `\`${body}\``;
  }

  /**
   * Mengompilasi daftar node menjadi fungsi/ekspresi yang mengembalikan `Node | DocumentFragment`.
   *
   * @param rawNodes - Daftar node anak.
   * @param bindings - Peta binding aktif.
   * @param returnVar - Nama variabel induk (`DocumentFragment` atau elemen) untuk menempelkan anak.
   * @returns Pernyataan JS pembangun node dan nama variabel hasil.
   */
  compileBlock(
    rawNodes: TplNode[],
    bindings: ReadonlyMap<string, BindingKind>,
    returnVar?: string,
  ): { lines: string[]; resultExpr: string } {
    const nodes = pruneWhitespaceNodes(rawNodes);
    const localBindings = new Map<string, BindingKind>(bindings);
    const snippetLines: string[] = [];
    const bodyNodes: TplNode[] = [];

    for (const node of nodes) {
      if (node.type === 'snippet') {
        localBindings.set(node.name, 'plain');
        snippetLines.push(this.compileSnippet(node, localBindings));
      } else {
        bodyNodes.push(node);
      }
    }

    const target = returnVar ?? this.nextId('frag');
    const lines: string[] = [...snippetLines];
    if (returnVar === undefined) {
      lines.push(`const ${target} = document.createDocumentFragment();`);
    }

    for (const node of bodyNodes) {
      lines.push(...this.compileNode(node, target, localBindings));
    }

    return { lines, resultExpr: target };
  }

  /**
   * Mengompilasi satu definisi `{#snippet}` menjadi arrow function lokal.
   *
   * @param node - Node AST `TplSnippetNode`.
   * @param bindings - Peta binding induk.
   * @returns Deklarasi `const nama = (...) => { ... };`.
   */
  private compileSnippet(
    node: TplSnippetNode,
    bindings: ReadonlyMap<string, BindingKind>,
  ): string {
    const innerBindings = new Map<string, BindingKind>(bindings);
    for (const param of node.params) {
      const ident = extractParamIdentifier(param);
      if (ident !== null) {
        innerBindings.set(ident, 'plain');
      }
    }
    const { lines, resultExpr } = this.compileBlock(node.children, innerBindings);
    return `const ${node.name} = (${node.params.join(', ')}) => { ${lines.join(' ')} return ${resultExpr}; };`;
  }

  /**
   * Mengompilasi satu node AST template dan menambahkannya ke `parentVar`.
   *
   * @param node - Node AST yang dikompilasi.
   * @param parentVar - Nama variabel node DOM induk.
   * @param bindings - Peta binding reaktif yang terlihat di scope ini.
   * @returns Baris-baris kode JavaScript pembentuk node.
   */
  private compileNode(
    node: TplNode,
    parentVar: string,
    bindings: ReadonlyMap<string, BindingKind>,
  ): string[] {
    switch (node.type) {
      case 'text': {
        this.usesRuntime = true;
        return [`${parentVar}.appendChild(${this.alias}.text(${JSON.stringify(node.value)}));`];
      }

      case 'mustache': {
        this.usesRuntime = true;
        const textVar = this.nextId('t');
        const exprCode = this.tx(node.expr, bindings);
        return [
          `const ${textVar} = ${this.alias}.text("");`,
          `${this.alias}.effect(() => { ${textVar}.data = ${this.alias}.formatText(${exprCode}); });`,
          `${parentVar}.appendChild(${textVar});`,
        ];
      }

      case 'if': {
        this.usesRuntime = true;
        const anchorVar = this.nextId('if');
        const chainCode = this.compileIfChain(node.branches, node.alternate, 0, anchorVar, bindings);
        return [
          `const ${anchorVar} = document.createComment("if");`,
          `${parentVar}.appendChild(${anchorVar});`,
          chainCode,
        ];
      }

      case 'each': {
        this.usesRuntime = true;
        const anchorVar = this.nextId('each');
        const listCode = this.tx(node.listExpr, bindings);

        let keyCode = 'null';
        if (node.keyExpr !== null) {
          const keyBindings = new Map<string, BindingKind>(bindings);
          keyBindings.set(node.itemName, 'plain');
          if (node.indexName !== null) {
            keyBindings.set(node.indexName, 'plain');
          }
          const keyParams = node.indexName !== null ? `${node.itemName}, ${node.indexName}` : node.itemName;
          keyCode = `(${keyParams}) => (${this.tx(node.keyExpr, keyBindings)})`;
        }

        const itemBindings = new Map<string, BindingKind>(bindings);
        itemBindings.set(node.itemName, 'derived');
        const itemParams = node.indexName !== null ? `${node.itemName}, ${node.indexName}` : node.itemName;
        if (node.indexName !== null) {
          itemBindings.set(node.indexName, 'derived');
        }
        const itemBlock = this.compileBlock(node.children, itemBindings);

        let emptyArg = '';
        if (node.empty.length > 0) {
          const emptyBlock = this.compileBlock(node.empty, bindings);
          emptyArg = `, () => { ${emptyBlock.lines.join(' ')} return ${emptyBlock.resultExpr}; }`;
        }

        return [
          `const ${anchorVar} = document.createComment("each");`,
          `${parentVar}.appendChild(${anchorVar});`,
          `${this.alias}.eachBlock(${anchorVar}, () => (${listCode}), ${keyCode}, (${itemParams}) => { ${itemBlock.lines.join(' ')} return ${itemBlock.resultExpr}; }${emptyArg});`,
        ];
      }

      case 'render': {
        this.usesRuntime = true;
        const anchorVar = this.nextId('rnd');
        const exprCode = this.tx(node.expr, bindings);
        return [
          `const ${anchorVar} = document.createComment("render");`,
          `${parentVar}.appendChild(${anchorVar});`,
          `${this.alias}.renderSnippet(${anchorVar}, () => (${exprCode}));`,
        ];
      }

      case 'snippet':
        return [this.compileSnippet(node, bindings)];

      case 'element': {
        if (node.tag === 'grum:boundary') {
          return this.compileBoundary(node, parentVar, bindings);
        }
        if (isComponentTag(node.tag)) {
          return this.compileComponent(node, parentVar, bindings);
        }
        return this.compileHtmlElement(node, parentVar, bindings);
      }
    }
  }

  /**
   * Menyusun rantai `{#if} / {:else if} / {:else}` menjadi pemanggilan `ifBlock` bersarang.
   *
   * @param branches - Daftar cabang kondisi.
   * @param alternate - Isi cabang `{:else}`.
   * @param index - Indeks cabang yang sedang diproses.
   * @param anchorVar - Nama variabel comment anchor.
   * @param bindings - Peta binding aktif.
   * @returns Kode pemanggilan `$.ifBlock(...)`.
   */
  private compileIfChain(
    branches: IfBranch[],
    alternate: TplNode[],
    index: number,
    anchorVar: string,
    bindings: ReadonlyMap<string, BindingKind>,
  ): string {
    const branch = branches[index];
    if (branch === undefined) {
      return '';
    }
    const condCode = this.tx(branch.test, bindings);
    const trueBlock = this.compileBlock(branch.children, bindings);

    let falseArg = '';
    if (index + 1 < branches.length) {
      const innerAnchor = this.nextId('elif');
      const innerIf = this.compileIfChain(branches, alternate, index + 1, innerAnchor, bindings);
      falseArg = `, () => { const ${innerAnchor} = document.createComment("elif"); const __f = document.createDocumentFragment(); __f.appendChild(${innerAnchor}); ${innerIf} return __f; }`;
    } else if (alternate.length > 0) {
      const falseBlock = this.compileBlock(alternate, bindings);
      falseArg = `, () => { ${falseBlock.lines.join(' ')} return ${falseBlock.resultExpr}; }`;
    }

    return `${this.alias}.ifBlock(${anchorVar}, () => (${condCode}), () => { ${trueBlock.lines.join(' ')} return ${trueBlock.resultExpr}; }${falseArg});`;
  }

  /**
   * Mengompilasi `<grum:boundary>` beserta snippet fallback `failed`.
   *
   * @param node - Node AST elemen `<grum:boundary>`.
   * @param parentVar - Nama variabel node induk.
   * @param bindings - Peta binding aktif.
   * @returns Baris kode JS pemanggilan `$.boundary(...)`.
   */
  private compileBoundary(
    node: TplElementNode,
    parentVar: string,
    bindings: ReadonlyMap<string, BindingKind>,
  ): string[] {
    this.usesRuntime = true;
    const anchorVar = this.nextId('bnd');
    const bodyNodes: TplNode[] = [];
    let failedSnippet: TplSnippetNode | null = null;

    for (const child of node.children) {
      if (child.type === 'snippet' && child.name === 'failed') {
        failedSnippet = child;
      } else {
        bodyNodes.push(child);
      }
    }

    const childBlock = this.compileBlock(bodyNodes, bindings);
    let failedArg = '';

    if (failedSnippet !== null) {
      const failedBindings = new Map<string, BindingKind>(bindings);
      for (const param of failedSnippet.params) {
        const ident = extractParamIdentifier(param);
        if (ident !== null) {
          failedBindings.set(ident, 'plain');
        }
      }
      const failedBlock = this.compileBlock(failedSnippet.children, failedBindings);
      failedArg = `, (${failedSnippet.params.join(', ')}) => { ${failedBlock.lines.join(' ')} return ${failedBlock.resultExpr}; }`;
    }

    return [
      `const ${anchorVar} = document.createComment("boundary");`,
      `${parentVar}.appendChild(${anchorVar});`,
      `${this.alias}.boundary(${anchorVar}, () => { ${childBlock.lines.join(' ')} return ${childBlock.resultExpr}; }${failedArg});`,
    ];
  }

  /**
   * Mengompilasi pemanggilan komponen anak PascalCase (`<Card title="Halo">...</Card>`).
   *
   * @param node - Node AST komponen.
   * @param parentVar - Nama variabel node induk.
   * @param bindings - Peta binding aktif.
   * @returns Baris kode JS pemanggilan komponen dan pemasangan node hasilnya.
   */
  private compileComponent(
    node: TplElementNode,
    parentVar: string,
    bindings: ReadonlyMap<string, BindingKind>,
  ): string[] {
    this.usesRuntime = true;
    const propEntries: string[] = [];

    for (const attr of node.attrs) {
      if (attr.kind === 'bind') {
        const propName = attr.name.slice('bind:'.length);
        const keyLiteral = formatObjectKey(propName);
        const target = attr.value.trim();
        const kind = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(target) ? bindings.get(target) : undefined;

        if (kind === 'state' || kind === 'bindable') {
          propEntries.push(
            `get ${keyLiteral}() { return ${target}.get(); }, set ${keyLiteral}(__v) { ${target}.set(__v); }`,
          );
        } else {
          const transformed = this.tx(target, bindings);
          propEntries.push(
            `get ${keyLiteral}() { return ${transformed}; }, set ${keyLiteral}(__v) { ${transformed} = __v; }`,
          );
        }
        continue;
      }

      const keyLiteral = formatObjectKey(attr.name);
      if (attr.kind === 'static') {
        propEntries.push(`${keyLiteral}: ${JSON.stringify(attr.value)}`);
      } else if (attr.kind === 'boolean') {
        propEntries.push(`${keyLiteral}: true`);
      } else if (attr.kind === 'mixed' && attr.parts) {
        propEntries.push(
          `get ${keyLiteral}() { return ${this.buildMixedExpr(attr.parts, bindings)}; }`,
        );
      } else {
        propEntries.push(`get ${keyLiteral}() { return (${this.tx(attr.value, bindings)}); }`);
      }
    }

    const namedSnippets: TplSnippetNode[] = [];
    const defaultChildren: TplNode[] = [];
    for (const child of pruneWhitespaceNodes(node.children)) {
      if (child.type === 'snippet') {
        namedSnippets.push(child);
      } else {
        defaultChildren.push(child);
      }
    }

    for (const snippet of namedSnippets) {
      const innerBindings = new Map<string, BindingKind>(bindings);
      for (const param of snippet.params) {
        const ident = extractParamIdentifier(param);
        if (ident !== null) {
          innerBindings.set(ident, 'plain');
        }
      }
      const snippetBlock = this.compileBlock(snippet.children, innerBindings);
      propEntries.push(
        `${formatObjectKey(snippet.name)}: (${snippet.params.join(', ')}) => { ${snippetBlock.lines.join(' ')} return ${snippetBlock.resultExpr}; }`,
      );
    }

    if (defaultChildren.length > 0) {
      const childrenBlock = this.compileBlock(defaultChildren, bindings);
      propEntries.push(
        `children: () => { ${childrenBlock.lines.join(' ')} return ${childrenBlock.resultExpr}; }`,
      );
    }

    const nodesVar = this.nextId('cmp');
    const propsArg = propEntries.length > 0 ? `{ ${propEntries.join(', ')} }` : '{}';
    return [
      `const ${nodesVar} = ${this.alias}.normalizeNodes(${node.tag}(${propsArg}));`,
      `for (const __n of ${nodesVar}) { ${parentVar}.appendChild(__n); }`,
    ];
  }

  /**
   * Mengompilasi satu elemen HTML standar beserta atribut, event listener, binding, dan anak.
   *
   * @param node - Node AST elemen HTML.
   * @param parentVar - Nama variabel node induk.
   * @param bindings - Peta binding aktif.
   * @returns Baris kode JS pembentuk elemen HTML.
   */
  private compileHtmlElement(
    node: TplElementNode,
    parentVar: string,
    bindings: ReadonlyMap<string, BindingKind>,
  ): string[] {
    this.usesRuntime = true;
    const elVar = this.nextId('el');
    const scopeArg = this.scopeClass.length > 0 ? `, ${JSON.stringify(this.scopeClass)}` : '';
    const lines: string[] = [`const ${elVar} = ${this.alias}.el(${JSON.stringify(node.tag)}${scopeArg});`];

    for (const attr of node.attrs) {
      if (attr.kind === 'bind') {
        const bindName = attr.name.slice('bind:'.length);
        const target = attr.value.trim();
        const helper = bindName === 'checked' ? 'bindChecked' : 'bindValue';
        const isIdent = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(target);
        const kind = isIdent ? bindings.get(target) : undefined;

        if (kind === 'state' || kind === 'bindable') {
          lines.push(`${this.alias}.${helper}(${elVar}, ${target});`);
        } else {
          const transformed = this.tx(target, bindings);
          lines.push(
            `${this.alias}.${helper}(${elVar}, { get() { return ${transformed}; }, set(__v) { ${transformed} = __v; } });`,
          );
        }
        continue;
      }

      if (/^on[a-z]+$/i.test(attr.name) && attr.kind === 'expr') {
        const eventType = attr.name.slice(2).toLowerCase();
        lines.push(`${this.alias}.listen(${elVar}, ${JSON.stringify(eventType)}, ${this.tx(attr.value, bindings)});`);
        continue;
      }

      if (attr.kind === 'static') {
        lines.push(`${this.alias}.attr(${elVar}, ${JSON.stringify(attr.name)}, ${JSON.stringify(attr.value)});`);
      } else if (attr.kind === 'boolean') {
        lines.push(`${this.alias}.attr(${elVar}, ${JSON.stringify(attr.name)}, true);`);
      } else if (attr.kind === 'mixed' && attr.parts) {
        lines.push(
          `${this.alias}.attr(${elVar}, ${JSON.stringify(attr.name)}, () => ${this.buildMixedExpr(attr.parts, bindings)});`,
        );
      } else {
        lines.push(
          `${this.alias}.attr(${elVar}, ${JSON.stringify(attr.name)}, () => (${this.tx(attr.value, bindings)}));`,
        );
      }
    }

    const childBlock = this.compileBlock(node.children, bindings, elVar);
    lines.push(...childBlock.lines);
    lines.push(`${parentVar}.appendChild(${elVar});`);
    return lines;
  }
}

/**
 * Memformat nama properti objek JavaScript sebagai identifier atau string literal JSON.
 *
 * @param name - Nama atribut atau prop komponen.
 * @returns Kunci properti JS yang valid.
 */
function formatObjectKey(name: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
}

/**
 * Mengompilasi markup template `.grum` menjadi instruksi DOM dan Signals `grumpilan/runtime`.
 *
 * @param template - Isi markup template mentah di luar `<script>` dan `<style>`.
 * @param options - Opsi kompilasi termasuk `scopeClass` dan binding dari `<script>`.
 * @returns Kode pembentuk node DOM serta penanda apakah runtime digunakan.
 */
export function transformTemplate(
  template: string,
  options: CompileTemplateOptions,
): CompileTemplateResult {
  const trimmed = template.trim();
  if (trimmed.length === 0) {
    return {
      code: 'return document.createDocumentFragment();',
      usesRuntime: false,
    };
  }

  const parser = new TemplateParser(trimmed, options.filename ?? 'template.grum');
  const ast = parser.parse();
  const codegen = new TemplateCodegen(options);
  const block = codegen.compileBlock(ast, options.bindings);
  const lines = [...block.lines, `return ${block.resultExpr};`];

  return {
    code: lines.join('\n  '),
    usesRuntime: codegen.usesRuntime,
  };
}
