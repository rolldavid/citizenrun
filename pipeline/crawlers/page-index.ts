// The per-state page index `pipeline-state/pages/<ST>.ndjson.gz` (PIPE-page-selection): one row per
// URL, rewritten by each crawl run and never pruned.
import { isNonStandardHttpStatus, normalizeHttpStatus } from '../crawl/change.ts';
import { PageIndexRowSchema } from '../extract/stage6-files.ts';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import type { FetchedPage } from './discover.ts';

const NDJSON_GZ_TYPE = 'application/gzip';

/** The state's page index by URL; empty when the state has none. */
export async function readPageIndex(
  bucket: DataBucket,
  state: string,
): Promise<ReadonlyMap<string, PageIndexRow>> {
  const found = await bucket.getStream(bucketKeys.pages(state));
  const rows = new Map<string, PageIndexRow>();
  if (found === null) {
    return rows;
  }
  for await (const row of readNdjsonGz(found.body, PageIndexRowSchema)) {
    rows.set(row.url, row);
  }
  return rows;
}

/** Reads an immutable saved page-index snapshot for `period` (`YYYY-MM` or `YYYY-MM-DD`). */
export async function readPageIndexSnapshot(
  bucket: DataBucket,
  period: string,
  state: string,
): Promise<ReadonlyMap<string, PageIndexRow>> {
  const found = await bucket.getStream(bucketKeys.pagesSnapshot(period, state));
  const rows = new Map<string, PageIndexRow>();
  if (found === null) {
    return rows;
  }
  for await (const row of readNdjsonGz(found.body, PageIndexRowSchema)) {
    rows.set(row.url, row);
  }
  return rows;
}

/**
 * Ensures a saved page-index snapshot exists for `period` (`YYYY-MM` or `YYYY-MM-DD`) by copying
 * the current `pipeline-state/pages/<ST>.ndjson.gz` bytes when absent. Returns true when written.
 */
export async function ensurePageIndexSnapshot(
  bucket: DataBucket,
  period: string,
  state: string,
): Promise<boolean> {
  const dstKey = bucketKeys.pagesSnapshot(period, state);
  if ((await bucket.head(dstKey)) !== null) {
    return false;
  }
  const bytes = await bucket.getBytes(bucketKeys.pages(state));
  if (bytes === null) {
    return false;
  }
  await bucket.putBytes(dstKey, bytes, NDJSON_GZ_TYPE);
  return true;
}

/**
 * Loads the most recent pre-handover page-index snapshot for `state` before `today`, preferring
 * the prior year's December 31 snapshot (`YYYY-12-31`), then prior December (`YYYY-12`), then the
 * prior calendar month (`YYYY-MM`). Returns `undefined` when no snapshot exists.
 */
export async function readPriorPageIndex(
  bucket: DataBucket,
  state: string,
  today: string,
): Promise<ReadonlyMap<string, PageIndexRow> | undefined> {
  const year = Number(today.slice(0, 4));
  const monthNum = Number(today.slice(5, 7));
  if (!Number.isInteger(year) || !Number.isInteger(monthNum)) return undefined;

  const candidates: string[] = [];
  if (monthNum <= 6) {
    const prevYear = String(year - 1);
    candidates.push(`${prevYear}-12-31`, `${prevYear}-12`);
  }
  const prevMonthYear = monthNum === 1 ? year - 1 : year;
  const prevMonthNum = monthNum === 1 ? 12 : monthNum - 1;
  const prevMonth = `${String(prevMonthYear)}-${String(prevMonthNum).padStart(2, '0')}`;
  if (!candidates.includes(prevMonth)) candidates.push(prevMonth);

  for (const period of candidates) {
    const snap = await readPageIndexSnapshot(bucket, period, state);
    if (snap.size > 0) return snap;
  }
  return undefined;
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Writes the state's page index sorted by URL, every row validated. */
export async function writePageIndex(
  bucket: DataBucket,
  state: string,
  rows: readonly PageIndexRow[],
): Promise<void> {
  const sorted = [...rows].sort((a, b) => byString(a.url, b.url));
  await bucket.putBytes(
    bucketKeys.pages(state),
    encodeNdjsonGz(sorted.map((row) => PageIndexRowSchema.parse(row))),
    NDJSON_GZ_TYPE,
  );
}

/** Raw HTTP status carried by a fetched page result, or null when no response was read. */
function rawStatusOf(page: FetchedPage): number | null {
  switch (page.result.kind) {
    case 'ok':
      return page.result.status;
    case 'not_modified':
      return 304;
    case 'challenge':
      return page.result.status;
    case 'error':
      return page.result.status;
    case 'disallowed':
      return null;
  }
}

/** Returns the non-standard HTTP status (e.g. 999) when outside 100-599, else null. */
export function nonStandardStatusOf(page: FetchedPage): number | null {
  const status = rawStatusOf(page);
  return isNonStandardHttpStatus(status) ? status : null;
}

/** The HTTP status a result carries, null when no response was read or status is non-standard. */
function statusOf(page: FetchedPage): number | null {
  return normalizeHttpStatus(rawStatusOf(page));
}

/**
 * The page's row: the response's values when it answered `ok`; the previous body's values when it
 * answered `not_modified`; otherwise the previous row's values with the new status. `fetched_at` is
 * now only on `ok`; `checked_at` is now on `ok` and `not_modified`, else the previous value.
 */
export function indexRow(
  page: FetchedPage,
  previous: PageIndexRow | undefined,
  jurisdictionKey: string,
  selected: boolean,
  reason: string,
  textSha256: string | null,
  now: Date,
): PageIndexRow {
  const at = now.toISOString();
  const answered = page.result.kind === 'ok' || page.result.kind === 'not_modified';
  return PageIndexRowSchema.parse({
    url: page.url,
    host: new URL(page.url).hostname.toLowerCase(),
    jurisdiction_key: jurisdictionKey,
    kind: page.kind,
    status: statusOf(page),
    etag: answered ? page.etag : (previous?.etag ?? null),
    last_modified: answered ? page.lastModified : (previous?.last_modified ?? null),
    raw_sha256: answered ? page.rawSha256 : (previous?.raw_sha256 ?? null),
    text_sha256: textSha256,
    fetched_at: page.result.kind === 'ok' ? at : (previous?.fetched_at ?? null),
    checked_at: answered ? at : (previous?.checked_at ?? null),
    selected,
    reason: reason.slice(0, 100),
  });
}
