// PIPE-own-words steps 1 and 2 (PC12B-49, PC12B-51): the pages read for each person, at most ten
// requests a person a run, each page re-checked every 30 days by a conditional request; the walk
// for official statements on the official site's registrable domain to depth 2; and the page
// records `pipeline-state/records/own-words-pages.ndjson.gz`, which keep each page's validators,
// text hash, own date and the quotes found on it with the date each was first seen. Every request
// is a crawl-class call on the run's fetcher, which applies the crawl policy (D-331).
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SourceKeySchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import { BucketKeyError, recordsStateKey } from '../lib/bucket.ts';
import { FetchRequestError, ForbiddenHostError } from '../lib/fetch/errors.ts';
import { RECORD_HOST_CLASSES } from '../lib/fetch/hosts.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { extractLinks, pageTitle, registrableDomain } from '../crawlers/discover.ts';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import { storeText } from '../crawlers/text-store.ts';
import { tightKey } from '../extract/grounding.ts';
import { pageDate } from './own-words-dates.ts';
import type { OwnWordsPerson, OwnWordsSource } from './own-words-sources.ts';

export const PAGES_PER_PERSON = 10; // PC12B-49
export const RECHECK_DAYS = 30; // PC12B-49
/** A statement page by its path, its anchor text or its `<title>` (PIPE-own-words step 1). */
export const STATEMENT_PATTERN = /press[-_ ]?releases?|statements?/i;

export type PageRecord = {
  url: string;
  personKey: string;
  sourceKind: OwnWordsSource['sourceKind'];
  etag: string | null;
  lastModified: string | null;
  textSha256: string | null;
  pageDate: string | null;
  checkedAt: string;
  quotes: { quoteKey: string; issueId: string; quote: string; firstSeenOn: string }[];
};

const SOURCE_KINDS = [
  'official_site',
  'official_statement',
  'campaign_site',
  'filed_questionnaire',
] as const;

const PageLineSchema = z.strictObject({
  url: SafeUrlSchema,
  person_key: SourceKeySchema,
  source_kind: z.enum(SOURCE_KINDS),
  etag: z.string().max(1000).nullable(),
  last_modified: z.string().max(200).nullable(),
  text_sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  page_date: IsoDateSchema.nullable(),
  checked_at: IsoInstantSchema,
  quotes: z.array(
    z.strictObject({
      quote_key: SourceKeySchema,
      issue_id: z.string().min(1),
      quote: z.string().min(1),
      first_seen_on: IsoDateSchema,
    }),
  ),
});
type PageLine = z.infer<typeof PageLineSchema>;

const NDJSON_GZ_TYPE = 'application/gzip';
const DAY_MS = 86_400_000;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The key of a page record: `<url>|<person key>`. */
export function pageRecordKey(url: string, personKey: string): string {
  return `${url}|${personKey}`;
}

function fromLine(line: PageLine): PageRecord {
  return {
    url: line.url,
    personKey: line.person_key,
    sourceKind: line.source_kind,
    etag: line.etag,
    lastModified: line.last_modified,
    textSha256: line.text_sha256,
    pageDate: line.page_date,
    checkedAt: line.checked_at,
    quotes: line.quotes.map((q) => ({
      quoteKey: q.quote_key,
      issueId: q.issue_id,
      quote: q.quote,
      firstSeenOn: q.first_seen_on,
    })),
  };
}

function toLine(record: PageRecord): PageLine {
  return {
    url: record.url,
    person_key: record.personKey,
    source_kind: record.sourceKind,
    etag: record.etag,
    last_modified: record.lastModified,
    text_sha256: record.textSha256,
    page_date: record.pageDate,
    checked_at: record.checkedAt,
    quotes: [...record.quotes]
      .sort((a, b) => byteOrder(a.quoteKey, b.quoteKey))
      .map((q) => ({
        quote_key: q.quoteKey,
        issue_id: q.issueId,
        quote: q.quote,
        first_seen_on: q.firstSeenOn,
      })),
  };
}

/** The page records keyed by `<url>|<person key>`; an absent file is empty. */
export async function readPageRecords(ctx: RunContext): Promise<Map<string, PageRecord>> {
  const records = new Map<string, PageRecord>();
  const found = await ctx.bucket.getStream(recordsStateKey('own-words-pages.ndjson.gz'));
  if (found === null) return records;
  for await (const line of readNdjsonGz(found.body, PageLineSchema)) {
    const record = fromLine(line);
    records.set(pageRecordKey(record.url, record.personKey), record);
  }
  return records;
}

/** Writes every page record, by URL then person key in byte order, each line validated. */
export async function writePageRecords(
  ctx: RunContext,
  records: ReadonlyMap<string, PageRecord>,
): Promise<void> {
  const lines = [...records.values()]
    .sort((a, b) => byteOrder(a.url, b.url) || byteOrder(a.personKey, b.personKey))
    .map((record) => PageLineSchema.parse(toLine(record)));
  await ctx.bucket.putBytes(
    recordsStateKey('own-words-pages.ndjson.gz'),
    encodeNdjsonGz(lines),
    NDJSON_GZ_TYPE,
  );
}

/**
 * True when the record is still one of the person's pages: one of its sources, or a statement page
 * on one of its official sites' registrable domains.
 */
export function isPersonPage(person: OwnWordsPerson, record: PageRecord): boolean {
  if (record.personKey !== person.personKey) return false;
  if (person.sources.some((source) => source.url === record.url)) return true;
  if (record.sourceKind !== 'official_statement') return false;
  return person.officialDomains.includes(registrableDomain(new URL(record.url).hostname));
}

/** Days from the date of `checkedAt` to `today`. */
function daysSince(checkedAt: string, today: string): number {
  return Math.round((Date.parse(today) - Date.parse(checkedAt.slice(0, 10))) / DAY_MS);
}

/**
 * The person's due pages in fetch order: pages checked RECHECK_DAYS or more days before `today`,
 * oldest first; then reviewed URLs never fetched; then official sites never fetched. Statement
 * candidates come from the walk and follow these.
 */
export function pagesDue(
  person: OwnWordsPerson,
  records: ReadonlyMap<string, PageRecord>,
  today: string,
): string[] {
  const recheck = [...records.values()]
    .filter((record) => isPersonPage(person, record))
    .filter((record) => daysSince(record.checkedAt, today) >= RECHECK_DAYS)
    .sort((a, b) => byteOrder(a.checkedAt, b.checkedAt) || byteOrder(a.url, b.url))
    .map((record) => record.url);
  const never = (source: OwnWordsSource) =>
    !records.has(pageRecordKey(source.url, person.personKey));
  const reviewed = person.sources.filter((source) => source.reviewed && never(source));
  const official = person.sources.filter(
    (source) => source.sourceKind === 'official_site' && never(source),
  );
  return [...new Set([...recheck, ...reviewed.map((s) => s.url), ...official.map((s) => s.url)])];
}

export type PageCounts = {
  fetched: number;
  not_modified: number;
  gone: number;
  refused: number;
  deferred: number;
};

export function emptyPageCounts(): PageCounts {
  return { fetched: 0, not_modified: 0, gone: 0, refused: 0, deferred: 0 };
}

/** A page text read this run from an `ok` answer, for the own-words queue. */
export type PageText = { pageUrl: string; textSha256: string; textChars: number };

type Item = {
  readonly url: string;
  readonly sourceKind: OwnWordsSource['sourceKind'];
  /** The walk depth: 0 for an official site, 1 or 2 for a statement page, null for a reviewed URL (never walked). */
  readonly depth: 0 | 1 | 2 | null;
  /** A link kept only when the fetched page's `<title>` matches STATEMENT_PATTERN. */
  readonly probe: boolean;
};

/**
 * Whether a link may be walked: a host the pipeline reads only in another fetch class
 * (RECORD_HOST_CLASSES, such as www.senate.gov or clerk.house.gov) is never asked as a crawl page.
 */
function crawlable(url: string): boolean {
  const cls = RECORD_HOST_CLASSES[new URL(url).hostname.toLowerCase()];
  return cls === undefined || cls === 'crawl';
}

/**
 * The one request of a page; a host the register forbids, a host read in another fetch class
 * (asked directly or reached by a redirect), or a redirect to an unnameable host, is a refusal.
 */
async function request(
  ctx: RunContext,
  url: string,
  record: PageRecord | undefined,
  state: string | null,
): Promise<FetchResult> {
  const conditional =
    record !== undefined && (record.etag !== null || record.lastModified !== null)
      ? { etag: record.etag, lastModified: record.lastModified }
      : undefined;
  try {
    return await ctx.fetcher.fetch({
      url,
      class: 'crawl',
      ...(state === null ? {} : { state }),
      ...(conditional === undefined ? {} : { conditional }),
    });
  } catch (error) {
    if (error instanceof ForbiddenHostError) return { kind: 'disallowed', reason: 'blocked_host' };
    if (error instanceof FetchRequestError && error.message === 'host_class') {
      return { kind: 'disallowed', reason: 'blocked_host' };
    }
    if (error instanceof BucketKeyError) {
      return { kind: 'error', status: null, reason: 'redirect_refused' };
    }
    throw error;
  }
}

type Read = {
  readonly text: string;
  readonly html: string | null;
  readonly date: string | null;
  readonly title: string | null;
};

const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/i;
const PDF_TYPE = /^application\/pdf\b/i;

/** The text, date and title of an `ok` answer; null when it is neither readable HTML nor a readable PDF. */
async function readAnswer(
  ctx: RunContext,
  result: Extract<FetchResult, { kind: 'ok' }>,
): Promise<Read | null> {
  const type = (result.contentType ?? '').trim();
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) return null;
  if (HTML_TYPE.test(type)) {
    const html = decodeHtml(bytes, result.contentType);
    return { text: extractHtmlText(html), html, date: pageDate(html), title: pageTitle(html) };
  }
  if (PDF_TYPE.test(type)) {
    try {
      // A PDF has no page date, so its quotes are never written (PC12C-10).
      return { text: (await extractPdfText(bytes)).text, html: null, date: null, title: null };
    } catch (error) {
      if (error instanceof PdfUnreadable) return null;
      throw error;
    }
  }
  return null;
}

function decodedPath(url: string): string {
  const path = new URL(url).pathname;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * Fetches the person's due pages, then statement candidates breadth first, at most
 * PAGES_PER_PERSON requests in all, and updates `records` in place. `not_modified` refreshes the
 * check; `ok` with the same text refreshes it, with new text keeps only the stored quotes still in
 * it; 404 or 410 drops the page's quotes; any refusal or failure changes nothing, so only a
 * successful re-check removes a quote. Due pages left when the cap is reached are deferred.
 */
export async function checkPersonPages(
  ctx: RunContext,
  person: OwnWordsPerson,
  records: Map<string, PageRecord>,
  state: string | null,
): Promise<{ counts: PageCounts; texts: PageText[] }> {
  const counts = emptyPageCounts();
  const texts: PageText[] = [];
  const checkedAt = ctx.now.toISOString();
  const kindOf = new Map(person.sources.map((source) => [source.url, source.sourceKind]));
  const itemOf = (url: string): Item => {
    const kind =
      records.get(pageRecordKey(url, person.personKey))?.sourceKind ??
      kindOf.get(url) ??
      'official_statement';
    // A page record keeps no depth, so a re-checked statement page counts as depth 1.
    const depth = kind === 'official_site' ? 0 : kind === 'official_statement' ? 1 : null;
    return { url, sourceKind: kind, depth, probe: false };
  };
  const due: Item[] = pagesDue(person, records, ctx.today).map(itemOf);
  const candidates: Item[] = [];
  const probes: Item[] = [];
  const seen = new Set<string>(due.map((item) => item.url));
  let requests = 0;

  const walk = (item: Item, html: string) => {
    if (item.depth === null || item.depth >= 2) return;
    const depth = (item.depth + 1) as 1 | 2;
    for (const link of extractLinks(html, item.url)) {
      if (seen.has(link.url) || records.has(pageRecordKey(link.url, person.personKey))) continue;
      if (!person.officialDomains.includes(registrableDomain(new URL(link.url).hostname))) continue;
      if (!crawlable(link.url)) continue;
      const matches =
        STATEMENT_PATTERN.test(decodedPath(link.url)) || STATEMENT_PATTERN.test(link.anchor);
      if (matches) {
        seen.add(link.url);
        candidates.push({ url: link.url, sourceKind: 'official_statement', depth, probe: false });
      } else if (item.sourceKind === 'official_statement') {
        // A page linked from a statement page may still be one by its title.
        seen.add(link.url);
        probes.push({ url: link.url, sourceKind: 'official_statement', depth, probe: true });
      }
    }
  };

  for (;;) {
    const item = due.shift() ?? candidates.shift() ?? probes.shift();
    if (item === undefined) break;
    if (requests >= PAGES_PER_PERSON) {
      if (!item.probe) counts.deferred += 1;
      continue;
    }
    requests += 1;
    const key = pageRecordKey(item.url, person.personKey);
    const record = records.get(key);
    const result = await request(ctx, item.url, record, state);
    switch (result.kind) {
      case 'not_modified':
        counts.not_modified += 1;
        if (record !== undefined) record.checkedAt = checkedAt;
        continue;
      case 'challenge':
        counts.refused += 1;
        continue;
      case 'disallowed':
        if (result.reason === 'daily_cap' || result.reason === 'retry_later') counts.deferred += 1;
        else counts.refused += 1;
        continue;
      case 'error':
        if (result.status === 404 || result.status === 410) {
          counts.gone += 1;
          if (record !== undefined) {
            Object.assign(record, {
              etag: null,
              lastModified: null,
              textSha256: null,
              checkedAt,
              quotes: [],
            });
          }
        } else {
          counts.refused += 1;
        }
        continue;
      case 'ok':
        break;
    }
    const read = await readAnswer(ctx, result);
    if (read === null) {
      counts.refused += 1;
      continue;
    }
    counts.fetched += 1;
    if (item.probe && (read.title === null || !STATEMENT_PATTERN.test(read.title))) continue;
    const sha = await storeText(ctx.bucket, read.text);
    if (record === undefined) {
      records.set(key, {
        url: item.url,
        personKey: person.personKey,
        sourceKind: item.sourceKind,
        etag: result.etag,
        lastModified: result.lastModified,
        textSha256: sha,
        pageDate: read.date,
        checkedAt,
        quotes: [],
      });
    } else {
      if (record.textSha256 !== sha) {
        const textKey = tightKey(read.text);
        record.quotes = record.quotes.filter((quote) => textKey.includes(tightKey(quote.quote)));
      }
      Object.assign(record, {
        etag: result.etag,
        lastModified: result.lastModified,
        textSha256: sha,
        pageDate: read.date,
        checkedAt,
      });
    }
    if (read.text !== '') {
      texts.push({ pageUrl: item.url, textSha256: sha, textChars: read.text.length });
    }
    if (read.html !== null) walk(item, read.html);
  }
  return { counts, texts };
}
