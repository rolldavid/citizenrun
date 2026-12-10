// PIPE-own-words step 4 (PC12B-50): an own-words quote is kept only when its tight key is a
// substring of the page text's tight key (PIPE-grounding's tight key; no fuzzy match and no match
// with punctuation removed), it is 20 to 500 characters, and its issue is one of the 19. The stored
// quote is the page's own span, never the model's string.
import { tightKey } from '../extract/grounding.ts';

export const QUOTE_MIN = 20;
export const QUOTE_MAX = 500;

const SPACE = /\s/u;
/** U+0000 to U+001F or U+007F: a bundle's quote holds none, so a span across two lines of the page is not one statement. */
function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * The tight key of PIPE-grounding, with, for each key character (UTF-16 unit), the index of the
 * text character it came from. Each code point is keyed in order with tightKey's steps (NFKC; the
 * zero-width and soft-hyphen deletions; quotes to `'` or `"`; dashes to `-`; lower case), and a run
 * of whitespace becomes one space mapped to its first character, none at either end.
 */
export function tightKeyWithMap(text: string): { key: string; map: number[] } {
  let key = '';
  const map: number[] = [];
  let pendingSpace: number | null = null;
  let index = 0;
  for (const codePoint of text) {
    const at = index;
    index += codePoint.length;
    for (const ch of codePoint.normalize('NFKC')) {
      if (SPACE.test(ch)) {
        if (key !== '' && pendingSpace === null) pendingSpace = at;
        continue;
      }
      const piece = tightKey(ch);
      if (piece === '') continue;
      if (pendingSpace !== null) {
        key += ' ';
        map.push(pendingSpace);
        pendingSpace = null;
      }
      for (let unit = 0; unit < piece.length; unit += 1) map.push(at);
      key += piece;
    }
  }
  return { key, map };
}

export type GroundedQuote = { issueId: string; quote: string };

export type GroundDropReason = 'not_an_issue' | 'not_on_page' | 'too_short' | 'too_long';
export type GroundDrops = Record<GroundDropReason, number>;

export function emptyGroundDrops(): GroundDrops {
  return { not_an_issue: 0, not_on_page: 0, too_short: 0, too_long: 0 };
}

type Keyed = { readonly text: string; readonly key: string; readonly map: readonly number[] };

/** The page's span of one quote, or why it is dropped. */
function spanOf(page: Keyed, quote: string): { span: string } | { drop: GroundDropReason } {
  const needle = tightKey(quote);
  if (needle === '') return { drop: 'not_on_page' };
  const at = page.key.indexOf(needle);
  if (at === -1) return { drop: 'not_on_page' };
  const first = page.map[at];
  const last = page.map[at + needle.length - 1];
  if (first === undefined || last === undefined) return { drop: 'not_on_page' };
  const lastPoint = page.text.codePointAt(last) ?? 0;
  const span = page.text.slice(first, last + (lastPoint > 0xffff ? 2 : 1)).trim();
  if (hasControl(span)) return { drop: 'not_on_page' };
  const length = Array.from(span).length;
  if (length < QUOTE_MIN) return { drop: 'too_short' };
  if (length > QUOTE_MAX) return { drop: 'too_long' };
  return { span };
}

/**
 * The grounded quotes of one page's findings, at most one per issue (the first that grounds), each
 * the page's own span; `drops` counts the others by reason.
 */
export function groundOwnWordsCounted(
  pageText: string,
  found: readonly { issue: string; quote: string }[],
  issueIds: ReadonlySet<string>,
): { quotes: GroundedQuote[]; drops: GroundDrops } {
  const { key, map } = tightKeyWithMap(pageText);
  const page: Keyed = { text: pageText, key, map };
  const drops = emptyGroundDrops();
  const quotes: GroundedQuote[] = [];
  const kept = new Set<string>();
  for (const item of found) {
    if (!issueIds.has(item.issue)) {
      drops.not_an_issue += 1;
      continue;
    }
    if (kept.has(item.issue)) continue;
    const result = spanOf(page, item.quote);
    if ('drop' in result) {
      drops[result.drop] += 1;
      continue;
    }
    kept.add(item.issue);
    quotes.push({ issueId: item.issue, quote: result.span });
  }
  return { quotes, drops };
}

/** groundOwnWordsCounted's quotes. */
export function groundOwnWords(
  pageText: string,
  found: readonly { issue: string; quote: string }[],
  issueIds: ReadonlySet<string>,
): GroundedQuote[] {
  return groundOwnWordsCounted(pageText, found, issueIds).quotes;
}
