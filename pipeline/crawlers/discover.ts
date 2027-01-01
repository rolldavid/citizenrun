// Page discovery on a unit's validated website (PIPE-page-selection steps 1 and 2; P8-40): the home
// page, then same-domain links to depth 2, at most 30 requests a jurisdiction a run. Every request
// is a crawl-class call on the run's fetcher (D-331): no form is submitted and no cookie is sent.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { SafeUrlSchema } from '@citizenrun/shared';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import { isSignInHost } from '../crawl/bounds.ts';
import { BucketKeyError, bucketKeys } from '../lib/bucket.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { fetchAndHydrateNinjaTables, hasEmptyNinjaTable } from './parsers/bodies/ninja-tables.ts';
import { pageScore } from './select.ts';
import { decodeHtml } from './text-decode.ts';
import { SOURCE_IDS as WEBSITE_SOURCE_IDS } from './website-validate.ts';

/** The unit websites register entry the crawl reads its sites from. */
export const SOURCE_IDS = WEBSITE_SOURCE_IDS;

export const MAX_FETCHES_PER_JURISDICTION = 30; // PIPE-page-selection, P8-40
export const MAX_DEPTH = 2; // P8-40
const ANCHOR_MAX = 300;

/** The host with its first label removed when it has more than two labels. */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.');
  return labels.length > 2 ? labels.slice(1).join('.') : labels.join('.');
}

export type Link = { readonly url: string; readonly anchor: string };

const DROPPED_SCHEMES: ReadonlySet<string> = new Set(['mailto:', 'tel:', 'javascript:', 'data:']);

/** `https:` in place of `http:`, without the fragment; null for any other scheme or an unsafe URL. */
function normaliseLink(href: string, base: string): string | null {
  let url: URL;
  try {
    url = new URL(href.trim(), base);
  } catch {
    return null;
  }
  if (DROPPED_SCHEMES.has(url.protocol)) {
    return null;
  }
  if (url.protocol === 'http:') {
    url.protocol = 'https:';
  }
  if (url.protocol !== 'https:') {
    return null;
  }
  url.hash = '';
  const out = url.href;
  return SafeUrlSchema.safeParse(out).success ? out : null;
}

/**
 * True when the fetch layer can name the host: it keys each host's robots record by the host name
 * and refuses one its key rule does not admit (an underscore, an empty label), so such a link is
 * never followed.
 */
function nameableHost(host: string): boolean {
  try {
    bucketKeys.robots(host);
    return true;
  } catch (error) {
    if (error instanceof BucketKeyError) {
      return false;
    }
    throw error;
  }
}

/**
 * Every `a[href]` resolved against the page's URL, on the page's registrable domain, `http` written
 * as `https`, without its fragment; anchor text on one line, at most 300 characters; unique by URL,
 * the first anchor kept.
 */
export function extractLinks(html: string, pageUrl: string): readonly Link[] {
  const $ = load(html);
  const domain = registrableDomain(new URL(pageUrl).hostname);
  const seen = new Set<string>();
  const links: Link[] = [];
  $('a[href]').each((_, element) => {
    const href = $(element).attr('href');
    if (href === undefined) {
      return;
    }
    const url = normaliseLink(href, pageUrl);
    if (url === null || seen.has(url)) {
      return;
    }
    const host = new URL(url).hostname;
    if (registrableDomain(host) !== domain || isSignInHost(host) || !nameableHost(host)) {
      return;
    }
    seen.add(url);
    const anchor = $(element).text().replace(/\s+/g, ' ').trim().slice(0, ANCHOR_MAX);
    links.push({ url, anchor });
  });
  return links;
}

/** The page's `<title>` on one line, or null. */
export function pageTitle(html: string): string | null {
  const title = load(html)('title').first().text().replace(/\s+/g, ' ').trim();
  return title === '' ? null : title;
}

export type FetchedPage = {
  readonly url: string;
  readonly kind: 'html' | 'pdf';
  readonly depth: 0 | 1 | 2;
  readonly anchor: string;
  readonly title: string | null;
  readonly result: FetchResult;
  readonly bodyKey: string | null;
  readonly rawSha256: string | null;
  readonly etag: string | null;
  readonly lastModified: string | null;
};

/** Why a request ends its jurisdiction's crawl for the run (a home page refusal, a block, the cap). */
export type StopReason = 'blocked' | 'deferred' | 'unreachable';

const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/i;
const PDF_TYPE = /^application\/pdf\b/i;

function kindOfType(contentType: string | null): 'html' | 'pdf' | null {
  if (contentType === null) {
    return null;
  }
  const type = contentType.trim();
  return HTML_TYPE.test(type) ? 'html' : PDF_TYPE.test(type) ? 'pdf' : null;
}

/** True when the URL's path ends in `.pdf`. */
export function looksLikePdf(url: string): boolean {
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.pdf');
  } catch {
    return false;
  }
}

/** The cached raw body of a previous row: `cache/raw/<sha>.html` (or `.bin`), or `.pdf`. */
export async function rawBodyKey(
  bucket: DataBucket,
  rawSha256: string,
  kind: 'html' | 'pdf',
): Promise<string | null> {
  const extensions = kind === 'pdf' ? ['pdf'] : ['html', 'bin'];
  for (const extension of extensions) {
    const key = bucketKeys.rawCache(rawSha256, extension);
    if ((await bucket.head(key)) !== null) {
      return key;
    }
  }
  return null;
}

/** The refusal a result stands for, or null for a page that answered. */
export function refusalOf(result: FetchResult): StopReason | null {
  switch (result.kind) {
    case 'ok':
    case 'not_modified':
      return null;
    case 'challenge':
      return 'blocked';
    case 'error':
      return 'unreachable';
    case 'disallowed':
      switch (result.reason) {
        case 'blocked_host':
        case 'needs_browser':
        case 'local_only':
        case 'terms_unread':
          return 'blocked';
        case 'daily_cap':
        case 'retry_later':
        case 'host_cap':
          return 'deferred';
        case 'election_night':
        case 'election_night_pace':
        case 'not_https':
          return 'unreachable';
      }
  }
}

/** The page-index reason of a result that gave no page: `challenge`, `disallowed:<r>` or `error:<r>`. */
export function refusalReason(result: FetchResult): string {
  switch (result.kind) {
    case 'challenge':
      return 'challenge';
    case 'disallowed':
      return `disallowed:${result.reason}`;
    case 'error':
      return `error:${result.reason}`;
    case 'ok':
    case 'not_modified':
      return 'not_selected';
  }
}

/**
 * One crawl-class request with the previous row's conditional values. `page` is null only for an
 * `ok` answer that is not HTML or PDF (not a page); `html` is the body of an HTML page, from the
 * response or, on `not_modified`, from the previous body in the cache.
 */
export async function fetchPage(
  ctx: RunContext,
  req: {
    readonly url: string;
    readonly state: string;
    readonly depth: 0 | 1 | 2;
    readonly anchor: string;
    readonly schoolShell?: true;
  },
  previous: PageIndexRow | undefined,
): Promise<{ readonly page: FetchedPage | null; readonly html: string | null }> {
  const conditional =
    previous?.raw_sha256 != null && (previous.etag !== null || previous.last_modified !== null)
      ? { etag: previous.etag, lastModified: previous.last_modified }
      : undefined;
  // A host the register forbids or links only (D-331) is refused like a blocked host: the walk
  // stops there and the refusal is counted, never thrown out of the state's crawl.
  let result: FetchResult;
  try {
    result = await ctx.fetcher.fetch({
      url: req.url,
      class: 'crawl',
      state: req.state,
      ...(req.schoolShell
        ? { schoolShell: true as const }
        : conditional === undefined
          ? {}
          : { conditional }),
    });
  } catch (error) {
    if (error instanceof ForbiddenHostError) {
      result = { kind: 'disallowed', reason: 'blocked_host' };
    } else if (error instanceof BucketKeyError) {
      // A redirect to a host the fetch layer cannot name: the request is refused, not the crawl.
      result = { kind: 'error', status: null, reason: 'redirect_refused' };
    } else {
      throw error;
    }
  }
  const base = { url: req.url, depth: req.depth, anchor: req.anchor, result };
  if (result.kind === 'ok') {
    const kind = kindOfType(result.contentType);
    if (kind === null) {
      return { page: null, html: null };
    }
    const bytes = kind === 'html' ? await ctx.bucket.getBytes(result.cacheKey) : null;
    let html = bytes === null ? null : decodeHtml(bytes, result.contentType);
    let bodyKey = result.cacheKey;
    let rawSha256 = result.sha256;
    if (kind === 'html' && html !== null && hasEmptyNinjaTable(html)) {
      const hydrated = await fetchAndHydrateNinjaTables(ctx, html, result.finalUrl, req.state);
      if (hydrated.hydratedRows > 0) {
        const hydratedBytes = new TextEncoder().encode(hydrated.html);
        const hydratedSha = createHash('sha256').update(hydratedBytes).digest('hex');
        const hydratedKey = bucketKeys.rawCache(hydratedSha, 'html');
        await ctx.bucket.putBytes(hydratedKey, hydratedBytes, 'text/html; charset=utf-8');
        html = hydrated.html;
        bodyKey = hydratedKey;
        rawSha256 = hydratedSha;
      }
    }
    return {
      page: {
        ...base,
        kind,
        title: html === null ? null : pageTitle(html),
        bodyKey,
        rawSha256,
        etag: result.etag,
        lastModified: result.lastModified,
      },
      html,
    };
  }
  if (result.kind === 'not_modified' && previous?.raw_sha256 != null) {
    const bodyKey = await rawBodyKey(ctx.bucket, previous.raw_sha256, previous.kind);
    const bytes =
      bodyKey !== null && previous.kind === 'html' ? await ctx.bucket.getBytes(bodyKey) : null;
    // The cached body keeps the response's Content-Type, whose charset names the encoding.
    const contentType =
      bytes === null || bodyKey === null
        ? null
        : ((await ctx.bucket.head(bodyKey))?.contentType ?? null);
    const html = bytes === null ? null : decodeHtml(bytes, contentType);
    return {
      page: {
        ...base,
        kind: previous.kind,
        title: html === null ? null : pageTitle(html),
        bodyKey,
        rawSha256: previous.raw_sha256,
        etag: previous.etag,
        lastModified: previous.last_modified,
      },
      html,
    };
  }
  return {
    page: {
      ...base,
      kind: previous?.kind ?? (looksLikePdf(req.url) ? 'pdf' : 'html'),
      title: null,
      bodyKey: null,
      rawSha256: null,
      etag: null,
      lastModified: null,
    },
    html: null,
  };
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type Candidate = Link & { readonly score: number };

function scored(links: readonly Link[]): Candidate[] {
  return links.map((link) => ({ ...link, score: pageScore({ ...link, title: null }) }));
}

/** By score descending, then shorter URL, then URL. */
function byRank(a: Candidate, b: Candidate): number {
  return b.score - a.score || a.url.length - b.url.length || byString(a.url, b.url);
}

/**
 * The site's pages in PIPE-page-selection order, counting every request against the 30: the home
 * page; depth-1 links whose URL or anchor matches the keyword rule; matching depth-2 links found on
 * those pages; then the other depth-1 links, shortest URL first (their `<title>` may match). A PDF
 * is fetched only as a matching link. A refused home page, a block, a challenge or the host's daily
 * cap ends the jurisdiction (`stopped`); any other refusal of an inner page is recorded and the walk
 * goes on. If the budget expires mid-walk, keep the jurisdiction's previous selection intact:
 * a partial walk cannot establish the top pages.
 */
export async function discoverSite(
  ctx: RunContext,
  site: { readonly jurisdictionKey: string; readonly website: string; readonly state: string },
  previous: ReadonlyMap<string, PageIndexRow>,
  overBudget?: () => boolean,
): Promise<{
  readonly pages: readonly FetchedPage[];
  readonly requests: number;
  readonly stopped: StopReason | 'over_budget' | null;
}> {
  const pages: FetchedPage[] = [];
  let requests = 0;
  if (isSignInHost(new URL(site.website).hostname)) {
    return { pages: [], requests: 0, stopped: 'blocked' };
  }
  const visit = async (link: Link, depth: 0 | 1 | 2) => {
    if (overBudget?.()) {
      return { stop: 'over_budget' as const, html: null, finalUrl: link.url };
    }
    requests += 1;
    const fetched = await fetchPage(
      ctx,
      { url: link.url, state: site.state, depth, anchor: link.anchor },
      previous.get(link.url),
    );
    if (fetched.page === null) {
      return { stop: null, html: null, finalUrl: link.url };
    }
    const refusal = refusalOf(fetched.page.result);
    const stop = refusal === null ? null : depth === 0 ? refusal : innerStop(refusal);
    if (stop === null) {
      pages.push(fetched.page);
    }
    const result = fetched.page.result;
    const finalUrl =
      result.kind === 'ok' || result.kind === 'not_modified' ? result.finalUrl : link.url;
    return { stop, html: fetched.html, finalUrl };
  };

  const home = await visit({ url: site.website, anchor: '' }, 0);
  if (home.stop !== null) {
    return { pages: [], requests, stopped: home.stop };
  }
  const seen = new Set<string>([site.website, home.finalUrl]);
  const depth1 = scored(home.html === null ? [] : extractLinks(home.html, home.finalUrl)).filter(
    (link) => !seen.has(link.url),
  );
  for (const link of depth1) {
    seen.add(link.url);
  }
  const matching = depth1.filter((link) => link.score > 0).sort(byRank);
  const depth2Found: Link[] = [];
  for (const link of matching) {
    if (requests >= MAX_FETCHES_PER_JURISDICTION) {
      return { pages, requests, stopped: null };
    }
    const visited = await visit(link, 1);
    if (visited.stop !== null) {
      return { pages: [], requests, stopped: visited.stop };
    }
    if (visited.html !== null) {
      depth2Found.push(...extractLinks(visited.html, visited.finalUrl));
    }
  }
  const depth2: Candidate[] = [];
  for (const link of scored(depth2Found)) {
    if (link.score > 0 && !seen.has(link.url)) {
      seen.add(link.url);
      depth2.push(link);
    }
  }
  for (const link of depth2.sort(byRank)) {
    if (requests >= MAX_FETCHES_PER_JURISDICTION) {
      return { pages, requests, stopped: null };
    }
    const visited = await visit(link, 2);
    if (visited.stop !== null) {
      return { pages: [], requests, stopped: visited.stop };
    }
  }
  const rest = depth1
    .filter((link) => link.score === 0 && !looksLikePdf(link.url))
    .sort((a, b) => a.url.length - b.url.length || byString(a.url, b.url));
  for (const link of rest) {
    if (requests >= MAX_FETCHES_PER_JURISDICTION) {
      break;
    }
    const visited = await visit(link, 1);
    if (visited.stop !== null) {
      return { pages: [], requests, stopped: visited.stop };
    }
  }
  return { pages, requests, stopped: null };
}

/** An inner page ends the jurisdiction only for a block, a challenge or the host's cap. */
function innerStop(refusal: StopReason): StopReason | null {
  return refusal === 'blocked' || refusal === 'deferred' ? refusal : null;
}
