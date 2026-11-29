// Page selection without a model (PIPE-page-selection steps 3, 4 and 6; D-285 rule 3).
import type { FetchedPage } from './discover.ts';
import { HOST_PARSERS, parserFor } from './parsers/index.ts';
import type { HostParser } from './parsers/index.ts';

/** D-285 rule 3. Global: count matches with `String.prototype.match`, never with `test`. */
export const KEYWORD_RULE =
  /salary|compensation|stipend|per meeting|regular meeting|filing|candidate|clerk/gi;
/** A page about filing or candidates is a clerk-notice page (PIPE-deadline-notices step 2). */
export const NOTICE_RULE = /filing|candidate/i;
/** P8-40. */
export const MAX_SELECTED_PER_JURISDICTION = 6;

/** The number of matches of KEYWORD_RULE in `s`. */
export function keywordMatches(s: string): number {
  return s.match(KEYWORD_RULE)?.length ?? 0;
}

function decodePart(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The URL's path and query, percent-decoded, with a `+` in the query read as a space. */
export function decodedPathAndQuery(url: string): string {
  try {
    const parsed = new URL(url);
    return decodePart(parsed.pathname) + decodePart(parsed.search.replaceAll('+', ' '));
  } catch {
    return '';
  }
}

/** Matches in the decoded URL path and query, plus the anchor, plus the title. */
export function pageScore(page: {
  readonly url: string;
  readonly anchor: string;
  readonly title: string | null;
}): number {
  return (
    keywordMatches(decodedPathAndQuery(page.url)) +
    keywordMatches(page.anchor) +
    keywordMatches(page.title ?? '')
  );
}

/** True when NOTICE_RULE matches the decoded URL path, the anchor or the title. */
export function isNoticePage(page: {
  readonly url: string;
  readonly anchor: string;
  readonly title: string | null;
}): boolean {
  return (
    NOTICE_RULE.test(decodedPathAndQuery(page.url)) ||
    NOTICE_RULE.test(page.anchor) ||
    NOTICE_RULE.test(page.title ?? '')
  );
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Pages answered `ok` or `not_modified` that score at least 1, by score descending, then shorter
 * URL, then URL; the first six. A page about filing or candidates is a notice page.
 */
export function selectPages(
  pages: readonly FetchedPage[],
): readonly { readonly page: FetchedPage; readonly score: number; readonly notice: boolean }[] {
  return pages
    .filter((page) => page.result.kind === 'ok' || page.result.kind === 'not_modified')
    .map((page) => ({ page, score: pageScore(page), notice: isNoticePage(page) }))
    .filter((entry) => entry.score >= 1)
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.page.url.length - b.page.url.length ||
        byString(a.page.url, b.page.url),
    )
    .slice(0, MAX_SELECTED_PER_JURISDICTION);
}

/** Splits pages into those for the AI and those whose host has a code parser. */
export function splitByParser<T extends { readonly url: string }>(
  pages: readonly T[],
  parsers: ReadonlyMap<string, HostParser> = HOST_PARSERS,
): { readonly ai: readonly T[]; readonly parsed: readonly T[] } {
  const ai: T[] = [];
  const parsed: T[] = [];
  for (const page of pages) {
    (parserFor(new URL(page.url).hostname, parsers) === null ? ai : parsed).push(page);
  }
  return { ai, parsed };
}
