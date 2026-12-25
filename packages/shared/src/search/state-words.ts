import { common } from '../i18n/en/common.ts';
import { normalizeQuery } from './normalize.ts';

/** A state named in a query, and the query without its name. */
export type StateInQuery = { state: string; rest: string };

const NAMES: ReadonlyMap<string, string> = new Map(
  Object.entries(common.state).map(([code, name]) => [
    normalizeQuery(name) ?? '',
    code.toUpperCase(),
  ]),
);
const NAME_MAX_WORDS = Math.max(...[...NAMES.keys()].map((name) => name.split(' ').length));
const CODES: ReadonlySet<string> = new Set(NAMES.values());

/** Words that may follow a state at the end of a query and say nothing about an office. */
function saysNothing(word: string): boolean {
  return word === 'usa' || word === 'us' || /^\d{4,5}$/.test(word);
}

/**
 * The state a normalized query names, or null: by its two-letter code at the end, else by the last
 * full name in it. A code counts only at the end, before a year, a ZIP code or "usa", because "la",
 * "in" and "or" are also words. Null when the query holds nothing else.
 */
export function stateInQuery(normalized: string): StateInQuery | null {
  const words = normalized.split(' ');
  const without = (from: number, count: number): string =>
    [...words.slice(0, from), ...words.slice(from + count)].join(' ');

  let last = words.length - 1;
  while (last > 0 && saysNothing(words[last] ?? '')) {
    last -= 1;
  }
  const code = (words[last] ?? '').toUpperCase();
  if (last > 0 && CODES.has(code)) {
    return { state: code, rest: without(last, words.length - last) };
  }
  for (let end = words.length; end > 0; end -= 1) {
    for (let count = Math.min(NAME_MAX_WORDS, end); count > 0; count -= 1) {
      const state = NAMES.get(words.slice(end - count, end).join(' '));
      if (state !== undefined && words.length > count) {
        return { state, rest: without(end - count, count) };
      }
    }
  }
  return null;
}
