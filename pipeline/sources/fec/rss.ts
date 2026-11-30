// The FEC's e-filing RSS feed: every committee's filings of the last seven days (12b 1.8). The
// feed's custom committee filter is a form post with a page token and no documented URL, so the
// ALL feed is read once per run and filtered by committee id in memory.
import { parseXml } from '../../lib/xml.ts';
import type { RunContext } from '../../lib/runner.ts';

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
