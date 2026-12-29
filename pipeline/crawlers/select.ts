// Page selection without a model (PIPE-page-selection steps 3, 4 and 6; D-285 rule 3).
import type { FetchedPage } from './discover.ts';
import { HOST_PARSERS, parserFor } from './parsers/index.ts';
import type { HostParser } from './parsers/index.ts';

/**
 * D-285 rule 3 (PIPE-page-selection step 3): pay, meeting schedules, benefits, vacancies, rosters,
 * filing and the notices of an election. Global: count matches with `String.prototype.match`,
 * never with `test`.
 */
export const KEYWORD_RULE =
  /salary|compensation|stipend|per meeting|regular meeting|meeting schedule|meeting calendar|benefits|vacanc|roster|elected officials|council members|board members|commissioners|trustees|filing|candidate|clerk|sample ballot|notice of election|qualified candidates|certified candidates|caucus|spring election results/gi;
/**
 * A page about filing, candidates, a sample ballot, a notice of election, a town/village caucus
 * or spring election results is a clerk-notice page (PIPE-deadline-notices step 2): contest refs
 * and the candidate field apply.
 */
export const NOTICE_RULE =
  /filing|candidate|sample ballot|notice of election|qualified candidates|certified candidates|caucus|spring election results/i;
/** A page that lists the members of a body is a roster page, when no notice word matches. */
export const ROSTER_RULE =
  /roster|elected officials|council members|board members|commissioners|trustees/i;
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

/** Common governing-body roster paths not already matched by ROSTER_RULE verbatim. */
const ROSTER_BODY_PATH_RULE =
  /\b(?:board of education|school board|board of trustees|township board|board of supervisors|board of selectmen|select board|selectboard|governing body|aldermen|alderpersons|councilors|councillors|mayor and council)\b/i;

/** Non-roster path/title words that must not be promoted as roster pages by ROSTER_BODY_PATH_RULE. */
const NON_ROSTER_PAGE_RULE =
  /\b(?:agendas?|minutes|meeting schedule|meeting calendar|policies|policy|bylaws|budget|news|events?|calendar|forms?|permits?|jobs?|careers?|employment|staff directory|planning|zoning|advisory|archives?|history|former|past)\b/i;

/** The URL's path and query, percent-decoded, with `+`, `-`, and `_` normalised as spaces. */
export function decodedPathAndQuery(url: string): string {
  try {
    const parsed = new URL(url);
    return (
      decodePart(parsed.pathname).replace(/[-_]+/g, ' ') +
      decodePart(parsed.search.replaceAll('+', ' ')).replace(/[-_]+/g, ' ')
    );
  } catch {
    return '';
  }
}

function matchesRosterBodyPath(page: PageWords): boolean {
  const fields = [decodedPathAndQuery(page.url), page.anchor, page.title ?? ''];
  return (
    fields.some((field) => ROSTER_BODY_PATH_RULE.test(field)) &&
    !fields.some((field) => NON_ROSTER_PAGE_RULE.test(field))
  );
}

/** Matches in the decoded URL path and query, plus the anchor, plus the title. */
export function pageScore(page: {
  readonly url: string;
  readonly anchor: string;
  readonly title: string | null;
}): number {
  const base =
    keywordMatches(decodedPathAndQuery(page.url)) +
    keywordMatches(page.anchor) +
    keywordMatches(page.title ?? '');
  return base > 0 ? base : matchesRosterBodyPath(page) ? 1 : 0;
}

type PageWords = { readonly url: string; readonly anchor: string; readonly title: string | null };

function matchesAny(rule: RegExp, page: PageWords): boolean {
  return (
    rule.test(decodedPathAndQuery(page.url)) ||
    rule.test(page.anchor) ||
    rule.test(page.title ?? '')
  );
}

/** True when NOTICE_RULE matches the decoded URL path, the anchor or the title. */
export function isNoticePage(page: PageWords): boolean {
  return matchesAny(NOTICE_RULE, page);
}

/** True when ROSTER_RULE (or a governing-body roster path) matches the decoded URL path, the anchor or the title, and NOTICE_RULE does not. */
export function isRosterPage(page: PageWords): boolean {
  return !isNoticePage(page) && (matchesAny(ROSTER_RULE, page) || matchesRosterBodyPath(page));
}

/** The kind of page a site's selection keeps. */
export type SelectedKind = 'site' | 'notice' | 'roster';

/** The page-index reason prefix of each selected kind; the score follows the colon. */
const REASON_PREFIX: Readonly<Record<SelectedKind, string>> = {
  site: 'keyword',
  notice: 'notice',
  roster: 'roster',
};

/** The kinds of page stage 6 extracts (`UnitRowSchema.page_kind`). */
export type ExtractPageKind = 'site' | 'notice' | 'calendar' | 'roster';

/**
 * The page kind of a page-index reason: `keyword:<score>` a site page, `notice:<score>` a notice
 * page, `roster:<score>` a site's roster page, `calendar_page` a template calendar page and
 * `roster_url` the template's statewide roster; null for any other reason.
 */
export function pageKindOf(reason: string): ExtractPageKind | null {
  if (reason.startsWith('keyword:')) return 'site';
  if (reason.startsWith('notice:')) return 'notice';
  if (reason.startsWith('roster:')) return 'roster';
  if (reason === 'calendar_page') return 'calendar';
  if (reason === 'roster_url') return 'roster';
  return null;
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type SelectedPage = {
  readonly page: FetchedPage;
  readonly score: number;
  readonly notice: boolean;
  readonly kind: SelectedKind;
  /** The page-index reason: `keyword:<score>`, `notice:<score>` or `roster:<score>`. */
  readonly reason: string;
};

function selected(page: FetchedPage): SelectedPage {
  const score = pageScore(page);
  const notice = isNoticePage(page);
  const kind: SelectedKind = notice ? 'notice' : isRosterPage(page) ? 'roster' : 'site';
  return { page, score, notice, kind, reason: `${REASON_PREFIX[kind]}:${String(score)}` };
}

/**
 * Pages answered `ok` or `not_modified` that score at least 1, by score descending, then shorter
 * URL, then URL; the first six. A page about filing, candidates or an election's notice is a
 * notice page; one that lists a body's members, and is no notice page, a roster page.
 */
export function selectPages(pages: readonly FetchedPage[]): readonly SelectedPage[] {
  return pages
    .filter((page) => page.result.kind === 'ok' || page.result.kind === 'not_modified')
    .map(selected)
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
