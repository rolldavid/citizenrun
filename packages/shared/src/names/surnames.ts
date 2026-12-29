import { NAME_PARTICLES } from './parse.ts';

/** Short words many surnames begin with, beside the parser's particles: sharing one says nothing. */
const SURNAME_STARTS: ReadonlySet<string> = new Set([
  ...NAME_PARTICLES,
  ...['dela', 'el', 'las', 'los', 'mc', 'saint', 'san', 'santa'],
]);

/**
 * Whether two surnames, as lower-case words, can be one person's: one without its spaces, hyphens and
 * apostrophes, or one whole word of it in both.
 */
export function surnamesAgree(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) {
    return false;
  }
  return (
    a.join('') === b.join('') ||
    a.some((word) => word.length > 1 && !SURNAME_STARTS.has(word) && b.includes(word))
  );
}
