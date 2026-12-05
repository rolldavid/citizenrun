// The FEC's own status of its downloads and API, read first on every money run (PIPE-money-bulk
// step 1). The status page's JSON API is closed to crawlers by its robots.txt, so the run reads the
// page's public incident feed (D-961): an incident whose latest update is not a resolution, and
// whose title or text names the bulk files, the downloads, the data refresh or the API, means the
// service is not operational. A feed the run cannot read is `unreadable`, which the run treats as
// status unknown: it logs `fec.status_unknown` and proceeds.
import { parseXml } from '../../lib/xml.ts';
import type { RunContext } from '../../lib/runner.ts';

export const SOURCE_IDS = ['fec-status'] as const;

/** The incident feed of the FEC's status page (robots.txt allows it; D-961). */
export const FEC_STATUS_FEED_URL = 'https://fecgov.statuspage.io/history.rss';

export type FecStatus =
  | { kind: 'operational' }
  | { kind: 'outage'; components: string[] }
  | { kind: 'unreadable'; reason: 'fetch_failed' | 'invalid_feed' };

/** An update that ends an incident or a maintenance; any other latest update leaves it open. */
const CLOSED_UPDATES: ReadonlySet<string> = new Set(['resolved', 'completed', 'postmortem']);
/** A maintenance announced and not yet begun. */
const NOT_STARTED_UPDATES: ReadonlySet<string> = new Set(['scheduled']);

/** What the money run reads from the FEC: its bulk files and their refresh, and the API. */
const SERVICE_TERMS = /\b(?:bulk|downloads?|data refresh|api)\b/i;

const LATEST_UPDATE = /<strong>\s*([^<]+?)\s*<\/strong>/i;
const TAGS = /<[^>]*>/g;

function asArray(value: unknown): unknown[] {
  return value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
}

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null && '#text' in value) {
    const inner = (value as Record<string, unknown>)['#text'];
    return typeof inner === 'string' ? inner : '';
  }
  return '';
}

/**
 * The status the feed gives (pure). The feed lists incidents newest first; each item's
 * description holds its updates newest first, each led by its status in `<strong>`.
 */
export function judgeFecStatus(feed: string): FecStatus {
  let doc: unknown;
  try {
    doc = parseXml(feed);
  } catch {
    return { kind: 'unreadable', reason: 'invalid_feed' };
  }
  const channel = (doc as { rss?: { channel?: unknown } } | null)?.rss?.channel;
  if (typeof channel !== 'object' || channel === null) {
    return { kind: 'unreadable', reason: 'invalid_feed' };
  }
  const open: string[] = [];
  for (const item of asArray((channel as { item?: unknown }).item)) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const record = item as Record<string, unknown>;
    const title = text(record['title']).trim();
    const description = text(record['description']);
    const latest = LATEST_UPDATE.exec(description)?.[1]?.trim().toLowerCase() ?? '';
    if (CLOSED_UPDATES.has(latest) || NOT_STARTED_UPDATES.has(latest)) {
      continue;
    }
    const plain = `${title} ${description.replace(TAGS, ' ')}`;
    if (SERVICE_TERMS.test(plain)) {
      open.push(title === '' ? 'untitled incident' : title.slice(0, 200));
    }
  }
  return open.length === 0
    ? { kind: 'operational' }
    : { kind: 'outage', components: open.slice(0, 50) };
}

/** Reads the feed once (class `api`) and judges it; a refused or failed read is `fetch_failed`. */
export async function readFecStatus(ctx: RunContext): Promise<FecStatus> {
  let result;
  try {
    result = await ctx.fetcher.fetch({ url: FEC_STATUS_FEED_URL, class: 'api' });
  } catch {
    return { kind: 'unreadable', reason: 'fetch_failed' };
  }
  if (result.kind !== 'ok') {
    return { kind: 'unreadable', reason: 'fetch_failed' };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    return { kind: 'unreadable', reason: 'fetch_failed' };
  }
  return judgeFecStatus(Buffer.from(bytes).toString('utf8'));
}
