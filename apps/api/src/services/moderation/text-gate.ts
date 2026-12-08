import type { Db, Tx } from '@citizenrun/db';
import { ApiError, containsLink, isNewAccount } from '@citizenrun/shared';
import { KEYWORD_LISTS } from './keyword-lists/index.ts';

// L-text-gate: the one gate every caption, comment and note passes before it is written (D-076,
// D-288). It writes nothing; the caller writes the moderation_flags row and enqueues the screening
// jobs in its own transaction. No term, text or match is ever logged.

export type KeywordListName = 'slurs' | 'threats';

type KeywordLists = { readonly slurs: readonly string[]; readonly threats: readonly string[] };

// CTL-57: the digit and symbol substitutions folded before matching.
const FOLDS: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
};
const FOLDED = /[013457@$]/gu;
// Soft hyphen, zero-width space, non-joiner and joiner, word joiner and the byte-order mark (an
// alternation: a joiner inside a character class reads as a joined sequence).
const INVISIBLE = /\u00AD|\u200B|\u200C|\u200D|\u2060|\uFEFF/gu;
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]+/gu;

/** The normalised form both the text and the terms are compared in (L-text-gate step 3). */
export function normalizeForKeywords(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(FOLDED, (character) => FOLDS[character] ?? character)
    .replace(INVISIBLE, '')
    .replace(NOT_LETTER_OR_DIGIT, ' ')
    .trim();
}

type PreparedLists = { slurs: readonly string[]; threats: readonly string[] };

// The normalised terms of each list object, computed once.
const prepared = new WeakMap<KeywordLists, PreparedLists>();

function prepare(lists: KeywordLists): PreparedLists {
  let terms = prepared.get(lists);
  if (terms === undefined) {
    const padded = (list: readonly string[]): string[] =>
      list
        .map((term) => normalizeForKeywords(term))
        .flatMap((term) => (term === '' ? [] : [` ${term} `]));
    terms = { slurs: padded(lists.slurs), threats: padded(lists.threats) };
    prepared.set(lists, terms);
  }
  return terms;
}

/** A matcher over given lists; slurs are tested before threats. */
export function createKeywordMatcher(
  lists: KeywordLists,
): (text: string) => KeywordListName | null {
  return (text) => {
    const terms = prepare(lists);
    const haystack = ` ${normalizeForKeywords(text)} `;
    if (terms.slurs.some((term) => haystack.includes(term))) {
      return 'slurs';
    }
    if (terms.threats.some((term) => haystack.includes(term))) {
      return 'threats';
    }
    return null;
  };
}

/** The first list a term of which occurs in text as consecutive whole words, or null (CTL-57). */
export function matchKeywordLists(text: string): KeywordListName | null {
  // Read at call time, so a test's replacement of the lists module takes effect.
  return createKeywordMatcher(KEYWORD_LISTS)(text);
}

export type TextGateInput = {
  kind: 'caption' | 'comment' | 'note';
  text: string | null;
  author: { id: string; createdAt: Date };
  now: Date;
};

export type TextGateResult = { keywordList: KeywordListName | null; needsScreen: boolean };

function evaluate(input: TextGateInput): TextGateResult {
  const { text, author, now } = input;
  const isNew = isNewAccount(author.createdAt, now);
  // Step 2: an account under 7 days old may not post a link, an email address or a bare domain.
  if (text !== null && isNew && containsLink(text)) {
    throw new ApiError('links_not_allowed');
  }
  // Step 3.
  const keywordList = text === null ? null : matchKeywordLists(text);
  // Step 4 (D-288).
  return { keywordList, needsScreen: text !== null && (keywordList !== null || isNew) };
}

/** Links, keywords; throws ApiError links_not_allowed. */
export function gateText(tx: Db | Tx, input: TextGateInput): Promise<TextGateResult> {
  // D-900 removed the consent step, so the gate reads nothing through `tx`.
  return new Promise((resolve) => {
    resolve(evaluate(input));
  });
}
