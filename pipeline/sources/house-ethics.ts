// House ethics documents (PIPE-records-documents, D-942 O-M): the Committee on Ethics' statements and
// reports and the Office of Congressional Conduct's released referrals. Each listing entry that names
// a Representative, a Delegate or the Resident Commissioner gives one document with its own title,
// date and kind and the text of the document as fetched (PIPE-text-extract), from which the documents
// stage takes its grounded quote. Names are kept in memory for matching and never logged or stored
// here. Every request is a call on the run's fetcher (D-331). This file also holds the parts the
// Senate and Washington readers share: the document shape, the listing walk and the document read.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { load } from 'cheerio';
import { decodeHtml, decodeText } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import { storeText, textSha256 } from '../crawlers/text-store.ts';
import { BucketKeyError, bucketKeys } from '../lib/bucket.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchClass, FetchRequest, FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';

export type EthicsPublisher = 'house-ethics' | 'senate-ethics' | 'wa-pdc-enforcement';

export type EthicsKind =
  | 'committee_report'
  | 'committee_statement'
  | 'conduct_referral'
  | 'public_letter'
  | 'state_final_order';

/** One published document about a named person, as a reader found it (D-942 O-M). */
export type EthicsDocument = {
  publisher: EthicsPublisher;
  documentId: string; // the source's id, or 40 hex of the SHA-256 of the URL path
  kind: EthicsKind;
  title: string; // as the listing prints it, at most 400 characters
  publishedOn: string | null;
  documentUrl: string; // the document itself (HTML page or PDF)
  sourceUrl: string; // the listing page
  textSha256: string | null; // the fetched text (PIPE-text-extract); null for a scan, which is skipped
  disposition: string | null; // state only, as published
  namedPersons: string[]; // memory only: names as printed in the title (and, for the state, the respondent field)
};

/** A listing page's validators and text hash after a read: the daily change test's state (D-945). */
export type ListingCheck = {
  url: string;
  etag: string | null;
  lastModified: string | null;
  /** SHA-256 of the page's extracted text (HTML) or of the body (JSON). */
  textSha256: string;
  /** The body's object in `cache/raw/`, read again when a conditional request answers 304. */
  rawKey: string | null;
  checkedAt: string;
};

/** A document whose text a run read, by the listing entry it came from, so a later run reuses it. */
export type SeenDocument = { entryUrl: string; documentUrl: string; textSha256: string };

export type EthicsReadOptions = {
  /** The listing checks of the last run (the change test's state). */
  readonly prior?: readonly ListingCheck[];
  /** Documents read on an earlier run, by entry URL: their text is read from the text cache. */
  readonly known?: ReadonlyMap<string, SeenDocument>;
  /** Pages read per listing at most. */
  readonly maxPages?: number;
};

export type EthicsCounts = {
  listingPages: number;
  entries: number;
  /** Entries whose title and first 2,000 characters name no member of the chamber. */
  noMember: number;
  fetched: number;
  reused: number;
  /** PDFs without a text layer: skipped. */
  scanned: number;
  /** Documents that answered an error or could not be read: skipped. */
  unreadable: number;
};

export type EthicsRead = {
  documents: EthicsDocument[];
  listings: ListingCheck[];
  seen: SeenDocument[];
  /** True when a listing page is new or its text hash differs from the prior check. */
  changed: boolean;
  counts: EthicsCounts;
  /** `refused`, `deferred`, `listing_failed:<listing>`, `layout_changed:<listing>`, `page_limit:<listing>`, `documents_unreadable`. */
  faults: string[];
};

export const TITLE_MAX = 400;
/** How far into a document's text a member's name is looked for when the title names nobody. */
export const BODY_SEARCH_CHARS = 2_000;
export const MAX_LISTING_PAGES = 200;

/** A member of the House as a title prints one (PIPE-records-documents). */
export const HOUSE_MEMBER_PATTERN =
  /\b(Representative|Rep\.|Delegate|Resident Commissioner)\s+([A-Z][\p{L}.'-]+(?:\s+[A-Z][\p{L}.'-]+){0,3})/u;

/** A title that names the Office of Congressional Conduct, or its predecessor, as the author of a report or referral. */
const OFFICE_REPORT =
  /^(OC[CE]|Office of Congressional (Conduct|Ethics))\b.*\b(referral|report|findings)\b/iu;

export const HOUSE_ETHICS_HOSTS: readonly string[] = ['ethics.house.gov', 'conduct.house.gov'];

/** A listing entry: the link's text, its target and the date printed beside it. */
export type ListingEntry = { title: string; url: string; date: string | null };

export type ListingSpec = {
  readonly id: string;
  readonly url: string;
  readonly kind: EthicsKind;
  readonly parse: (html: string, pageUrl: string) => ParsedListing;
};

export type ParsedListing = { entries: ListingEntry[]; next: string | null };

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim().normalize('NFC');
}

/** A title of at most TITLE_MAX characters, cut at the last space before the limit when longer. */
export function listingTitle(text: string): string {
  const title = oneLine(text);
  if (title.length <= TITLE_MAX) {
    return title;
  }
  const cut = title.slice(0, TITLE_MAX);
  const space = cut.lastIndexOf(' ');
  return space > 0 ? cut.slice(0, space) : cut;
}

/** `Dec 04, 2026`, `November 9, 2026`, `October 7th, 2025` as an ISO date; null when there is none. */
export function listingDate(text: string): string | null {
  const match = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/u.exec(text);
  if (match === null) {
    return null;
  }
  const word = (match[1] ?? '').toLowerCase();
  const month = MONTHS.findIndex(
    (name) => name === word || (word.length === 3 && name.startsWith(word)),
  );
  if (month < 0) {
    return null;
  }
  const day = Number(match[2]);
  const year = Number(match[3]);
  const at = new Date(Date.UTC(year, month, day));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month || at.getUTCDate() !== day) {
    return null;
  }
  return at.toISOString().slice(0, 10);
}

/** 40 hex characters of the SHA-256 of the URL's path: the id of a document the source numbers not. */
export function urlPathId(url: string): string {
  return createHash('sha256').update(new URL(url).pathname, 'utf8').digest('hex').slice(0, 40);
}

/**
 * The name as printed, ended at the first token that closes a sentence (a full stop after a word
 * of three or more letters; an initial's or a suffix's stop is kept) or carries a possessive.
 */
function cleanName(name: string): string {
  const kept: string[] = [];
  for (const token of name.split(' ')) {
    const possessive = /^(.+)['’]s$/u.exec(token);
    if (possessive !== null) {
      kept.push(possessive[1] ?? '');
      break;
    }
    if (token.endsWith('.') && token.length > 3) {
      kept.push(token.slice(0, -1));
      break;
    }
    kept.push(token);
  }
  return kept.join(' ');
}

/** The names `pattern` finds in `text`, in order, each once; text after a name's end is read again. */
export function namesIn(text: string, pattern: RegExp): string[] {
  const global = new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`);
  const line = oneLine(text);
  const names: string[] = [];
  for (let match = global.exec(line); match !== null; match = global.exec(line)) {
    const raw = match[2] ?? '';
    const name = cleanName(raw);
    global.lastIndex = match.index + match[0].length - raw.length + Math.max(name.length, 1);
    if (name !== '' && !names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

/** The kind of a House document by its title and the listing it was found on. */
export function houseEthicsKind(title: string, listingKind: EthicsKind): EthicsKind {
  if (OFFICE_REPORT.test(title)) {
    return 'conduct_referral';
  }
  if (/^Statement\b/u.test(title)) {
    return 'committee_statement';
  }
  return listingKind;
}

/** An https URL on one of `hosts`, resolved against `base`; null otherwise. */
export function hostedUrl(
  href: string | undefined,
  base: string,
  hosts: readonly string[],
): string | null {
  if (href === undefined || href.trim() === '') {
    return null;
  }
  let url: URL;
  try {
    url = new URL(href.trim(), base);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !hosts.includes(url.hostname.toLowerCase())) {
    return null;
  }
  url.hash = '';
  return url.href;
}

function nextLink(html: string, pageUrl: string, hosts: readonly string[]): string | null {
  const $ = load(html);
  const href = $('link[rel="next"]').attr('href') ?? $('a[rel="next"]').first().attr('href');
  return hostedUrl(href, pageUrl, hosts);
}

/** The Committee's WordPress listings: `.grid-section__list-item` rows with a title link and a `<time>`. */
export function parseCommitteeListing(html: string, pageUrl: string): ParsedListing {
  const $ = load(html);
  const entries: ListingEntry[] = [];
  $('.grid-section__list-item').each((_, element) => {
    const link = $(element).find('.grid-section__list-title a').first();
    const url = hostedUrl(link.attr('href'), pageUrl, HOUSE_ETHICS_HOSTS);
    const title = listingTitle(link.text());
    if (url === null || title === '') {
      return;
    }
    const time = $(element).find('time').first();
    entries.push({
      title,
      url,
      date: listingDate(time.text()) ?? listingDate(time.attr('datetime') ?? ''),
    });
  });
  return { entries, next: nextLink(html, pageUrl, HOUSE_ETHICS_HOSTS) };
}

/** The Office's Drupal listing: `.views-row` rows with a heading link and a date column. */
export function parseConductListing(html: string, pageUrl: string): ParsedListing {
  const $ = load(html);
  const entries: ListingEntry[] = [];
  $('.views-row').each((_, element) => {
    const link = $(element).find('.h3 a, h3 a, h2 a').first();
    const url = hostedUrl(link.attr('href'), pageUrl, HOUSE_ETHICS_HOSTS);
    const title = listingTitle(link.text());
    if (url === null || title === '') {
      return;
    }
    entries.push({ title, url, date: listingDate($(element).find('.col-auto').first().text()) });
  });
  return { entries, next: nextLink(html, pageUrl, HOUSE_ETHICS_HOSTS) };
}

export const HOUSE_ETHICS_LISTINGS: readonly ListingSpec[] = [
  {
    id: 'press-releases',
    url: 'https://ethics.house.gov/press-releases/',
    kind: 'committee_statement',
    parse: parseCommitteeListing,
  },
  {
    id: 'committee-reports',
    url: 'https://ethics.house.gov/category/committee-reports/',
    kind: 'committee_report',
    parse: parseCommitteeListing,
  },
  {
    id: 'conduct-referrals',
    url: 'https://conduct.house.gov/reports/investigations',
    kind: 'conduct_referral',
    parse: parseConductListing,
  },
];

// ---- Requests --------------------------------------------------------------------------------

/** One request; a host the register forbids, or a refused redirect, is an answer and not a throw. */
export async function request(ctx: RunContext, req: FetchRequest): Promise<FetchResult> {
  try {
    return await ctx.fetcher.fetch(req);
  } catch (error) {
    if (error instanceof ForbiddenHostError) {
      return { kind: 'disallowed', reason: 'blocked_host' };
    }
    if (error instanceof BucketKeyError) {
      return { kind: 'error', status: null, reason: 'redirect_refused' };
    }
    throw error;
  }
}

/** `refused` for an answer that stops the host (D-331 rule 5), `deferred` for one that waits, else null. */
export function stopOf(result: FetchResult): 'refused' | 'deferred' | null {
  switch (result.kind) {
    case 'challenge':
      return 'refused';
    case 'disallowed':
      return result.reason === 'blocked_host' || result.reason === 'not_https'
        ? 'refused'
        : 'deferred';
    case 'error':
      return result.status === 403 ? 'refused' : null;
    case 'ok':
    case 'not_modified':
      return null;
  }
}

export type RequestOptions = { readonly class: FetchClass; readonly state?: string };

function requestOf(url: string, opts: RequestOptions): FetchRequest {
  return { url, class: opts.class, ...(opts.state === undefined ? {} : { state: opts.state }) };
}

export type PageRead =
  | { kind: 'page'; body: string; check: ListingCheck; changed: boolean }
  | { kind: 'refused' }
  | { kind: 'deferred' }
  | { kind: 'failed' };

/**
 * Reads a listing page (`html`) or a dataset query (`json`) with a conditional request when the
 * prior check has validators and its stored body; a 304 reads that body again.
 */
export async function readPage(
  ctx: RunContext,
  url: string,
  prior: ListingCheck | undefined,
  opts: RequestOptions & { readonly format: 'html' | 'json' },
): Promise<PageRead> {
  const conditional =
    prior !== undefined &&
    prior.rawKey !== null &&
    (prior.etag !== null || prior.lastModified !== null)
      ? { etag: prior.etag, lastModified: prior.lastModified }
      : undefined;
  let result = await request(ctx, {
    ...requestOf(url, opts),
    ...(conditional === undefined ? {} : { conditional }),
  });
  if (result.kind === 'not_modified' && prior !== undefined && prior.rawKey !== null) {
    const bytes = await ctx.bucket.getBytes(prior.rawKey);
    if (bytes !== null) {
      const body =
        opts.format === 'html'
          ? decodeHtml(bytes, 'text/html')
          : decodeText(bytes, 'application/json');
      return {
        kind: 'page',
        body,
        check: { ...prior, checkedAt: ctx.now.toISOString() },
        changed: false,
      };
    }
    result = await request(ctx, requestOf(url, opts));
  }
  const stop = stopOf(result);
  if (stop !== null) {
    return { kind: stop };
  }
  if (result.kind !== 'ok') {
    return { kind: 'failed' };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    return { kind: 'failed' };
  }
  const body =
    opts.format === 'html'
      ? decodeHtml(bytes, result.contentType)
      : decodeText(bytes, result.contentType);
  const sha = opts.format === 'html' ? textSha256(extractHtmlText(body)) : result.sha256;
  const check: ListingCheck = {
    url,
    etag: result.etag,
    lastModified: result.lastModified,
    textSha256: sha,
    rawKey: result.cacheKey,
    checkedAt: ctx.now.toISOString(),
  };
  return { kind: 'page', body, check, changed: prior?.textSha256 !== sha };
}

export type ListingWalk = {
  entries: (ListingEntry & { listing: ListingSpec })[];
  checks: ListingCheck[];
  changed: boolean;
  stop: 'refused' | 'deferred' | null;
  faults: string[];
};

/**
 * Walks each listing from its first page through its `next` links, at most `maxPages` pages. A
 * refusal or a deferral anywhere ends the walk; a page that fails ends its listing with a fault; a
 * first page with no entry is a changed layout.
 */
export async function walkListings(
  ctx: RunContext,
  specs: readonly ListingSpec[],
  opts: RequestOptions & {
    readonly prior?: readonly ListingCheck[];
    readonly maxPages?: number;
    readonly firstPageOnly?: boolean;
  },
): Promise<ListingWalk> {
  const priorByUrl = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const walk: ListingWalk = { entries: [], checks: [], changed: false, stop: null, faults: [] };
  const maxPages = opts.firstPageOnly === true ? 1 : (opts.maxPages ?? MAX_LISTING_PAGES);
  for (const spec of specs) {
    const visited = new Set<string>();
    let url: string | null = spec.url;
    let pages = 0;
    while (url !== null) {
      if (pages >= maxPages) {
        if (opts.firstPageOnly !== true) {
          walk.faults.push(`page_limit:${spec.id}`);
        }
        break;
      }
      visited.add(url);
      pages += 1;
      const read = await readPage(ctx, url, priorByUrl.get(url), { ...opts, format: 'html' });
      if (read.kind === 'refused' || read.kind === 'deferred') {
        walk.stop = read.kind;
        return walk;
      }
      if (read.kind === 'failed') {
        walk.faults.push(`listing_failed:${spec.id}`);
        break;
      }
      walk.checks.push(read.check);
      walk.changed ||= read.changed;
      const parsed = spec.parse(read.body, url);
      if (parsed.entries.length === 0) {
        if (pages === 1) {
          walk.faults.push(`layout_changed:${spec.id}`);
        }
        break;
      }
      walk.entries.push(...parsed.entries.map((entry) => ({ ...entry, listing: spec })));
      url = parsed.next !== null && !visited.has(parsed.next) ? parsed.next : null;
    }
  }
  return walk;
}

// ---- Documents -------------------------------------------------------------------------------

const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/iu;
const PDF_TYPE = /^application\/pdf\b/iu;

function looksLikePdf(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-';
}

export type DocumentRead =
  | { kind: 'text'; text: string; textSha256: string; html: string | null; finalUrl: string }
  | { kind: 'scan' }
  | { kind: 'unreadable' }
  | { kind: 'refused' }
  | { kind: 'deferred' };

/** Fetches a document and extracts its text: HTML, or a PDF with a text layer (a scan is `scan`). */
export async function readDocument(
  ctx: RunContext,
  url: string,
  opts: RequestOptions,
): Promise<DocumentRead> {
  const result = await request(ctx, requestOf(url, opts));
  const stop = stopOf(result);
  if (stop !== null) {
    return { kind: stop };
  }
  if (result.kind !== 'ok') {
    return { kind: 'unreadable' };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    return { kind: 'unreadable' };
  }
  const type = (result.contentType ?? '').trim();
  if (PDF_TYPE.test(type) || looksLikePdf(bytes)) {
    try {
      const pdf = await extractPdfText(bytes);
      if (!pdf.hasTextLayer) {
        return { kind: 'scan' };
      }
      const sha = await storeText(ctx.bucket, pdf.text);
      return {
        kind: 'text',
        text: pdf.text,
        textSha256: sha,
        html: null,
        finalUrl: result.finalUrl,
      };
    } catch (error) {
      if (error instanceof PdfUnreadable) {
        return { kind: 'unreadable' };
      }
      throw error;
    }
  }
  if (HTML_TYPE.test(type)) {
    const html = decodeHtml(bytes, result.contentType);
    const text = extractHtmlText(html);
    if (text === '') {
      return { kind: 'unreadable' };
    }
    const sha = await storeText(ctx.bucket, text);
    return { kind: 'text', text, textSha256: sha, html, finalUrl: result.finalUrl };
  }
  return { kind: 'unreadable' };
}

/** A stored text by its hash; null when the text cache no longer holds it. */
export async function storedText(ctx: RunContext, sha: string): Promise<string | null> {
  const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(sha));
  return bytes === null ? null : gunzipSync(bytes).toString('utf8');
}

/** True when the text cache still holds the text of `sha`. */
export async function hasStoredText(ctx: RunContext, sha: string): Promise<boolean> {
  return (await ctx.bucket.head(bucketKeys.textCache(sha))) !== null;
}

export function emptyCounts(): EthicsCounts {
  return {
    listingPages: 0,
    entries: 0,
    noMember: 0,
    fetched: 0,
    reused: 0,
    scanned: 0,
    unreadable: 0,
  };
}

/** How one listing entry's document is found and read. */
export type EntryResolver = (
  ctx: RunContext,
  entry: ListingEntry,
) => Promise<{ documentUrl: string; read: DocumentRead }>;

/**
 * Turns walked entries into documents: the names come from the title, else from the first 2,000
 * characters of the document's text; an entry naming nobody, a scan and an unreadable document are
 * skipped and counted. A refusal or deferral returns nothing (every document of a publisher, or none).
 */
export async function collectDocuments(
  ctx: RunContext,
  walk: ListingWalk,
  input: {
    readonly publisher: EthicsPublisher;
    readonly pattern: RegExp;
    readonly kindOf: (entry: ListingEntry, listing: ListingSpec) => EthicsKind;
    readonly resolve: EntryResolver;
    readonly known?: ReadonlyMap<string, SeenDocument>;
  },
): Promise<EthicsRead> {
  const counts = emptyCounts();
  counts.listingPages = walk.checks.length;
  const nothing = (fault: string): EthicsRead => ({
    documents: [],
    listings: walk.checks,
    seen: [],
    changed: walk.changed,
    counts,
    faults: [fault, ...walk.faults],
  });
  if (walk.stop !== null) {
    return nothing(walk.stop);
  }
  const documents: EthicsDocument[] = [];
  const seen: SeenDocument[] = [];
  const done = new Set<string>();
  for (const entry of walk.entries) {
    if (done.has(entry.url)) {
      continue;
    }
    done.add(entry.url);
    counts.entries += 1;
    let documentUrl: string;
    let sha: string;
    let text: string | null = null;
    const known = input.known?.get(entry.url);
    if (known !== undefined && (await hasStoredText(ctx, known.textSha256))) {
      counts.reused += 1;
      documentUrl = known.documentUrl;
      sha = known.textSha256;
    } else {
      const resolved = await input.resolve(ctx, entry);
      const read = resolved.read;
      if (read.kind === 'refused' || read.kind === 'deferred') {
        return nothing(read.kind);
      }
      if (read.kind === 'scan') {
        counts.scanned += 1;
        continue;
      }
      if (read.kind === 'unreadable') {
        counts.unreadable += 1;
        continue;
      }
      counts.fetched += 1;
      documentUrl = resolved.documentUrl;
      sha = read.textSha256;
      text = read.text;
    }
    seen.push({ entryUrl: entry.url, documentUrl, textSha256: sha });
    let named = namesIn(entry.title, input.pattern);
    if (named.length === 0) {
      text ??= await storedText(ctx, sha);
      named = text === null ? [] : namesIn(text.slice(0, BODY_SEARCH_CHARS), input.pattern);
    }
    if (named.length === 0) {
      counts.noMember += 1;
      continue;
    }
    documents.push({
      publisher: input.publisher,
      documentId: urlPathId(documentUrl),
      kind: input.kindOf(entry, entry.listing),
      title: entry.title,
      publishedOn: entry.date,
      documentUrl,
      sourceUrl: entry.listing.url,
      textSha256: sha,
      disposition: null,
      namedPersons: named,
    });
  }
  const faults = [...walk.faults];
  if (counts.unreadable > 0) {
    faults.push('documents_unreadable');
  }
  return { documents, listings: walk.checks, seen, changed: walk.changed, counts, faults };
}

// ---- The House reader ------------------------------------------------------------------------

const CRAWL: RequestOptions = { class: 'crawl' };

/** The document of a House entry is the entry's own page. */
const resolveHouseEntry: EntryResolver = async (ctx, entry) => ({
  documentUrl: entry.url,
  read: await readDocument(ctx, entry.url, CRAWL),
});

/** Every House ethics document naming a member, from all three listings. */
export async function readHouseEthics(
  ctx: RunContext,
  opts: EthicsReadOptions = {},
): Promise<EthicsRead> {
  const walk = await walkListings(ctx, HOUSE_ETHICS_LISTINGS, {
    ...CRAWL,
    ...(opts.prior === undefined ? {} : { prior: opts.prior }),
    ...(opts.maxPages === undefined ? {} : { maxPages: opts.maxPages }),
  });
  return collectDocuments(ctx, walk, {
    publisher: 'house-ethics',
    pattern: HOUSE_MEMBER_PATTERN,
    kindOf: (entry, listing) => houseEthicsKind(entry.title, listing.kind),
    resolve: resolveHouseEntry,
    ...(opts.known === undefined ? {} : { known: opts.known }),
  });
}

/** The daily change test (D-945): the first page of each listing against the prior checks. */
export async function checkHouseEthics(
  ctx: RunContext,
  prior: readonly ListingCheck[],
): Promise<{ changed: boolean; listings: ListingCheck[]; faults: string[] }> {
  const walk = await walkListings(ctx, HOUSE_ETHICS_LISTINGS, {
    ...CRAWL,
    prior,
    firstPageOnly: true,
  });
  const faults = walk.stop === null ? walk.faults : [walk.stop, ...walk.faults];
  return { changed: walk.changed, listings: walk.checks, faults };
}
