import { normalizeQuery } from './normalize.ts';

const MARKS = /[\p{M}']/gu;

/** The words of a normalized text or a name, without accents and apostrophes; a hyphen parts two. */
export function nameWords(text: string): string[] {
  const plain = (normalizeQuery(text) ?? '').normalize('NFD').replace(MARKS, '');
  return plain.split(/[ -]+/u).filter((word) => word !== '');
}

/**
 * How a person's name holds a typed text: `whole` when its words are the typed ones, in any order,
 * `words` when it has others beside them, null when a typed word is not in it.
 */
export function nameMatch(name: string, text: string): 'whole' | 'words' | null {
  const typed = new Set(nameWords(text));
  const held = new Set(nameWords(name));
  if (typed.size === 0 || [...typed].some((word) => !held.has(word))) {
    return null;
  }
  return held.size === typed.size ? 'whole' : 'words';
}
