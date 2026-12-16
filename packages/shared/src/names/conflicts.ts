import { nameKey } from './name-key.ts';
import type { Suffix } from './parse.ts';

// L-name-conflicts (D-291).

const NUMBERED_SUFFIXES: ReadonlySet<Suffix> = new Set<Suffix>(['ii', 'iii', 'iv', 'v', 'vi']);

/** D-291: Jr. against Sr. (two different suffixes), or none against a numbered suffix (III). */
export function suffixConflict(a: Suffix | null, b: Suffix | null): boolean {
  if (a !== null && b !== null) {
    return a !== b;
  }
  const one = a ?? b;
  return one !== null && NUMBERED_SUFFIXES.has(one);
}

/** D-291: both have a middle name and their first letters differ. */
export function middleConflict(a: string | null, b: string | null): boolean {
  const keyA = a === null ? null : nameKey(a, null);
  const keyB = b === null ? null : nameKey(b, null);
  if (keyA === null || keyB === null) {
    return false;
  }
  return keyA.charAt(0) !== keyB.charAt(0);
}
