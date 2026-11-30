export const SEARCH_MAX_QUERY_CHARS = 200; // L-search-normalize

// L-search-normalize: curly single quotes and primes become an apostrophe, curly double quotes
// and double primes a straight double quote.
const CURLY_SINGLE = /[‘’‚‛′]/gu;
const CURLY_DOUBLE = /[“”„‟″]/gu;
// Every run of characters that is not a letter, a digit, an apostrophe or a hyphen.
const NOT_KEPT = /[^\p{L}\p{N}'-]+/gu;
const SPACE_RUN = / {2,}/gu;

/** The query as the branches see it: NFKC, lower case, punctuation as spaces; null when nothing is left. */
export function normalizeQuery(raw: string): string | null {
  const spaced = raw
    .normalize('NFKC')
    .replace(CURLY_SINGLE, "'")
    .replace(CURLY_DOUBLE, '"')
    .toLowerCase()
    .replace(NOT_KEPT, ' ')
    .replace(SPACE_RUN, ' ')
    .trim();
  // Cut by code points, so a surrogate pair is never split.
  const cut = Array.from(spaced).slice(0, SEARCH_MAX_QUERY_CHARS).join('').trim();
  return cut === '' ? null : cut;
}

export const QUESTION_WORDS: ReadonlySet<string> = new Set([
  'who',
  'whom',
  'whose',
  'what',
  'which',
  'where',
  'when',
  'why',
  'how',
  'can',
  'could',
  'does',
  'do',
  'is',
  'are',
  'will',
  'should',
]);

/** True when the first word of the normalized query is a question word (D-292). */
export function startsWithQuestionWord(normalized: string): boolean {
  const first = normalized.split(' ')[0];
  return first !== undefined && QUESTION_WORDS.has(first);
}
