// Reads an official list for a crawl registry (D-945, D-331): one request through the pipeline's
// fetcher, the body kept in the cache as every fetch keeps it, and the list's text and links written
// to a local folder so the registry that cites the list is written from what the list says. It
// writes nothing else: no bucket object of its own, no log line with a URL, text or link.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import { IsoDateSchema, IsoInstantSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { decodeHtml, decodeText } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { ForbiddenHostError } from '../lib/fetch/fetcher.ts';
import type { FetchClass, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { CRAWL_CATEGORIES } from './registry-schema.ts';
import type { CrawlCategory } from './registry-schema.ts';

const ANCHOR_MAX = 300;
const LINKS_MAX = 20_000;
/** A list published as a file is read with the dataset class; a page with the crawl class (08 7.1). */
const FILE_EXTENSIONS = /\.(pdf|csv|txt|json|xlsx?|zip)$/i;
const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/i;
const PDF_TYPE = /^application\/pdf\b/i;
const TEXT_TYPE = /^(text\/(plain|csv)|application\/(json|csv))\b/i;
const LINK_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:']);

export const RegistryLinkSchema = z.strictObject({
  anchor: z.string().max(ANCHOR_MAX),
  url: z.string().min(1).max(2048),
});
export type RegistryLink = z.infer<typeof RegistryLinkSchema>;

/** The file written for one list read. */
export const RegistryListSchema = z.strictObject({
  category: z.enum(CRAWL_CATEGORIES),
  url: SafeUrlSchema,
  final_url: z.string().min(1).max(2048),
  read_on: IsoDateSchema,
  fetched_at: IsoInstantSchema,
  fetch_class: z.enum(['crawl', 'dataset']),
  status: z.int(),
  content_type: z.string().nullable(),
  raw_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  text: z.string(),
  links: z.array(RegistryLinkSchema).max(LINKS_MAX),
});
export type RegistryList = z.infer<typeof RegistryListSchema>;

/** Why no list was written: a crawl-policy refusal, a challenge, an error or an unreadable body. */
export type RegistryReadRefusal =
  | 'blocked_host'
  | 'forbidden_host'
  | 'daily_cap'
  | 'election_night'
  | 'not_https'
  | 'retry_later'
  | 'needs_browser'
  | 'local_only'
  | 'terms_unread'
  | 'host_cap'
  | 'challenge'
  | 'not_modified'
  | 'unsupported_type'
  | 'pdf_unreadable'
  | `error:${Extract<FetchResult, { kind: 'error' }>['reason']}`;

export type RegistryReadResult =
  | { readonly kind: 'read'; readonly list: RegistryList }
  | { readonly kind: 'refused'; readonly reason: RegistryReadRefusal };

/** `dataset` for a list published as a file (by its path's extension), else `crawl`. */
export function fetchClassFor(url: string): Extract<FetchClass, 'crawl' | 'dataset'> {
  return FILE_EXTENSIONS.test(new URL(url).pathname) ? 'dataset' : 'crawl';
}

/**
 * Every `a[href]` with an http or https target, resolved against the page's URL and without its
 * fragment, the anchor text on one line (at most 300 characters); unique by URL, the first anchor
 * kept. Links to any site are kept: an official list links the offices' own sites. A `mailto:` or
 * `tel:` link is never kept.
 */
export function listLinks(html: string, pageUrl: string): readonly RegistryLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const links: RegistryLink[] = [];
  $('a[href]').each((_, element) => {
    const href = $(element).attr('href');
    if (href === undefined || links.length >= LINKS_MAX) {
      return;
    }
    let url: URL;
    try {
      url = new URL(href.trim(), pageUrl);
    } catch {
      return;
    }
    if (!LINK_SCHEMES.has(url.protocol) || url.username !== '' || url.password !== '') {
      return;
    }
    url.hash = '';
    const target = url.href;
    if (seen.has(target) || target.length > 2048) {
      return;
    }
    seen.add(target);
    const anchor = $(element).text().replace(/\s+/g, ' ').trim().slice(0, ANCHOR_MAX);
    links.push({ anchor, url: target });
  });
  return links;
}

function refusalOfResult(result: Exclude<FetchResult, { kind: 'ok' }>): RegistryReadRefusal {
  switch (result.kind) {
    case 'disallowed':
      // The election-night pace (D-945) is an election-night refusal here.
      return result.reason === 'election_night_pace' ? 'election_night' : result.reason;
    case 'challenge':
      return 'challenge';
    case 'not_modified':
      return 'not_modified';
    case 'error':
      return `error:${result.reason}`;
  }
}

/**
 * Requests the list once through the fetcher (`crawl` class, or `dataset` for a file) and reads its
 * text and links from the cached body: HTML gives the main text and every link; a PDF its text
 * layer; a plain-text, CSV or JSON file its text. A refusal by the crawl policy, a challenge or an
 * error gives no list.
 */
export async function readRegistryList(
  deps: { readonly fetcher: Fetcher; readonly bucket: DataBucket; readonly now: Date },
  req: { readonly category: CrawlCategory; readonly url: string },
): Promise<RegistryReadResult> {
  const fetchClass = fetchClassFor(req.url);
  let result: FetchResult;
  try {
    result = await deps.fetcher.fetch({ url: req.url, class: fetchClass });
  } catch (error) {
    if (error instanceof ForbiddenHostError) {
      return { kind: 'refused', reason: 'forbidden_host' };
    }
    throw error;
  }
  if (result.kind !== 'ok') {
    return { kind: 'refused', reason: refusalOfResult(result) };
  }
  const bytes = await deps.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new Error('the fetched body is not in the cache');
  }
  const contentType = result.contentType?.trim() ?? '';
  let pageText: string;
  let links: readonly RegistryLink[] = [];
  if (HTML_TYPE.test(contentType)) {
    const html = decodeHtml(bytes, contentType);
    pageText = extractHtmlText(html);
    links = listLinks(html, result.finalUrl);
  } else if (PDF_TYPE.test(contentType)) {
    try {
      pageText = (await extractPdfText(bytes, result.finalUrl)).text;
    } catch (error) {
      if (error instanceof PdfUnreadable) {
        return { kind: 'refused', reason: 'pdf_unreadable' };
      }
      throw error;
    }
  } else if (TEXT_TYPE.test(contentType)) {
    pageText = decodeText(bytes, contentType).normalize('NFC');
  } else {
    return { kind: 'refused', reason: 'unsupported_type' };
  }
  const at = deps.now.toISOString();
  return {
    kind: 'read',
    list: RegistryListSchema.parse({
      category: req.category,
      url: req.url,
      final_url: result.finalUrl,
      read_on: at.slice(0, 10),
      fetched_at: at,
      fetch_class: fetchClass,
      status: result.status,
      content_type: result.contentType,
      raw_sha256: result.sha256,
      text: pageText,
      links,
    }),
  };
}

/** `<category>-<host>-<first 12 hex of the URL's SHA-256>.json`: one file per list URL. */
export function registryListFileName(list: Pick<RegistryList, 'category' | 'url'>): string {
  const host = new URL(list.url).hostname.toLowerCase();
  const digest = createHash('sha256').update(list.url).digest('hex').slice(0, 12);
  return `${list.category}-${host}-${digest}.json`;
}

/** Writes the list to `dir` (made when missing); returns the file's path. */
export async function writeRegistryList(dir: string, list: RegistryList): Promise<string> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, registryListFileName(list));
  await writeFile(path, `${JSON.stringify(RegistryListSchema.parse(list), null, 2)}\n`);
  return path;
}

/**
 * The `crawl-registry` command's work: reads the list and writes it to `dir`. Exit 0 with the
 * file's path and counts; exit 1 with the refusal's reason, having written nothing.
 */
export async function crawlRegistry(
  deps: { readonly fetcher: Fetcher; readonly bucket: DataBucket; readonly now: Date },
  req: { readonly category: CrawlCategory; readonly url: string },
  dir: string,
): Promise<{ readonly exitCode: 0 | 1; readonly line: string }> {
  const result = await readRegistryList(deps, req);
  if (result.kind === 'refused') {
    return { exitCode: 1, line: `crawl-registry refused: ${result.reason}` };
  }
  const path = await writeRegistryList(dir, result.list);
  return {
    exitCode: 0,
    line: `${path} links=${String(result.list.links.length)} text_chars=${String(result.list.text.length)}`,
  };
}
