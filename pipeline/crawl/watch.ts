// The watch list of one site and when its discovery runs (PIPE-page-selection, D-945 items 1 and
// 2): discovery once a week per site, a list of at most 12 pages, checked daily oldest first.
import { registrableDomain } from '../crawlers/discover.ts';
import type { FetchedPage } from '../crawlers/discover.ts';
import { decodedPathAndQuery, selectPages } from '../crawlers/select.ts';
import type { CrawlCategory, WatchedPageKind } from './change-events.ts';
import { WATCH_LIST_CAP } from './sizing.ts';

/** PIPE-page-selection: minutes or agenda pages kept on a watch list. */
export const MINUTES_PAGES_CAP = 2;
/** A minutes or agenda page by its path, anchor or title (D-945 item 1). */
export const MINUTES_RULE = /\bminutes\b|\bagendas?\b/i;

const MINUTES_ONLY = /\bminutes\b/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The fields of a crawl inventory site (`CrawlSiteSchema`) that its watch list reads. */
export type WatchSite = {
  readonly site_key: string;
  readonly state: string;
  readonly category: CrawlCategory;
  readonly site: string;
  readonly host: string;
  readonly pages: readonly { readonly url: string; readonly page_kind: WatchedPageKind }[];
};

export type WatchedPage = { readonly url: string; readonly page_kind: WatchedPageKind };

/** The state's template pages: its `calendar_pages` and its statewide `roster_url`. */
export type TemplatePages = {
  readonly calendarPages: readonly string[];
  readonly rosterUrl: string | null;
};

function hostDomain(url: string): string | null {
  try {
    return registrableDomain(new URL(url).hostname);
  } catch {
    return null;
  }
}

function answered(page: FetchedPage): boolean {
  return page.result.kind === 'ok' || page.result.kind === 'not_modified';
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when the page's decoded path and query, anchor or title names minutes or agendas. */
function minutesKind(page: FetchedPage): 'minutes' | 'agenda' | null {
  const fields = [decodedPathAndQuery(page.url), page.anchor, page.title ?? ''];
  if (!fields.some((field) => MINUTES_RULE.test(field))) {
    return null;
  }
  return fields.some((field) => MINUTES_ONLY.test(field)) ? 'minutes' : 'agenda';
}

/**
 * The site's watch list, at most 12 pages, each URL once, in this order: the home page; the
 * template's calendar and roster pages that are on the site's registrable domain; the registry's
 * named pages; up to two discovered minutes or agenda pages (shorter URL first); then the pages
 * `selectPages` ranks, a filing or candidate page as `notice`.
 */
export function buildWatchList(
  site: WatchSite,
  discovered: readonly FetchedPage[],
  template: TemplatePages,
): WatchedPage[] {
  const list: WatchedPage[] = [];
  const seen = new Set<string>();
  const add = (url: string, pageKind: WatchedPageKind): void => {
    if (list.length < WATCH_LIST_CAP && !seen.has(url)) {
      seen.add(url);
      list.push({ url, page_kind: pageKind });
    }
  };

  add(site.site, 'site');
  const domain = registrableDomain(site.host);
  for (const url of template.calendarPages) {
    if (hostDomain(url) === domain) {
      add(url, 'calendar');
    }
  }
  if (template.rosterUrl !== null && hostDomain(template.rosterUrl) === domain) {
    add(template.rosterUrl, 'roster');
  }
  for (const page of site.pages) {
    add(page.url, page.page_kind);
  }
  const minutes = discovered
    .filter(answered)
    .map((page) => ({ page, kind: minutesKind(page) }))
    .filter(
      (entry): entry is { page: FetchedPage; kind: 'minutes' | 'agenda' } => entry.kind !== null,
    )
    .filter((entry) => !seen.has(entry.page.url))
    .sort((a, b) => a.page.url.length - b.page.url.length || byString(a.page.url, b.page.url))
    .slice(0, MINUTES_PAGES_CAP);
  for (const entry of minutes) {
    add(entry.page.url, entry.kind);
  }
  for (const entry of selectPages(discovered)) {
    add(entry.page.url, entry.notice ? 'notice' : 'site');
  }
  return list;
}

/** FNV-1a, 32 bits, over the UTF-8 bytes of `s`. */
export function fnv1a32(s: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(s)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** The UTC weekday of a `YYYY-MM-DD` day, Monday 0 to Sunday 6. */
export function utcWeekday(today: string): number {
  const at = new Date(`${today}T00:00:00.000Z`);
  if (!DAY.test(today) || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== today) {
    throw new RangeError('not a valid day');
  }
  return (at.getUTCDay() + 6) % 7;
}

/**
 * True on the site's discovery day: the key's FNV-1a hash modulo 7 equals the UTC weekday (Monday
 * 0), so each site is discovered once a week; and on any day while the site has no watch list.
 */
export function discoveryDue(siteKey: string, today: string, hasWatchList = true): boolean {
  const weekday = utcWeekday(today);
  return !hasWatchList || fnv1a32(siteKey) % 7 === weekday;
}

/** The pages by `checked_at`, never checked first, then the oldest; URL breaks a tie. */
export function pageOrder<T extends { readonly url: string; readonly checked_at: string | null }>(
  pages: readonly T[],
): T[] {
  return [...pages].sort((a, b) => {
    if (a.checked_at !== b.checked_at) {
      if (a.checked_at === null) {
        return -1;
      }
      if (b.checked_at === null) {
        return 1;
      }
      return byString(a.checked_at, b.checked_at);
    }
    return byString(a.url, b.url);
  });
}
