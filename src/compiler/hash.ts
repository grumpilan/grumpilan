import { createHash } from 'node:crypto';

/**
 * Menghasilkan class hash deterministik 6 karakter untuk Scoped CSS komponen `.grum`.
 * Path dinormalisasi ke separator `/` agar hash identik di Windows dan POSIX.
 *
 * @param filePath - Path absolut atau relatif file komponen `.grum`.
 * @returns String class hash dengan prefix `grum-` (contoh: `grum-7f3a1b`).
 */
export function createScopeHash(filePath: string): string {
  const normalized = filePath.replaceAll('\\', '/');
  const digest = createHash('sha256').update(normalized).digest('hex');
  return `grum-${digest.slice(0, 6)}`;
}
