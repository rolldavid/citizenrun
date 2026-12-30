// Sanitized crawl failure quarantine for rotating state crawls and daily crawl shards.
// Quarantines malformed items without skipping neighboring authorities, persists a deterministic
// sanitized failure fingerprint (strictly zero personal data, URLs, or secrets), reader version,
// and last successful step, and enables rerunning only unfinished scopes.
import { createHash } from 'node:crypto';
import { IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';

/** Current crawl reader revision; bumping this causes quarantined items to be retried. */
export const CRAWL_READER_VERSION = '2026-12-29.1';

export const CrawlStepSchema = z.enum([
  'none',
  'select',
  'fetch',
  'discover',
  'decode',
  'parse',
  'extract',
  'commit',
  'rebuild',
]);
export type CrawlStep = z.infer<typeof CrawlStepSchema>;

export const CrawlScopeKindSchema = z.enum([
  'site',
  'body_page',
  'listed_page',
  'daily_site',
  'daily_page',
]);
export type CrawlScopeKind = z.infer<typeof CrawlScopeKindSchema>;

const SAFE_TOKEN = /^[A-Za-z0-9_.:-]{1,80}$/;
const SAFE_AUTHORITY = /^[A-Za-z0-9_.:-]{1,120}$/;
const SAFE_READER_VERSION = /^[A-Za-z0-9._-]{1,40}$/;
const HEX16 = /^[0-9a-f]{16}$/;
const HEX24 = /^[0-9a-f]{24}$/;

/** Patterns that must never appear in persisted quarantine metadata. */
const SENSITIVE_PATTERN = /@|:\/\/|bearer\s|token=|password=|secret=|\b\d{3}-\d{2}-\d{4}\b/i;

function assertSafeToken(value: string, fallback: string, maxLen = 64): string {
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9_.:-]/g, '_')
    .slice(0, maxLen);
  if (cleaned === '' || SENSITIVE_PATTERN.test(value) || !SAFE_TOKEN.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

/**
 * Extracts only a safe error class name and optional machine code (never raw error messages,
 * stack traces, URLs, query parameters, emails, or tokens).
 */
export function sanitizeErrorClass(error: unknown): {
  readonly errorClass: string;
  readonly errorCode: string | null;
} {
  if (error instanceof Error) {
    const errorClass = assertSafeToken(error.name || 'Error', 'Error', 64);
    const rawCode =
      'code' in error && typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : null;
    const errorCode =
      rawCode !== null && !SENSITIVE_PATTERN.test(rawCode)
        ? assertSafeToken(rawCode, 'ERR', 32)
        : null;
    return { errorClass, errorCode };
  }
  return { errorClass: 'UnknownError', errorCode: null };
}

/** Deterministic 16-hex hash of an item identifier (such as a URL or authority item key). */
export function hashItemKey(itemKey: string): string {
  return createHash('sha256').update(itemKey, 'utf8').digest('hex').slice(0, 16);
}

/** Safe authority identifier (e.g. `census:340000` or `site_key`); hashes if unsafe. */
export function sanitizeAuthorityKey(authorityKey: string): string {
  if (
    authorityKey !== '' &&
    authorityKey.length <= 120 &&
    !SENSITIVE_PATTERN.test(authorityKey) &&
    SAFE_AUTHORITY.test(authorityKey)
  ) {
    return authorityKey;
  }
  return `hash:${hashItemKey(authorityKey)}`;
}

export const QuarantinedItemSchema = z.strictObject({
  fingerprint: z.string().regex(HEX24),
  scope_kind: CrawlScopeKindSchema,
  state: StateCodeSchema,
  authority_key: z.string().regex(SAFE_AUTHORITY),
  item_hash: z.string().regex(HEX16),
  error_class: z.string().regex(SAFE_TOKEN),
  error_code: z.string().regex(SAFE_TOKEN).nullable(),
  failed_step: CrawlStepSchema,
  last_successful_step: CrawlStepSchema,
  reader_version: z.string().regex(SAFE_READER_VERSION),
  first_failed_at: IsoInstantSchema,
  last_failed_at: IsoInstantSchema,
  occurrences: z.int().min(1),
});
export type QuarantinedItem = z.infer<typeof QuarantinedItemSchema>;

export const CrawlQuarantineFileSchema = z.strictObject({
  version: z.literal(1),
  scope_id: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
  updated_at: IsoInstantSchema,
  reader_version: z.string().regex(SAFE_READER_VERSION),
  items: z.array(QuarantinedItemSchema),
  completed_scopes: z.array(z.string().regex(SAFE_AUTHORITY)),
  unfinished_scopes: z.array(z.string().regex(SAFE_AUTHORITY)),
});
export type CrawlQuarantineFile = z.infer<typeof CrawlQuarantineFileSchema>;

/**
 * Builds a deterministic, strictly sanitized quarantine record for one malformed/failing item.
 */
export function buildQuarantinedItem(input: {
  readonly scopeKind: CrawlScopeKind;
  readonly state: string;
  readonly authorityKey: string;
  readonly itemKey: string;
  readonly failedStep: CrawlStep;
  readonly lastSuccessfulStep: CrawlStep;
  readonly error: unknown;
  readonly readerVersion?: string;
  readonly now: Date;
  readonly previous?: QuarantinedItem | null;
}): QuarantinedItem {
  const readerVersion = assertSafeToken(
    input.readerVersion ?? CRAWL_READER_VERSION,
    CRAWL_READER_VERSION,
    40,
  );
  const authorityKey = sanitizeAuthorityKey(input.authorityKey);
  const itemHash = hashItemKey(input.itemKey);
  const { errorClass, errorCode } = sanitizeErrorClass(input.error);
  const fingerprint = createHash('sha256')
    .update(
      [
        input.scopeKind,
        input.state,
        authorityKey,
        itemHash,
        input.failedStep,
        errorClass,
        errorCode ?? 'none',
        readerVersion,
      ].join('|'),
      'utf8',
    )
    .digest('hex')
    .slice(0, 24);
  const nowIso = input.now.toISOString();
  const samePrevious =
    input.previous !== null &&
    input.previous !== undefined &&
    input.previous.fingerprint === fingerprint;
  return QuarantinedItemSchema.parse({
    fingerprint,
    scope_kind: input.scopeKind,
    state: input.state,
    authority_key: authorityKey,
    item_hash: itemHash,
    error_class: errorClass,
    error_code: errorCode,
    failed_step: input.failedStep,
    last_successful_step: input.lastSuccessfulStep,
    reader_version: readerVersion,
    first_failed_at: samePrevious ? input.previous.first_failed_at : nowIso,
    last_failed_at: nowIso,
    occurrences: samePrevious ? input.previous.occurrences + 1 : 1,
  });
}

/**
 * True when an item is currently quarantined under the active `readerVersion`.
 * Changing `readerVersion` automatically lifts quarantine so a fixed reader re-attempts the item.
 */
export function isQuarantinedForReader(
  file: CrawlQuarantineFile | null,
  itemKey: string,
  readerVersion: string = CRAWL_READER_VERSION,
): boolean {
  if (file === null) return false;
  const itemHash = hashItemKey(itemKey);
  return file.items.some(
    (entry) => entry.item_hash === itemHash && entry.reader_version === readerVersion,
  );
}

/**
 * Filters a list of scopes to only those unfinished in the previous run (not yet completed, or
 * previously quarantined under an older reader version that has since changed).
 */
export function selectUnfinishedScopes<T>(
  scopes: readonly T[],
  keyOf: (scope: T) => string,
  previous: CrawlQuarantineFile | null,
  readerVersion: string = CRAWL_READER_VERSION,
): T[] {
  if (previous === null) return [...scopes];
  const completed = new Set(previous.completed_scopes);
  const retryableAfterReaderBump = new Set(
    previous.items
      .filter((entry) => entry.reader_version !== readerVersion)
      .map((entry) => entry.authority_key),
  );
  return scopes.filter((scope) => {
    const key = sanitizeAuthorityKey(keyOf(scope));
    if (retryableAfterReaderBump.has(key)) return true;
    return !completed.has(key);
  });
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

export function mergeQuarantineFile(input: {
  readonly scopeId: string;
  readonly previous: CrawlQuarantineFile | null;
  readonly newItems: readonly QuarantinedItem[];
  readonly completedScopes: Iterable<string>;
  readonly unfinishedScopes: Iterable<string>;
  readonly readerVersion?: string;
  readonly now: Date;
}): CrawlQuarantineFile {
  const readerVersion = assertSafeToken(
    input.readerVersion ?? CRAWL_READER_VERSION,
    CRAWL_READER_VERSION,
    40,
  );
  const byItem = new Map<string, QuarantinedItem>();
  for (const item of input.previous?.items ?? []) {
    if (item.reader_version === readerVersion) {
      byItem.set(`${item.scope_kind}|${item.item_hash}`, item);
    }
  }
  const completed = new Set<string>(
    [...(input.previous?.completed_scopes ?? []), ...input.completedScopes].map(
      sanitizeAuthorityKey,
    ),
  );
  for (const item of input.newItems) {
    byItem.set(`${item.scope_kind}|${item.item_hash}`, item);
    completed.delete(item.authority_key);
  }
  const unfinished = new Set<string>();
  for (const scope of input.unfinishedScopes) {
    const safe = sanitizeAuthorityKey(scope);
    if (!completed.has(safe)) unfinished.add(safe);
  }
  for (const item of byItem.values()) {
    unfinished.add(item.authority_key);
  }
  return CrawlQuarantineFileSchema.parse({
    version: 1,
    scope_id: input.scopeId,
    updated_at: input.now.toISOString(),
    reader_version: readerVersion,
    items: [...byItem.values()].sort(
      (a, b) => byteOrder(a.authority_key, b.authority_key) || byteOrder(a.item_hash, b.item_hash),
    ),
    completed_scopes: [...completed].sort(byteOrder),
    unfinished_scopes: [...unfinished].sort(byteOrder),
  });
}

export async function readStateQuarantine(
  bucket: DataBucket,
  state: string,
): Promise<CrawlQuarantineFile | null> {
  try {
    return await bucket.getJson(bucketKeys.crawlQuarantine(state), CrawlQuarantineFileSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

export async function writeStateQuarantine(
  bucket: DataBucket,
  state: string,
  file: CrawlQuarantineFile,
): Promise<void> {
  await bucket.putJson(bucketKeys.crawlQuarantine(state), file, CrawlQuarantineFileSchema);
}

export async function readDailyShardQuarantine(
  bucket: DataBucket,
  shardKey: string,
): Promise<CrawlQuarantineFile | null> {
  try {
    return await bucket.getJson(
      bucketKeys.crawlDailyQuarantine(shardKey),
      CrawlQuarantineFileSchema,
    );
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

export async function writeDailyShardQuarantine(
  bucket: DataBucket,
  shardKey: string,
  file: CrawlQuarantineFile,
): Promise<void> {
  await bucket.putJson(bucketKeys.crawlDailyQuarantine(shardKey), file, CrawlQuarantineFileSchema);
}
