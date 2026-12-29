// Whether a watched page changed (PIPE-page-selection, D-945 item 2): the change hash of its main
// text without the host's boilerplate, and the classification of one daily check against the
// page's crawl index row. The raw bytes, the headers and the HTTP date never decide a change.
import { createHash } from 'node:crypto';
import { Hex64Schema, IsoInstantSchema, SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { FetchResult } from '../lib/fetch/types.ts';
import { stripBoilerplate } from './boilerplate.ts';
import { CRAWL_CATEGORIES, WATCHED_PAGE_KINDS } from './change-events.ts';

/** True when an HTTP status is an integer outside the standard 100-599 range (for example 999). */
export function isNonStandardHttpStatus(status: number | null | undefined): status is number {
  return typeof status === 'number' && Number.isInteger(status) && (status < 100 || status > 599);
}

/** Keeps standard HTTP 100-599 statuses; maps non-standard statuses (such as 999) to null. */
export function normalizeHttpStatus(status: number | null | undefined): number | null {
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599) {
    return null;
  }
  return status;
}

/** True when skipped items exceed the red threshold: more than 2 items and more than 2 in 100. */
export function exceedsSkippedItemLimit(skipped: number, total: number): boolean {
  return skipped > 2 && total > 0 && skipped * 100 > total * 2;
}

const StandardHttpStatusSchema = z.preprocess(
  (value) => (isNonStandardHttpStatus(value as number | null | undefined) ? null : value),
  z.int().min(100).max(599).nullable(),
);

/** One row of the daily crawl's page index, `pipeline-state/crawl/index/<shard key>.ndjson.gz`. */
export const CrawlPageSchema = z.strictObject({
  url: SafeUrlSchema,
  host: z.string().min(1),
  site_key: z.string().min(1),
  state: StateCodeSchema, // 'US' for a national registry entry
  category: z.enum(CRAWL_CATEGORIES),
  page_kind: z.enum(WATCHED_PAGE_KINDS),
  etag: z.string().nullable(), // from the last answer with a body, for If-None-Match
  last_modified: z.string().nullable(), // from the last answer with a body, for If-Modified-Since
  change_sha256: Hex64Schema.nullable(), // null before the first good check and after `gone`
  text_sha256: Hex64Schema.nullable(), // the cleaned text stored at cache/text/ when it last changed
  checked_at: IsoInstantSchema.nullable(), // the last `200` or `304`
  last_changed_at: IsoInstantSchema.nullable(), // the last `new` or `changed`
  consecutive_failures: z.int().min(0), // checks in a row that gave no page
  last_status: StandardHttpStatusSchema, // 304 for not modified; null when nothing answered or non-standard
});
export type CrawlPage = z.infer<typeof CrawlPageSchema>;

export type CheckResult = 'new' | 'changed' | 'unchanged' | 'gone_once' | 'gone' | 'error';

/** The statuses that say a page is gone; two on consecutive days make a `gone` event. */
const GONE_STATUSES: ReadonlySet<number> = new Set([404, 410]);

/**
 * SHA-256 of the text's lines without the host's boilerplate lines, each line normalised (NFC,
 * whitespace collapsed, trimmed), joined by `\n`. Digits are kept: a new fee or date is a change.
 */
export function changeHash(text: string, boilerplate: ReadonlySet<string>): string {
  return createHash('sha256').update(stripBoilerplate(text, boilerplate), 'utf8').digest('hex');
}

/**
 * One check of a watched page (D-945): `not_modified` is `unchanged`; an `ok` answer with a hash is
 * `new` when the row has no change hash, `unchanged` when the hash is the row's and `changed`
 * otherwise; an `ok` answer without a hash (no text) is `error`. A 404 or 410 on a page with a
 * known hash is `gone_once`, and `gone` when the row's last status was also 404 or 410 (the day
 * before); the daily crawl then clears the row's change hash, so a page that stays gone is an
 * `error` from then on and one that comes back is `new`. Any other answer, and a refusal, is
 * `error`: a page that answered an error is not changed.
 */
export function classify(
  prev: CrawlPage | null,
  result: FetchResult,
  hash: string | null,
): CheckResult {
  switch (result.kind) {
    case 'not_modified':
      return 'unchanged';
    case 'ok':
      if (hash === null) {
        return 'error';
      }
      if (prev === null || prev.change_sha256 === null) {
        return 'new';
      }
      return prev.change_sha256 === hash ? 'unchanged' : 'changed';
    case 'error':
      if (result.status === null || !GONE_STATUSES.has(result.status)) {
        return 'error';
      }
      if (prev === null || prev.change_sha256 === null) {
        return 'error';
      }
      return prev.last_status !== null && GONE_STATUSES.has(prev.last_status)
        ? 'gone'
        : 'gone_once';
    case 'challenge':
    case 'disallowed':
      return 'error';
  }
}
