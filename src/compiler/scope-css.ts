/**
 * Daftar at-rule CSS yang berisi aturan turunan dan perlu di-scope secara rekursif.
 */
const NESTED_AT_RULES = new Set<string>([
  'media',
  'supports',
  'layer',
  'container',
  'scope',
  'starting-style',
]);

/**
 * Mencari indeks tanda kurung tutup `)` yang cocok dengan `(` pada `openIndex`.
 *
 * @param input - String CSS atau selector.
 * @param openIndex - Indeks karakter `(`.
 * @returns Indeks karakter `)` pasangan, atau `-1` jika tidak seimbang.
 */
function findMatchingParen(input: string, openIndex: number): number {
  let depth = 0;
  let quote: string | null = null;

  for (let i = openIndex; i < input.length; i += 1) {
    const ch = input[i];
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
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }

  return -1;
}

/**
 * Mencari indeks kurung kurawal tutup `}` yang cocok dengan `{` pada `openIndex`,
 * sambil mengabaikan komentar CSS dan literal string.
 *
 * @param input - String CSS.
 * @param openIndex - Indeks karakter `{`.
 * @returns Indeks karakter `}` pasangan, atau `-1` jika tidak seimbang.
 */
function findMatchingBrace(input: string, openIndex: number): number {
  let depth = 0;
  let quote: string | null = null;

  for (let i = openIndex; i < input.length; i += 1) {
    const ch = input[i];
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
    if (ch === '/' && input[i + 1] === '*') {
      const endComment = input.indexOf('*/', i + 2);
      if (endComment === -1) {
        return -1;
      }
      i = endComment + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }

  return -1;
}

/**
 * Memecah daftar selector CSS berdasarkan koma `,` level atas (di luar `(...)` dan `[...]`).
 *
 * @param selectorList - String daftar selector CSS.
 * @returns Array selector individual.
 */
function splitSelectorList(selectorList: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;

  for (let i = 0; i < selectorList.length; i += 1) {
    const ch = selectorList[i];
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
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(selectorList.slice(start, i));
      start = i + 1;
    }
  }

  parts.push(selectorList.slice(start));
  return parts;
}

/**
 * Memecah satu selector menjadi token compound selector dan combinator (` `, `>`, `+`, `~`).
 *
 * @param selector - String selector tunggal.
 * @returns Daftar token berurutan dengan penanda combinator.
 */
function tokenizeSelector(selector: string): Array<{ text: string; isCombinator: boolean }> {
  const tokens: Array<{ text: string; isCombinator: boolean }> = [];
  let cursor = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;

  const flush = (end: number): void => {
    if (end > cursor) {
      tokens.push({ text: selector.slice(cursor, end), isCombinator: false });
    }
  };

  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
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
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      continue;
    }
    if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }

    if (parenDepth === 0 && bracketDepth === 0 && (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '>' || ch === '+' || ch === '~')) {
      flush(i);
      let end = i + 1;
      while (
        end < selector.length &&
        (selector[end] === ' ' ||
          selector[end] === '\t' ||
          selector[end] === '\n' ||
          selector[end] === '\r' ||
          selector[end] === '>' ||
          selector[end] === '+' ||
          selector[end] === '~')
      ) {
        end += 1;
      }
      tokens.push({ text: selector.slice(i, end), isCombinator: true });
      i = end - 1;
      cursor = end;
    }
  }

  flush(selector.length);
  return tokens;
}

/**
 * Menambahkan `.${scopeClass}` ke satu compound selector, kecuali bagian yang dibungkus `:global(...)`.
 *
 * @param compound - Potongan compound selector (contoh: `button:hover` atau `:global(.active)`).
 * @param scopeClass - Nama class hash komponen (contoh: `grum-7f3a1b`).
 * @returns Compound selector hasil scoping.
 */
function scopeCompoundSelector(compound: string, scopeClass: string): string {
  const globalPrefix = ':global(';
  let result = '';
  let cursor = 0;
  let hasGlobal = false;
  let hasLocal = false;

  while (cursor < compound.length) {
    const globalIndex = compound.indexOf(globalPrefix, cursor);
    if (globalIndex === -1) {
      const rest = compound.slice(cursor);
      if (rest.length > 0) {
        hasLocal = true;
        result += rest;
      }
      break;
    }

    if (globalIndex > cursor) {
      hasLocal = true;
      result += compound.slice(cursor, globalIndex);
    }

    const closeIndex = findMatchingParen(compound, globalIndex + globalPrefix.length - 1);
    if (closeIndex === -1) {
      hasLocal = true;
      result += compound.slice(globalIndex);
      break;
    }

    hasGlobal = true;
    result += compound.slice(globalIndex + globalPrefix.length, closeIndex);
    cursor = closeIndex + 1;
  }

  if (hasGlobal && !hasLocal) {
    return result;
  }

  const trimmed = result.trim();
  if (trimmed.length === 0) {
    return result;
  }

  if (trimmed.includes(`.${scopeClass}`)) {
    return result;
  }

  let insertAt = result.length;
  let bracketDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < result.length; i += 1) {
    const ch = result[i];
    if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === ':' && bracketDepth === 0 && parenDepth === 0) {
      insertAt = i;
      break;
    }
  }

  if (hasGlobal && hasLocal) {
    const beforeGlobal = compound.slice(0, compound.indexOf(globalPrefix));
    if (beforeGlobal.length > 0) {
      return `${beforeGlobal}.${scopeClass}${result.slice(beforeGlobal.length)}`;
    }
    return `${result}.${scopeClass}`;
  }

  return `${result.slice(0, insertAt)}.${scopeClass}${result.slice(insertAt)}`;
}

/**
 * Mengubah satu selector CSS lengkap agar hanya berlaku pada elemen ber-class `scopeClass`.
 *
 * @param selector - Selector CSS tunggal.
 * @param scopeClass - Nama class hash komponen.
 * @returns Selector hasil scoping.
 */
function scopeSingleSelector(selector: string, scopeClass: string): string {
  const leadingMatch = /^\s*/.exec(selector);
  const trailingMatch = /\s*$/.exec(selector);
  const leading = leadingMatch?.[0] ?? '';
  const trailing = trailingMatch?.[0] ?? '';
  const trimmed = selector.trim();

  if (trimmed.length === 0) {
    return selector;
  }

  if (trimmed.startsWith(':global(')) {
    const closeIndex = findMatchingParen(trimmed, ':global('.length - 1);
    if (closeIndex === trimmed.length - 1) {
      return `${leading}${trimmed.slice(':global('.length, closeIndex)}${trailing}`;
    }
  }

  const tokens = tokenizeSelector(trimmed);
  const scoped = tokens
    .map((token) =>
      token.isCombinator ? token.text : scopeCompoundSelector(token.text, scopeClass),
    )
    .join('');

  return `${leading}${scoped}${trailing}`;
}

/**
 * Mengekstrak nama at-rule CSS (contoh: `media`, `keyframes`, `font-face`) dari prelude header.
 *
 * @param prelude - Header aturan CSS sebelum `{`.
 * @returns Nama at-rule huruf kecil tanpa prefix `@`.
 */
function extractAtRuleName(prelude: string): string {
  const match = /^@([a-z-]+)/i.exec(prelude.trim());
  return (match?.[1] ?? '').toLowerCase();
}

/**
 * Menambahkan `.${scopeClass}` ke seluruh selector CSS kecuali selector yang dibungkus `:global(...)`.
 * Mendukung at-rule bersarang (`@media`, `@supports`, `@layer`, `@container`) serta membiarkan
 * `@keyframes` dan `@font-face` tetap utuh.
 *
 * @param css - Isi stylesheet mentah dari blok `<style>` komponen `.grum`.
 * @param scopeClass - Nama class hash komponen (contoh: `grum-7f3a1b`).
 * @returns Stylesheet yang telah di-scope.
 */
export function scopeCss(css: string, scopeClass: string): string {
  let output = '';
  let cursor = 0;

  while (cursor < css.length) {
    while (cursor < css.length && /\s/.test(css[cursor] ?? '')) {
      output += css[cursor];
      cursor += 1;
    }
    if (cursor >= css.length) {
      break;
    }

    if (css.startsWith('/*', cursor)) {
      const endComment = css.indexOf('*/', cursor + 2);
      if (endComment === -1) {
        output += css.slice(cursor);
        break;
      }
      output += css.slice(cursor, endComment + 2);
      cursor = endComment + 2;
      continue;
    }

    let nextBrace = -1;
    let nextSemicolon = -1;
    let quote: string | null = null;
    for (let i = cursor; i < css.length; i += 1) {
      const ch = css[i];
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
      if (css.startsWith('/*', i)) {
        const endComment = css.indexOf('*/', i + 2);
        if (endComment === -1) {
          break;
        }
        i = endComment + 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '{') {
        nextBrace = i;
        break;
      } else if (ch === ';') {
        nextSemicolon = i;
        break;
      }
    }

    if (nextSemicolon !== -1) {
      output += css.slice(cursor, nextSemicolon + 1);
      cursor = nextSemicolon + 1;
      continue;
    }

    if (nextBrace === -1) {
      output += css.slice(cursor);
      break;
    }

    const prelude = css.slice(cursor, nextBrace);
    const closeBrace = findMatchingBrace(css, nextBrace);
    if (closeBrace === -1) {
      output += css.slice(cursor);
      break;
    }

    const body = css.slice(nextBrace + 1, closeBrace);
    const trimmedPrelude = prelude.trim();

    if (trimmedPrelude.startsWith('@')) {
      const atRuleName = extractAtRuleName(trimmedPrelude);
      if (NESTED_AT_RULES.has(atRuleName)) {
        output += `${prelude}{${scopeCss(body, scopeClass)}}`;
      } else {
        output += `${prelude}{${body}}`;
      }
    } else {
      const scopedPrelude = splitSelectorList(prelude)
        .map((sel) => scopeSingleSelector(sel, scopeClass))
        .join(',');
      output += `${scopedPrelude}{${body}}`;
    }

    cursor = closeBrace + 1;
  }

  return output;
}
