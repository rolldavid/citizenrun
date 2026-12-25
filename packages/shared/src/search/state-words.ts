import { common } from '../i18n/en/common.ts';
import { normalizeQuery, startsWithQuestionWord } from './normalize.ts';
import { isTitleText } from './title-words.ts';

/**
 * A state named in a query, and the query without its name. `phrases`: its full name with the word
 * before it and with the word after it, as a place may be called: "port washington", "kansas city".
 */
export type StateInQuery = { state: string; rest: string; phrases: readonly string[] };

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

/** The codes that are also words of English. */
const WORD_CODES: ReadonlySet<string> = new Set(['hi', 'id', 'in', 'me', 'ok', 'or']);
/** Words after which such a code is that word: "near me", "am i in". */
const BEFORE_A_WORD: ReadonlySet<string> = new Set(
  'about around by for from give help i is live near of photo show tell to voter with'.split(' '),
);
/** Words that lead to a state's name, and say nothing without it. */
const LEADS_TO_STATE: ReadonlySet<string> = new Set(['for', 'in', 'of']);

/**
 * The state a normalized query names, or null: by its two-letter code at the end, else by the last
 * full name in it. A code counts only at the end, before a year, a ZIP code or "usa", because "la",
 * "in" and "or" are also words, and then not in a question or after a word like "near". Null when
 * the query holds nothing else.
 */
export function stateInQuery(normalized: string): StateInQuery | null {
  const words = normalized.split(' ');
  const without = (from: number, count: number): string => {
    const lead = from > 1 && LEADS_TO_STATE.has(words[from - 1] ?? '') ? 1 : 0;
    return [...words.slice(0, from - lead), ...words.slice(from + count)].join(' ');
  };

  const last = lastSaying(words);
  const code = words[last] ?? '';
  const isWord =
    WORD_CODES.has(code) &&
    (startsWithQuestionWord(normalized) || BEFORE_A_WORD.has(words[last - 1] ?? ''));
  if (last > 0 && CODES.has(code.toUpperCase()) && !isWord) {
    return {
      state: code.toUpperCase(),
      rest: without(last, words.length - last),
      phrases: [],
    };
  }
  for (let end = words.length; end > 0; end -= 1) {
    for (let count = Math.min(NAME_MAX_WORDS, end); count > 0; count -= 1) {
      const from = end - count;
      const state = NAMES.get(words.slice(from, end).join(' '));
      if (state !== undefined && words.length > count) {
        const phrases = [
          ...(from > 0 ? [words.slice(from - 1, end)] : []),
          ...(end < words.length ? [words.slice(from, end + 1)] : []),
        ].map((phrase) => phrase.join(' '));
        return { state, rest: without(from, count), phrases };
      }
    }
  }
  return null;
}

/** The place of the last word before a year, a ZIP code or "usa". */
function lastSaying(words: readonly string[]): number {
  let last = words.length - 1;
  while (last > 0 && saysNothing(words[last] ?? '')) {
    last -= 1;
  }
  return last;
}

/**
 * The state whose offices a query asks for by what they do, or null. As `stateInQuery`, but a code
 * that is also a word must stand beside a title, or in capitals in a text that is not all capitals:
 * "schools in" is most often the start of "schools in my district".
 */
export function stateOfPowers(raw: string, normalized: string): StateInQuery | null {
  const named = stateInQuery(normalized);
  if (named === null || named.phrases.length > 0) {
    return named;
  }
  const words = normalized.split(' ');
  const code = words[lastSaying(words)] ?? '';
  const inCapitals =
    raw !== raw.toUpperCase() && new RegExp(`\\b${code.toUpperCase()}\\b`).test(raw);
  return !WORD_CODES.has(code) || inCapitals || isTitleText(named.rest) ? named : null;
}
