// The FEC's e-filing RSS feed: every committee's filings of the last seven days (12b 1.8). The
// feed's custom committee filter is a form post with a page token and no documented URL, so the
// ALL feed is read once per run and filtered by committee id in memory.
import { parseXml } from '../../lib/xml.ts';
import type { RunContext } from '../../lib/runner.ts';
import { FilingLogEntrySchema } from '../../money/types.ts';
import type { FilingLogEntry } from '../../money/types.ts';

export const SOURCE_IDS = ['fec-rss'] as const;

export const RSS_ALL_URL = 'https://efilingapps.fec.gov/rss/generate?preDefinedFilingType=ALL';

export type RssFiling = {
  committeeId: string;
  fileNumber: number;
  formType: string;
  coverageFrom: string | null;
  coverageThrough: string | null;
  reportType: string | null;
};

/** The feed could not be read: a refusal, a challenge, an error or a body that is not the feed. */
export class RssUnavailableError extends Error {
  override readonly name = 'RssUnavailableError';
  readonly reason: string;

  constructor(reason: string) {
    super(`the FEC RSS feed is unavailable: ${reason}`);
    this.reason = reason;
  }
}

const META = /\*{9}([\s\S]*?)\*{9}/;
const SLASHED = /^(\d{2})\/(\d{2})\/(\d{4})$/;

function slashedDate(raw: string): string | null {
  const match = SLASHED.exec(raw.trim());
  if (match === null) return null;
  const iso = `${match[3] ?? ''}-${match[1] ?? ''}-${match[2] ?? ''}`;
  const date = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

function asArray(value: unknown): unknown[] {
  return value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null && '#text' in value) {
    const text = (value as Record<string, unknown>)['#text'];
    return typeof text === 'string' ? text : '';
  }
  return '';
}

/** The `Key: Value | ...` metadata between the two boundaries of nine asterisks in an item's description. */
function metaOf(description: string): ReadonlyMap<string, string> {
  const match = META.exec(description);
  const meta = new Map<string, string>();
  for (const part of (match?.[1] ?? '').split('|')) {
    const colon = part.indexOf(':');
    if (colon > 0) {
      meta.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
    }
  }
  return meta;
}

/** Each item's metadata (`CommitteeId | FilingId | FormType | CoverageFrom | CoverageThrough | ReportType`); an item without a file number or filer id (a committee's, or a candidate's on Form 2) is skipped and counted. */
export function parseRssCounted(xml: string): { filings: RssFiling[]; skipped: number } {
  const doc = parseXml(xml) as { rss?: { channel?: { item?: unknown } } };
  const filings: RssFiling[] = [];
  let skipped = 0;
  for (const item of asArray(doc.rss?.channel?.item)) {
    const description =
      typeof item === 'object' && item !== null
        ? textOf((item as Record<string, unknown>)['description'])
        : '';
    const meta = metaOf(description);
    const committeeId = meta.get('CommitteeId') ?? '';
    const filingId = meta.get('FilingId') ?? '';
    if (!/^[A-Z0-9]{9}$/.test(committeeId) || !/^[1-9]\d{0,9}$/.test(filingId)) {
      skipped += 1;
      continue;
    }
    const reportType = meta.get('ReportType') ?? '';
    filings.push({
      committeeId,
      fileNumber: Number(filingId),
      formType: meta.get('FormType') ?? '',
      coverageFrom: slashedDate(meta.get('CoverageFrom') ?? ''),
      coverageThrough: slashedDate(meta.get('CoverageThrough') ?? ''),
      reportType: reportType === '' ? null : reportType,
    });
  }
  return { filings, skipped };
}

export function parseRss(xml: string): RssFiling[] {
  return parseRssCounted(xml).filings;
}

// One read of the feed per run.
const feeds = new WeakMap<RunContext, Promise<{ filings: RssFiling[]; skipped: number }>>();

async function readFeed(ctx: RunContext): Promise<{ filings: RssFiling[]; skipped: number }> {
  const result = await ctx.fetcher.fetch({ url: RSS_ALL_URL, class: 'api' });
  if (result.kind !== 'ok') {
    throw new RssUnavailableError(
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new RssUnavailableError('not_cached');
  }
  const parsed = parseRssCounted(Buffer.from(bytes).toString('utf8'));
  ctx.log.info('fec_rss.read', { items: parsed.filings.length, skipped: parsed.skipped });
  return parsed;
}

// ---------------------------------------------------------------------------------------------
// The money pipeline's filings log (PIPE-money-bulk step 5)

/**
 * The forms the filings log keeps: F3X, F3L and F1 with their suffixes, never F13 (`F1` then a
 * digit), and the Form 3 reports of candidate committees (F3, F3N, F3A, F3T; D-942 O-O), whose
 * operating expenditures are read daily until the bulk file holds them.
 */
const LOGGED_FORM = /^(?:F3X|F3L|F3[NAT]?$|F1(?!\d))/;

/** An item of the feed with its publication instant and the UTC date it gives. */
export type FeedFiling = RssFiling & { publishedAt: string | null; filedOn: string | null };

const MONTH_NUMBERS: Readonly<Record<string, number>> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};
const ZONES: Readonly<Record<string, number>> = {
  GMT: 0,
  UT: 0,
  UTC: 0,
  Z: 0,
  EST: -300,
  EDT: -240,
  CST: -360,
  CDT: -300,
  MST: -420,
  MDT: -360,
  PST: -480,
  PDT: -420,
};
const RFC822 =
  /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?\s+([A-Za-z]{1,3}|[+-]\d{4})$/;

/** An RSS `pubDate` (RFC 822, with its zone) as a UTC instant, or null when it is not one. */
export function rssInstant(raw: string): string | null {
  const match = RFC822.exec(raw.trim());
  if (match === null) return null;
  const [, day = '', mon = '', year = '', hh = '', mm = '', ss = '00', zone = ''] = match;
  const month = MONTH_NUMBERS[mon.charAt(0).toUpperCase() + mon.slice(1).toLowerCase()];
  const offset = /^[+-]\d{4}$/.test(zone)
    ? (zone.startsWith('-') ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3, 5)))
    : ZONES[zone.toUpperCase()];
  if (month === undefined || offset === undefined) return null;
  const local = Date.UTC(Number(year), month, Number(day), Number(hh), Number(mm), Number(ss));
  const check = new Date(local);
  if (check.getUTCMonth() !== month || check.getUTCDate() !== Number(day)) return null;
  return new Date(local - offset * 60_000).toISOString();
}

/** The items of the feed with their publication instants; items without a file number or filer id are counted. */
export function parseFilingsFeed(xml: string): { filings: FeedFiling[]; skipped: number } {
  const doc = parseXml(xml) as { rss?: { channel?: { item?: unknown } } };
  const items = asArray(doc.rss?.channel?.item);
  const { filings, skipped } = parseRssCounted(xml);
  // parseRssCounted keeps the feed's order and skips the same items; pair the dates by file number.
  const published = new Map<number, string | null>();
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const meta = metaOf(textOf(record['description']));
    const filingId = meta.get('FilingId') ?? '';
    if (/^[1-9]\d{0,9}$/.test(filingId) && !published.has(Number(filingId))) {
      published.set(Number(filingId), rssInstant(textOf(record['pubDate'])));
    }
  }
  return {
    filings: filings.map((filing) => {
      const publishedAt = published.get(filing.fileNumber) ?? null;
      return { ...filing, publishedAt, filedOn: publishedAt?.slice(0, 10) ?? null };
    }),
    skipped,
  };
}

/** True for a form the filings log keeps. */
export function isLoggedForm(form: string): boolean {
  return LOGGED_FORM.test(form);
}

/**
 * The filings log with the feed's new items: F3X, F3, F3L and F1 forms of committees, one entry per
 * file number, the first sighting kept with `seenAt`. Sorted by file number.
 */
export function mergeFilingsLog(
  existing: readonly FilingLogEntry[],
  feed: readonly FeedFiling[],
  seenAt: string,
): { entries: FilingLogEntry[]; appended: number } {
  const byNumber = new Map<number, FilingLogEntry>();
  for (const entry of existing) {
    if (!byNumber.has(entry.fileNumber)) {
      byNumber.set(entry.fileNumber, entry);
    }
  }
  let appended = 0;
  for (const filing of feed) {
    if (!isLoggedForm(filing.formType) || byNumber.has(filing.fileNumber)) {
      continue;
    }
    const parsed = FilingLogEntrySchema.safeParse({
      committeeId: filing.committeeId,
      fileNumber: filing.fileNumber,
      form: filing.formType,
      reportType: filing.reportType,
      coverageFrom: filing.coverageFrom,
      coverageThrough: filing.coverageThrough,
      filedOn: filing.filedOn,
      seenAt,
    });
    if (!parsed.success) {
      continue;
    }
    byNumber.set(filing.fileNumber, parsed.data);
    appended += 1;
  }
  const entries = [...byNumber.values()].sort((a, b) => a.fileNumber - b.fileNumber);
  return { entries, appended };
}

/** The span the log may miss: from the previous read to the oldest item, when that item is later. */
export function rssGapOf(
  previousRead: string | null,
  oldestPublishedAt: string | null,
): { from: string; to: string } | null {
  if (previousRead === null || oldestPublishedAt === null || oldestPublishedAt <= previousRead) {
    return null;
  }
  return { from: previousRead, to: oldestPublishedAt };
}

/** The feed as the filings log reads it: every item, the oldest publication instant, and what was skipped. */
export type FilingsFeed = {
  readonly filings: readonly FeedFiling[];
  readonly oldestPublishedAt: string | null;
  readonly skipped: number;
};

/** Reads the ALL feed once (class `api`); throws RssUnavailableError when it cannot be read. */
export async function readFilingsFeed(ctx: RunContext): Promise<FilingsFeed> {
  const result = await ctx.fetcher.fetch({ url: RSS_ALL_URL, class: 'api' });
  if (result.kind !== 'ok') {
    throw new RssUnavailableError(
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new RssUnavailableError('not_cached');
  }
  const parsed = parseFilingsFeed(Buffer.from(bytes).toString('utf8'));
  let oldest: string | null = null;
  for (const filing of parsed.filings) {
    if (filing.publishedAt !== null && (oldest === null || filing.publishedAt < oldest)) {
      oldest = filing.publishedAt;
    }
  }
  ctx.log.info('fec_rss.read', { items: parsed.filings.length, skipped: parsed.skipped });
  return { filings: parsed.filings, oldestPublishedAt: oldest, skipped: parsed.skipped };
}

/** The committee's filings in the ALL feed, read once per run (class `api`). */
export async function fetchRssFilings(ctx: RunContext, committeeId: string): Promise<RssFiling[]> {
  let feed = feeds.get(ctx);
  if (feed === undefined) {
    feed = readFeed(ctx);
    feed.catch(() => feeds.delete(ctx));
    feeds.set(ctx, feed);
  }
  return (await feed).filings.filter((filing) => filing.committeeId === committeeId);
}
