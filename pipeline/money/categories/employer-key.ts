// PIPE-money-categories: the employer and occupation keys of the contributor classifier (D-946).
// Pure: a text is read in memory and only its key is returned; nothing is logged or written.
import type { CategoryFiles } from '../../lib/data-files-categories.ts';

/** What the keys read of the rules file. */
export type KeyFiles = {
  readonly rules: Pick<CategoryFiles['rules'], 'uninformative' | 'legal_forms'>;
};

type KeySets = {
  readonly uninformative: ReadonlySet<string>;
  readonly legalForms: ReadonlySet<string>;
};

const MARKS = /\p{M}+/gu;
const AMPERSAND = /&/g;
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]+/gu;
const LEADING_ARTICLE = 'THE';

const keySets = new WeakMap<object, KeySets>();

function setsOf(files: KeyFiles): KeySets {
  let sets = keySets.get(files.rules);
  if (sets === undefined) {
    sets = {
      uninformative: new Set(files.rules.uninformative),
      legalForms: new Set(files.rules.legal_forms),
    };
    keySets.set(files.rules, sets);
  }
  return sets;
}

/**
 * Upper case; Unicode NFKD with combining marks dropped; `&` read as `AND`; every character that is
 * not a letter or a digit read as a space; spaces collapsed and trimmed.
 */
export function normaliseText(s: string): string {
  return s
    .toUpperCase()
    .normalize('NFKD')
    .replace(MARKS, '')
    .replace(AMPERSAND, ' AND ')
    .replace(NOT_LETTER_OR_DIGIT, ' ')
    .trim();
}

/**
 * The employer key: the normalised text with a leading `THE` and the trailing legal-form words
 * (`INC`, `LLC`, ...) dropped; null when nothing is left or the text is uninformative ("INFORMATION
 * REQUESTED", "SELF EMPLOYED", ...).
 */
export function employerKey(text: string | null, files: KeyFiles): string | null {
  if (text === null) return null;
  const sets = setsOf(files);
  const normalised = normaliseText(text);
  if (normalised === '' || sets.uninformative.has(normalised)) return null;
  const words = normalised.split(' ');
  if (words.length > 1 && words[0] === LEADING_ARTICLE) words.shift();
  while (words.length > 1 && sets.legalForms.has(words[words.length - 1] ?? '')) words.pop();
  const key = words.join(' ');
  return sets.uninformative.has(key) || sets.legalForms.has(key) ? null : key;
}

/** The occupation key: the normalised text; null when empty or uninformative. */
export function occupationKey(text: string | null, files: KeyFiles): string | null {
  if (text === null) return null;
  const normalised = normaliseText(text);
  return normalised === '' || setsOf(files).uninformative.has(normalised) ? null : normalised;
}
