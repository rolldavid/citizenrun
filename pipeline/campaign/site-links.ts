// A campaign's own donate and volunteer links (PIPE-campaign-links source 3) and the check of
// every kept link. The home page is read through the fetcher (`crawl` class, so business hours
// apply) and only its anchors are read: a campaign's page may carry the candidate's phone or email,
// and no page text is kept beyond the fetcher's cache. An anchor is kept when its text or path
// names a donation or volunteering and its target is https on the campaign's registrable domain or
// on a platform of `data/campaign-platforms.yaml` that serves that kind of link.
import { load } from 'cheerio';
import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { registrableDomain } from '../crawlers/discover.ts';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { BucketKeyError } from '../lib/bucket.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchResult, Fetcher, StreamResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { platformOf } from './platforms.ts';
import type { Platform, PlatformKind } from './platforms.ts';

export const DONATE_PATTERN = /\b(donate|contribute|give|chip in)\b/i;
export const VOLUNTEER_PATTERN = /\b(volunteer|get involved|join (our|the) team)\b/i;

/** The most anchors of one page read; a campaign home page has far fewer. */
export const MAX_ANCHORS = 2000;
const ANCHOR_MAX = 300;

export type SiteLink = {
  readonly kind: PlatformKind;
  readonly url: string;
  /** The anchor's text on one line, at most 300 characters. */
  readonly anchor: string;
};

/** The path's words: each `/`, `-`, `_`, `.` and `+` read as a space. */
function pathWords(url: URL): string {
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // An undecodable path is read as written.
  }
  return path.replace(/[-_/.+]+/g, ' ');
}

/** The kinds an anchor names, by its text or its target's path. */
export function linkKinds(anchor: string, url: URL): PlatformKind[] {
  const text = `${anchor} ${pathWords(url)}`;
  const kinds: PlatformKind[] = [];
  if (DONATE_PATTERN.test(text)) {
    kinds.push('donate');
  }
  if (VOLUNTEER_PATTERN.test(text)) {
    kinds.push('volunteer');
  }
  return kinds;
}

/**
 * True when a link of `kind` may point at `url`: https, on the campaign's registrable domain, or on
 * a listed platform that serves `kind` (with no kind, any listed platform).
 */
export function allowedTarget(
  url: string,
  campaignDomain: string,
  platforms: readonly Platform[],
  kind?: PlatformKind,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }
  if (registrableDomain(parsed.hostname) === campaignDomain) {
    return true;
  }
  const platform = platformOf(parsed.hostname, platforms);
  return platform !== null && (kind === undefined || platform.kinds.includes(kind));
}

/** An anchor's href resolved against the page: https only, no fragment, a safe URL; else null. */
function resolveHref(href: string, pageUrl: string): URL | null {
  const raw = href.trim();
  if (/^(mailto|tel|sms|javascript|data):/i.test(raw)) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw, pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') {
    return null;
  }
  url.hash = '';
  return SafeUrlSchema.safeParse(url.href).success && !looksPersonal(url.href) ? url : null;
}

/**
 * Pure: the donate and volunteer links of a campaign page, one per kind and URL, in page order.
 * `campaignDomain` is the registrable domain of the website the filing names.
 */
export function siteLinks(
  html: string,
  pageUrl: string,
  campaignDomain: string,
  platforms: readonly Platform[],
): SiteLink[] {
  const $ = load(html);
  const out: SiteLink[] = [];
  const seen = new Set<string>();
  for (const element of $('a[href]').toArray().slice(0, MAX_ANCHORS)) {
    const url = resolveHref($(element).attr('href') ?? '', pageUrl);
    if (url === null) {
      continue;
    }
    const anchor = $(element).text().replace(/\s+/g, ' ').trim().slice(0, ANCHOR_MAX);
    for (const kind of linkKinds(anchor, url)) {
      const id = `${kind} ${url.href}`;
      if (seen.has(id) || !allowedTarget(url.href, campaignDomain, platforms, kind)) {
        continue;
      }
      seen.add(id);
      out.push({ kind, url: url.href, anchor });
    }
  }
  return out;
}

export type HomePage =
  | { readonly kind: 'page'; readonly html: string; readonly finalUrl: string }
  | { readonly kind: 'refused'; readonly reason: string };

function refusalReason(result: Exclude<FetchResult, { kind: 'ok' }>): string {
  switch (result.kind) {
    case 'disallowed':
      return `disallowed:${result.reason}`;
    case 'error':
      return `error:${result.reason}`;
    case 'challenge':
      return 'challenge';
    case 'not_modified':
      return 'not_modified';
  }
}

/**
 * The campaign's home page through the fetcher (`crawl` class, the state's business hours). A
 * redirect is followed only on the campaign's own registrable domain; an answer that is not HTML
 * gives no page.
 */
export async function readHomePage(
  ctx: RunContext,
  input: { readonly url: string; readonly state: string; readonly campaignDomain: string },
): Promise<HomePage> {
  let result: FetchResult;
  try {
    result = await ctx.fetcher.fetch({
      url: input.url,
      class: 'crawl',
      state: input.state,
      followRedirect: (next) => allowedTarget(next, input.campaignDomain, []),
    });
  } catch (error) {
    if (error instanceof ForbiddenHostError || error instanceof BucketKeyError) {
      return { kind: 'refused', reason: 'forbidden' };
    }
    throw error;
  }
  if (result.kind !== 'ok') {
    return { kind: 'refused', reason: refusalReason(result) };
  }
  if (!/html/i.test(result.contentType ?? '')) {
    return { kind: 'refused', reason: 'not_html' };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    return { kind: 'refused', reason: 'not_cached' };
  }
  return { kind: 'page', html: decodeHtml(bytes, result.contentType), finalUrl: result.finalUrl };
}

/** What robots.txt says of a URL, for the check only (D-982: it never refuses a request). */
export type RobotsReading = 'allowed' | 'disallowed' | 'absent' | 'unknown';
export type RobotsReader = (url: string) => Promise<RobotsReading>;

type RobotsCapable = Fetcher & {
  robotsFor(url: string): Promise<{ decision: 'allowed' | 'disallowed' | 'absent' }>;
};

function hasRobots(fetcher: Fetcher): fetcher is RobotsCapable {
  return typeof (fetcher as Partial<RobotsCapable>).robotsFor === 'function';
}

/** The run fetcher's robots reading, or `unknown` for a fetcher that cannot read robots.txt. */
export function robotsReaderOf(fetcher: Fetcher): RobotsReader {
  if (!hasRobots(fetcher)) {
    return () => Promise.resolve('unknown');
  }
  return async (url) => (await fetcher.robotsFor(url)).decision;
}

export type LinkCheck =
  | { readonly kind: 'reachable'; readonly status: number }
  | { readonly kind: 'unreachable'; readonly status: number }
  | { readonly kind: 'not_checked'; readonly reason: 'robots' | 'refused' | 'error' }
  | { readonly kind: 'dropped'; readonly reason: 'redirect' | 'not_https' };

/** HEAD's answer when a server does not take HEAD, so the check is made with GET. */
const HEAD_NOT_SUPPORTED: ReadonlySet<number> = new Set([405, 501]);

function checkOf(
  result: Exclude<StreamResult, { kind: 'streamed' }> | FetchResult,
): LinkCheck | 'retry_get' {
  switch (result.kind) {
    case 'ok':
      return result.status < 400
        ? { kind: 'reachable', status: result.status }
        : { kind: 'unreachable', status: result.status };
    case 'not_modified':
      return { kind: 'reachable', status: 304 };
    case 'challenge':
      return { kind: 'not_checked', reason: 'refused' };
    case 'disallowed':
      return result.reason === 'not_https'
        ? { kind: 'dropped', reason: 'not_https' }
        : { kind: 'not_checked', reason: 'refused' };
    case 'error':
      if (result.reason === 'redirect_refused') {
        return { kind: 'dropped', reason: 'redirect' };
      }
      if (result.reason === 'http_status' && result.status !== null) {
        if (HEAD_NOT_SUPPORTED.has(result.status)) {
          return 'retry_get';
        }
        return result.status >= 400
          ? { kind: 'unreachable', status: result.status }
          : { kind: 'reachable', status: result.status };
      }
      return { kind: 'not_checked', reason: 'error' };
  }
}

/**
 * One check of a kept link: one `HEAD`, else one `GET` whose body is never read, through the
 * fetcher, only when robots.txt allows the path (or has none). A redirect to a URL `allowRedirect`
 * refuses is never followed and drops the link; so does an https failure (7.1 rule 9).
 */
export async function checkLink(
  ctx: RunContext,
  robots: RobotsReader,
  input: {
    readonly url: string;
    readonly state: string;
    readonly allowRedirect: (url: string) => boolean;
  },
): Promise<LinkCheck> {
  try {
    const reading = await robots(input.url);
    if (reading !== 'allowed' && reading !== 'absent') {
      return { kind: 'not_checked', reason: 'robots' };
    }
    const head = await ctx.fetcher.fetch({
      url: input.url,
      class: 'crawl',
      method: 'HEAD',
      state: input.state,
      followRedirect: input.allowRedirect,
    });
    const first = checkOf(head);
    if (first !== 'retry_get') {
      return first;
    }
    const get = await ctx.fetcher.stream(
      { url: input.url, class: 'crawl', state: input.state, followRedirect: input.allowRedirect },
      () => Promise.resolve('abort'),
    );
    if (get.kind === 'streamed') {
      return get.status < 400
        ? { kind: 'reachable', status: get.status }
        : { kind: 'unreachable', status: get.status };
    }
    const second = checkOf(get);
    return second === 'retry_get' ? { kind: 'unreachable', status: 405 } : second;
  } catch (error) {
    if (error instanceof ForbiddenHostError) {
      return { kind: 'not_checked', reason: 'refused' };
    }
    if (error instanceof BucketKeyError) {
      return { kind: 'dropped', reason: 'redirect' };
    }
    throw error;
  }
}
