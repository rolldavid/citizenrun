import { UNACCENT_RULES } from './unaccent-rules.ts';

/**
 * lower(unaccent(first || ' ' || last)) with everything but a-z, 0-9 and spaces removed; null when
 * empty or both are null. Each character is replaced as the database's unaccent rules replace it,
 * before lower-casing, as os_name_key does (L-name-key-mirror).
 */
export function nameKey(first: string | null, last: string | null): string | null {
  const joined = `${first ?? ''} ${last ?? ''}`;
  const key = Array.from(joined, (letter) => UNACCENT_RULES.get(letter) ?? letter)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/gu, '')
    .replace(/ +/gu, ' ')
    .trim();
  return key === '' ? null : key;
}
