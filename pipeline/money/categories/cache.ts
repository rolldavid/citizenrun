// PIPE-money-categories: the contributor classifier's cache (D-946). One line per input hash: the
// model's code, `none` or `ungrounded`, the grounded quote's offsets into the normalised text, the
// model and the scheme and prompt versions. No line holds a text. Read once per run; rewritten
// whole after collect.
import { createHash } from 'node:crypto';
import { DONOR_FIELDS } from '@citizenrun/ai';
import type { DonorField } from '@citizenrun/ai';
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { DONOR_CATEGORY_CODE } from '../../lib/data-files-categories.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../../lib/ndjson.ts';

/** `pipeline-state/funding/categories/cache.ndjson.gz`: not private, permanent. */
export const CATEGORY_CACHE_KEY = 'pipeline-state/funding/categories/cache.ndjson.gz';

const NDJSON_GZ_TYPE = 'application/gzip';

/** The cache's answer for an item whose words show no category. */
export const CACHE_NONE = 'none';
/** The cache's answer for an item whose code the quote did not ground (PIPE-grounding). */
export const CACHE_UNGROUNDED = 'ungrounded';

export const InputHashSchema = z.string().regex(/^[0-9a-f]{64}$/);
const VersionSchema = z.string().regex(/^[A-Za-z0-9.-]{1,40}$/);

export const CategoryCacheEntrySchema = z
  .strictObject({
    hash: InputHashSchema,
    field: z.enum(DONOR_FIELDS),
    code: z.union([
      z.string().regex(DONOR_CATEGORY_CODE),
      z.literal(CACHE_NONE),
      z.literal(CACHE_UNGROUNDED),
    ]),
    quote_start: z.int().min(0).max(1000).nullable(),
    quote_end: z.int().min(0).max(1000).nullable(),
    model: z.string().min(1).max(100).nullable(),
    scheme_version: VersionSchema,
    prompt_version: VersionSchema,
    decided_on: IsoDateSchema,
  })
  .refine(
    (entry) =>
      entry.quote_start === null
        ? entry.quote_end === null
        : entry.quote_end !== null && entry.quote_end > entry.quote_start,
    { message: 'quote offsets come as a pair, end after start' },
  );
export type CategoryCacheEntry = z.infer<typeof CategoryCacheEntrySchema>;

/** The cache, by input hash. */
export type CategoryCache = ReadonlyMap<string, CategoryCacheEntry>;

/**
 * The input hash: SHA-256 of `scheme_version|prompt_version|field|normalised text`. A new scheme or
 * prompt version makes every earlier entry miss.
 */
export function categoryInputHash(
  schemeVersion: string,
  promptVersion: string,
  field: DonorField,
  text: string,
): string {
  return createHash('sha256')
    .update(`${schemeVersion}|${promptVersion}|${field}|${text}`, 'utf8')
    .digest('hex');
}

/** True when the entry names a category (not `none` or `ungrounded`). */
export function isCachedCode(entry: CategoryCacheEntry): boolean {
  return entry.code !== CACHE_NONE && entry.code !== CACHE_UNGROUNDED;
}

/** The whole cache; an absent file is empty. */
export async function readCategoryCache(
  bucket: DataBucket,
): Promise<Map<string, CategoryCacheEntry>> {
  const cache = new Map<string, CategoryCacheEntry>();
  const found = await bucket.getStream(CATEGORY_CACHE_KEY);
  if (found === null) return cache;
  for await (const entry of readNdjsonGz(found.body, CategoryCacheEntrySchema)) {
    cache.set(entry.hash, entry);
  }
  return cache;
}

/** Writes the whole cache in one object, in hash order, each line validated first. */
export async function writeCategoryCache(
  bucket: DataBucket,
  cache: ReadonlyMap<string, CategoryCacheEntry>,
): Promise<void> {
  const entries = [...cache.values()].sort((a, b) =>
    a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0,
  );
  await bucket.putBytes(
    CATEGORY_CACHE_KEY,
    encodeNdjsonGz(entries.map((entry) => CategoryCacheEntrySchema.parse(entry))),
    NDJSON_GZ_TYPE,
  );
}

/** Reads the cache, sets the new entries over it and writes it back; returns the entries written. */
export async function addToCategoryCache(
  bucket: DataBucket,
  additions: readonly CategoryCacheEntry[],
): Promise<number> {
  if (additions.length === 0) return 0;
  const cache = await readCategoryCache(bucket);
  for (const entry of additions) cache.set(entry.hash, CategoryCacheEntrySchema.parse(entry));
  await writeCategoryCache(bucket, cache);
  return cache.size;
}
