import type { GrumScriptLang, ParsedGrumFile } from '../types.js';

/**
 * Representasi atribut hasil pembacaan tag pembuka `<script>` atau `<style>`.
 */
interface TagMatch {
  /** Posisi awal tag pembuka di source string. */
  start: number;
  /** Posisi akhir tepat setelah tag penutup. */
  end: number;
  /** String atribut mentah di dalam tag pembuka. */
  attrs: string;
  /** Isi teks di antara tag pembuka dan tag penutup. */
  content: string;
}

/**
 * Menghitung nomor baris 1-based untuk indeks karakter tertentu pada source string.
 *
 * @param source - Isi file sumber.
 * @param index - Indeks karakter target.
 * @returns Nomor baris tempat indeks tersebut berada.
 */
function getLineNumber(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

/**
 * Mencari indeks penutup `>` untuk tag HTML pembuka sambil menghormati nilai atribut berkutip.
 *
 * @param source - Isi file sumber.
 * @param startIndex - Posisi setelah nama tag pembuka.
 * @returns Indeks karakter `>`, atau `-1` jika tag tidak tertutup.
 */
function findTagOpenEnd(source: string, startIndex: number): number {
  let quote: string | null = null;
  for (let i = startIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

/**
 * Membaca nilai atribut `lang` dari daftar atribut tag `<script>`.
 *
 * @param attrs - String atribut mentah tag `<script>`.
 * @returns `'ts'` jika `lang="ts"`/`'ts'`/`ts`, selain itu `'js'`.
 */
function parseScriptLang(attrs: string): GrumScriptLang {
  const match = /\blang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
  const rawLang = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').toLowerCase();
  return rawLang === 'ts' || rawLang === 'typescript' ? 'ts' : 'js';
}

/**
 * Menghapus baris kosong berlebih di awal dan akhir blok sambil mempertahankan indentasi isi.
 *
 * @param raw - Isi mentah blok `<script>` atau `<style>`.
 * @returns Isi blok yang sudah dirapikan.
 */
function trimBlockLines(raw: string): string {
  return raw.replace(/^\r?\n/, '').replace(/\r?\n[ \t]*$/, '');
}

/**
 * Memisahkan file komponen `.grum` menjadi blok `<script>`, `<style>`, dan markup template.
 * Tag `<script>` atau `<style>` di dalam komentar HTML (`<!-- ... -->`) diabaikan.
 *
 * @param source - Isi teks mentah file `.grum`.
 * @param filename - Nama atau path file untuk konteks pesan error.
 * @returns Objek `ParsedGrumFile` berisi `script`, `scriptLang`, `style`, dan `template`.
 */
export function parseGrum(source: string, filename = 'component.grum'): ParsedGrumFile {
  const scripts: Array<{ lang: GrumScriptLang; content: string; start: number }> = [];
  const styles: string[] = [];
  const rangesToStrip: Array<{ start: number; end: number }> = [];

  let cursor = 0;
  while (cursor < source.length) {
    const ltIndex = source.indexOf('<', cursor);
    if (ltIndex === -1) {
      break;
    }

    if (source.startsWith('<!--', ltIndex)) {
      const commentEnd = source.indexOf('-->', ltIndex + 4);
      if (commentEnd === -1) {
        break;
      }
      cursor = commentEnd + 3;
      continue;
    }

    const tagNameMatch = /^<(script|style)(?=[\s/>])/i.exec(source.slice(ltIndex));
    if (tagNameMatch === null) {
      cursor = ltIndex + 1;
      continue;
    }

    const tagName = (tagNameMatch[1] ?? '').toLowerCase();
    const openEnd = findTagOpenEnd(source, ltIndex + 1 + tagName.length);
    if (openEnd === -1) {
      throw new Error(
        `Tag pembuka <${tagName}> tidak tertutup di ${filename}:${getLineNumber(source, ltIndex)}.`,
      );
    }

    const attrs = source.slice(ltIndex + 1 + tagName.length, openEnd);
    const closeRegex = new RegExp(`</${tagName}\\s*>`, 'ig');
    closeRegex.lastIndex = openEnd + 1;
    const closeMatch = closeRegex.exec(source);
    if (closeMatch === null) {
      throw new Error(
        `Tag penutup </${tagName}> tidak ditemukan di ${filename}:${getLineNumber(source, ltIndex)}.`,
      );
    }

    const tagInfo: TagMatch = {
      start: ltIndex,
      end: closeMatch.index + closeMatch[0].length,
      attrs,
      content: trimBlockLines(source.slice(openEnd + 1, closeMatch.index)),
    };

    rangesToStrip.push({ start: tagInfo.start, end: tagInfo.end });

    if (tagName === 'script') {
      scripts.push({
        lang: parseScriptLang(tagInfo.attrs),
        content: tagInfo.content,
        start: tagInfo.start,
      });
    } else {
      styles.push(tagInfo.content);
    }

    cursor = tagInfo.end;
  }

  if (scripts.length > 1) {
    const second = scripts[1];
    const line = second !== undefined ? getLineNumber(source, second.start) : 1;
    throw new Error(
      `File ${filename}:${line} hanya mendukung satu blok <script> per komponen .grum.`,
    );
  }

  let template = '';
  let lastIndex = 0;
  for (const range of rangesToStrip) {
    template += source.slice(lastIndex, range.start);
    lastIndex = range.end;
  }
  template += source.slice(lastIndex);

  const primaryScript = scripts[0];

  return {
    script: primaryScript?.content ?? '',
    scriptLang: primaryScript?.lang ?? 'js',
    style: styles.filter((block) => block.trim().length > 0).join('\n\n'),
    template: template.trim(),
  };
}
