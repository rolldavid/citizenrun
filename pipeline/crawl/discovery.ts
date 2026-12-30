// The daily crawl's weekly discovery of a site (PIPE-page-selection steps 1 to 4, PIPE-bucket-layout;
// D-331, D-945 item 2). It walks a site as stage 6's discovery does (the home page, keyword links
// to depth 2, then other depth-1 links, at most 30 requests), with two differences: it stays within
// the site's bounds (`bounds.ts`: the site's host and registrable domain and the hosts the
// inventory lists for it, never a sign-in page, redirects included), and it keeps no body in the
// bucket. A page's body stays in memory for the run while the page may join the watch list; a page
// discovery only walks through keeps its hash, validators, title and links in the discovery index,
// so the next week's walk can ask for it conditionally and reuse its links on a `304`.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { Hex64Schema, IsoInstantSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  MAX_FETCHES_PER_JURISDICTION,
  looksLikePdf,
  pageTitle,
  refusalOf,
} from '../crawlers/discover.ts';
import type { FetchedPage, Link, StopReason } from '../crawlers/discover.ts';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { decodedPathAndQuery, pageScore } from '../crawlers/select.ts';
import { BucketKeyError } from '../lib/bucket.ts';
import { PAGE_MAX_BYTES } from '../lib/fetch/fetcher.ts';
import { RECORD_HOST_CLASSES } from '../lib/fetch/hosts.ts';
import type { FetchRequest, FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { inBounds, isSignInUrl, siteBounds, withHost } from './bounds.ts';
import type { SiteBounds } from './bounds.ts';
export {
  buildCivicSitemapUrl,
  buildEgovDocumentSearchUrls,
  buildWpMediaSearchUrls,
  discoverCandidateMediaFiles,
  parseCivicSitemapCandidatePages,
  parseEgovDocumentIndexFiles,
  parseWpMediaCandidateFiles,
} from '../filings/media-finder.ts';
export type {
  DiscoveredCandidateFile,
  MediaDiscoveryResult,
  MediaDiscoverySource,
} from '../filings/media-finder.ts';

/**
 * Whether discovery may ask for `url`: a host the pipeline reads only in another fetch class
 * (RECORD_HOST_CLASSES) is never walked as a crawl page, nor reached through a redirect.
 */
function crawlable(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const cls = RECORD_HOST_CLASSES[host];
  return cls === undefined || cls === 'crawl';
}

/** Links kept in the discovery index for one page, in the page's order. */
export const DISCOVERY_LINKS_MAX = 300;
const ANCHOR_MAX = 300;
const TITLE_MAX = 300;
const VALIDATOR_MAX = 1000;
const SHARD_PART = /^[A-Z]{2}-(0|[1-9][0-9]{0,2})$/;
const MINUTES_OR_AGENDA = /\bminutes\b|\bagendas?\b/i;
const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/i;
const PDF_TYPE = /^application\/pdf\b/i;
const DROPPED_SCHEMES: ReadonlySet<string> = new Set(['mailto:', 'tel:', 'javascript:', 'data:']);

export const DiscoveredLinkSchema = z.strictObject({
  url: SafeUrlSchema,
  anchor: z.string().max(ANCHOR_MAX),
});

/** One row of `pipeline-state/crawl/discovery/<shard key>.ndjson.gz` (PIPE-bucket-layout). */
export const DiscoveredPageSchema = z.strictObject({
  url: SafeUrlSchema,
  site_key: z.string().min(1),
  kind: z.enum(['html', 'pdf']),
  /** SHA-256 of the body last answered; the body itself is not kept. */
  sha256: Hex64Schema,
  etag: z.string().max(VALIDATOR_MAX).nullable(),
  last_modified: z.string().max(VALIDATOR_MAX).nullable(),
  title: z.string().max(TITLE_MAX).nullable(),
  /** The page's in-bounds links, for a page whose links the walk follows; null for any other. */
  links: z.array(DiscoveredLinkSchema).max(DISCOVERY_LINKS_MAX).nullable(),
  checked_at: IsoInstantSchema,
});
export type DiscoveredPage = z.infer<typeof DiscoveredPageSchema>;

/** `pipeline-state/crawl/discovery/<shard key>.ndjson.gz` (PIPE-bucket-layout). */
export function crawlDiscoveryKey(shardKey: string): string {
  if (!SHARD_PART.test(shardKey)) {
    throw new BucketKeyError('not a valid shard key');
  }
  return `pipeline-state/crawl/discovery/${shardKey}.ndjson.gz`;
}

/** A body read into memory, never written to the bucket. */
export type Body = { readonly bytes: Uint8Array; readonly contentType: string | null };

/** A request's result and, for an `ok` answer, its body. */
export type InMemory = { readonly result: FetchResult; readonly body: Body | null };

/**
 * One request through the fetcher's `stream`, which applies every rule of the crawl policy
 * (D-331) and stores nothing: an `ok` result carries the body's SHA-256 and no cache key.
 */
export async function fetchInMemory(ctx: RunContext, req: FetchRequest): Promise<InMemory> {
  let read: {
    bytes: Uint8Array;
    contentType: string | null;
    etag: string | null;
    last: string | null;
  } | null = null;
  const streamed = await ctx.fetcher.stream(
    { ...req, maxBytes: req.maxBytes ?? PAGE_MAX_BYTES },
    async (body, meta) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body) {
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
      read = {
        bytes: new Uint8Array(Buffer.concat(chunks)),
        contentType: meta.contentType,
        etag: meta.etag,
        last: meta.lastModified,
      };
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') return { result: streamed, body: null };
  const got = read as {
    bytes: Uint8Array;
    contentType: string | null;
    etag: string | null;
    last: string | null;
  } | null;
  if (got === null || streamed.aborted) {
    return { result: { kind: 'error', status: streamed.status, reason: 'network' }, body: null };
  }
  return {
    result: {
      kind: 'ok',
      finalUrl: streamed.finalUrl,
      status: streamed.status,
      contentType: got.contentType,
      etag: got.etag,
      lastModified: got.last,
      sha256: createHash('sha256').update(got.bytes).digest('hex'),
      bytes: got.bytes.byteLength,
      cacheKey: '', // read into memory: no body is kept in the bucket
    },
    body: { bytes: got.bytes, contentType: got.contentType },
  };
}

/** `https:` in place of `http:`, without the fragment; null for any other scheme or an unsafe URL. */
function normaliseLink(href: string, base: string): string | null {
  let url: URL;
  try {
    url = new URL(href.trim(), base);
  } catch {
    return null;
  }
  if (DROPPED_SCHEMES.has(url.protocol)) return null;
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:') return null;
  url.hash = '';
  const out = url.href;
  return SafeUrlSchema.safeParse(out).success ? out : null;
}

/**
 * Every `a[href]` of the page within the site's bounds and not a sign-in page, `http` written as
 * `https`, without its fragment; anchor text on one line, at most 300 characters; unique by URL,
 * the first anchor kept.
 */
export function boundedLinks(html: string, pageUrl: string, bounds: SiteBounds): Link[] {
  const $ = load(html);
  const seen = new Set<string>();
  const links: Link[] = [];
  $('a[href]').each((_, element) => {
    const href = $(element).attr('href');
    if (href === undefined) return;
    const url = normaliseLink(href, pageUrl);
    if (url === null || seen.has(url) || !inBounds(url, bounds)) return;
    seen.add(url);
    links.push({ url, anchor: $(element).text().replace(/\s+/g, ' ').trim().slice(0, ANCHOR_MAX) });
  });
  return links;
}

function kindOfType(contentType: string | null): 'html' | 'pdf' | null {
  if (contentType === null) return null;
  const type = contentType.trim();
  return HTML_TYPE.test(type) ? 'html' : PDF_TYPE.test(type) ? 'pdf' : null;
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type Candidate = Link & { readonly score: number };

function scored(links: readonly Link[]): Candidate[] {
  return links.map((link) => ({ ...link, score: pageScore({ ...link, title: null }) }));
}

function byRank(a: Candidate, b: Candidate): number {
  return b.score - a.score || a.url.length - b.url.length || byString(a.url, b.url);
}

/** True when the page may join a watch list: a keyword page, a minutes or agenda page. */
function mayBeWatched(page: { url: string; anchor: string; title: string | null }): boolean {
  return (
    pageScore(page) > 0 ||
    [decodedPathAndQuery(page.url), page.anchor, page.title ?? ''].some((field) =>
      MINUTES_OR_AGENDA.test(field),
    )
  );
}

export type DiscoverySite = {
  readonly site_key: string;
  readonly site: string;
  readonly state: string;
  readonly host: string;
  readonly pages: readonly { readonly url: string }[];
  readonly template_pages?: readonly { readonly url: string }[] | undefined;
};

export type DiscoveryInput = {
  readonly site: DiscoverySite;
  /** The site's rows of the discovery index, by URL. */
  readonly previous: ReadonlyMap<string, DiscoveredPage>;
  /** URLs on a watch list now: asked for without validators, so their answer serves their check. */
  readonly watched: ReadonlySet<string>;
  /** The time the rows are stamped with. */
  readonly now: string;
};

export type DiscoveryOutcome = {
  /** The pages walked, as stage 6's discovery returns them; no page has a body key. */
  readonly pages: readonly FetchedPage[];
  /** The bodies of the home page and of each page that may join the watch list, by URL. */
  readonly bodies: ReadonlyMap<string, Body>;
  /** The site's new rows of the discovery index, by URL. */
  readonly rows: ReadonlyMap<string, DiscoveredPage>;
  readonly requests: number;
  readonly stopped: StopReason | null;
};

/** An inner page ends the walk only for a block, a challenge or the host's cap. */
function innerStop(refusal: StopReason): StopReason | null {
  return refusal === 'blocked' || refusal === 'deferred' ? refusal : null;
}

/**
 * The site's walk (PIPE-page-selection steps 1 and 2) within its bounds, every request through the
 * fetcher's `stream`. The home page may land on another host (its redirect may not be a sign-in
 * page); that host joins the bounds. Every later request follows only in-bounds redirects.
 */
export async function discoverWithin(
  ctx: RunContext,
  input: DiscoveryInput,
): Promise<DiscoveryOutcome> {
  const { site, previous, watched } = input;
  let bounds = siteBounds(site);
  const pages: FetchedPage[] = [];
  const bodies = new Map<string, Body>();
  const rows = new Map<string, DiscoveredPage>();
  let requests = 0;

  type Visit = { readonly stop: StopReason | null; readonly links: readonly Link[] };
  const visit = async (link: Link, depth: 0 | 1 | 2, needLinks: boolean): Promise<Visit> => {
    if (!crawlable(link.url)) return { stop: null, links: [] };
    requests += 1;
    const prev = previous.get(link.url);
    const conditional =
      prev !== undefined &&
      !watched.has(link.url) &&
      (prev.etag !== null || prev.last_modified !== null) &&
      (!needLinks || prev.links !== null)
        ? { etag: prev.etag, lastModified: prev.last_modified }
        : undefined;
    const follow =
      depth === 0
        ? (url: string): boolean => !isSignInUrl(url) && crawlable(url)
        : (url: string): boolean => inBounds(url, bounds) && crawlable(url);
    const { result, body } = await fetchInMemory(ctx, {
      url: link.url,
      class: 'crawl',
      state: site.state,
      followRedirect: follow,
      ...(conditional === undefined ? {} : { conditional }),
    });
    const base = { url: link.url, depth, anchor: link.anchor };
    if (result.kind === 'ok') {
      const kind = kindOfType(result.contentType);
      if (kind === null || body === null) return { stop: null, links: [] };
      if (depth === 0) bounds = withHost(bounds, new URL(result.finalUrl).hostname);
      const html = kind === 'html' ? decodeHtml(body.bytes, body.contentType) : null;
      const title = html === null ? null : (pageTitle(html)?.slice(0, TITLE_MAX) ?? null);
      const links = html === null ? [] : boundedLinks(html, result.finalUrl, bounds);
      pages.push({
        ...base,
        kind,
        title,
        result,
        bodyKey: null,
        rawSha256: result.sha256,
        etag: result.etag,
        lastModified: result.lastModified,
      });
      if (depth === 0 || watched.has(link.url) || mayBeWatched({ ...base, title })) {
        bodies.set(link.url, body);
      }
      rows.set(link.url, {
        url: link.url,
        site_key: site.site_key,
        kind,
        sha256: result.sha256,
        etag: result.etag === null ? null : result.etag.slice(0, VALIDATOR_MAX),
        last_modified:
          result.lastModified === null ? null : result.lastModified.slice(0, VALIDATOR_MAX),
        title,
        links: needLinks && html !== null ? links.slice(0, DISCOVERY_LINKS_MAX) : null,
        checked_at: input.now,
      });
      return { stop: null, links };
    }
    if (result.kind === 'not_modified' && prev !== undefined) {
      pages.push({
        ...base,
        kind: prev.kind,
        title: prev.title,
        result,
        bodyKey: null,
        rawSha256: prev.sha256,
        etag: prev.etag,
        lastModified: prev.last_modified,
      });
      rows.set(link.url, { ...prev, checked_at: input.now });
      return { stop: null, links: prev.links ?? [] };
    }
    const refusal = refusalOf(result);
    const stop = refusal === null ? null : depth === 0 ? refusal : innerStop(refusal);
    if (stop === null) {
      pages.push({
        ...base,
        kind: prev?.kind ?? (looksLikePdf(link.url) ? 'pdf' : 'html'),
        title: null,
        result,
        bodyKey: null,
        rawSha256: null,
        etag: null,
        lastModified: null,
      });
    }
    return { stop, links: [] };
  };

  const empty = (stopped: StopReason): DiscoveryOutcome => ({
    pages: [],
    bodies: new Map(),
    rows: new Map(),
    requests,
    stopped,
  });
  const done = (): DiscoveryOutcome => ({ pages, bodies, rows, requests, stopped: null });

  const home = await visit({ url: site.site, anchor: '' }, 0, true);
  if (home.stop !== null) return empty(home.stop);
  const seen = new Set<string>([site.site]);
  const homeResult = pages[0]?.result;
  if (homeResult !== undefined && homeResult.kind === 'ok') seen.add(homeResult.finalUrl);
  const depth1 = scored(home.links).filter((link) => !seen.has(link.url));
  for (const link of depth1) seen.add(link.url);
  const matching = depth1.filter((link) => link.score > 0).sort(byRank);
  const depth2Found: Link[] = [];
  for (const link of matching) {
    if (requests >= MAX_FETCHES_PER_JURISDICTION) return done();
    const visited = await visit(link, 1, true);
    if (visited.stop !== null) return empty(visited.stop);
    depth2Found.push(...visited.links);
  }
  const depth2: Candidate[] = [];
  for (const link of scored(depth2Found)) {
    if (link.score > 0 && !seen.has(link.url)) {
      seen.add(link.url);
      depth2.push(link);
    }
  }
  for (const link of depth2.sort(byRank)) {
    if (requests >= MAX_FETCHES_PER_JURISDICTION) return done();
    const visited = await visit(link, 2, false);
    if (visited.stop !== null) return empty(visited.stop);
  }
  const rest = depth1
    .filter((link) => link.score === 0 && !looksLikePdf(link.url))
    .sort((a, b) => a.url.length - b.url.length || byString(a.url, b.url));
  for (const link of rest) {
    if (requests >= MAX_FETCHES_PER_JURISDICTION) break;
    const visited = await visit(link, 1, false);
    if (visited.stop !== null) return empty(visited.stop);
  }
  return done();
}
