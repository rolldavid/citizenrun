// The batch files under `ai-batches/` (PIPE-bucket-layout, D-284): the manifest written before its
// batch exists and copied once it does, the open marker, and the results as received.
import { CHARS_PER_TOKEN, PROMPT_TOKEN_LIMIT } from '@citizenrun/ai';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import { BatchIdSchema, ManifestSchema, PageManifestSchema } from './manifest.ts';
import type { Manifest, PageManifest } from './manifest.ts';

export {
  ManifestSchema,
  PageManifestItemSchema as ManifestItemSchema,
  PageManifestSchema,
} from './manifest.ts';
export type { Manifest, PageManifestItem as ManifestItem, PageManifest } from './manifest.ts';

/**
 * A page item's id (40 hex and the pass), a label item's (PC12B-53), a minutes pass's or a donor
 * category request's.
 */
const CustomIdSchema = z
  .string()
  .regex(/^([0-9a-f]{40}[AB]|[LM][0-9a-f]{40}[AB]|[SWTD][0-9a-f]{40})$/);

export const OpenMarkerSchema = z.strictObject({
  batch_id: BatchIdSchema,
  created_at: IsoInstantSchema,
  purpose: z.enum(['extract', 'calibration', 'labels', 'donors', 'minutes']),
  items: z.int().min(1).max(10_000),
});

export const UsageSchema = z.strictObject({
  inputTokens: z.int().min(0),
  outputTokens: z.int().min(0),
  cacheWrite5mTokens: z.int().min(0),
  cacheWrite1hTokens: z.int().min(0),
  cacheReadTokens: z.int().min(0),
});

/**
 * The longest text the API can cite: a cited text is a span of a document the request carried, and
 * no request goes out estimated above PROMPT_TOKEN_LIMIT tokens of CHARS_PER_TOKEN characters
 * (D-282). The API may cite a whole provision or table, so the results keep the span as received;
 * what a findings file keeps of it is capped there.
 */
export const CITED_TEXT_MAX_CHARS = PROMPT_TOKEN_LIMIT * CHARS_PER_TOKEN;

const OutcomeSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('end_turn'),
    blocks: z.array(
      z.strictObject({
        text: z.string().max(50_000),
        citedTexts: z.array(z.string().max(CITED_TEXT_MAX_CHARS)),
      }),
    ),
    usage: UsageSchema,
  }),
  z.strictObject({ kind: z.literal('refusal'), usage: UsageSchema }),
  z.strictObject({ kind: z.literal('max_tokens'), usage: UsageSchema }),
  z.strictObject({
    kind: z.literal('other_stop'),
    stopReason: z.string().max(100),
    usage: UsageSchema,
  }),
]);

/** One line of `results.jsonl.gz`: `AiBatchResult` as zod. It holds the answer, never the page sent. */
export const BatchResultLineSchema = z.discriminatedUnion('type', [
  z.strictObject({
    customId: CustomIdSchema,
    type: z.literal('succeeded'),
    outcome: OutcomeSchema,
  }),
  z.strictObject({
    customId: CustomIdSchema,
    type: z.literal('errored'),
    errorType: z.string().max(100),
  }),
  z.strictObject({ customId: CustomIdSchema, type: z.literal('canceled') }),
  z.strictObject({ customId: CustomIdSchema, type: z.literal('expired') }),
]);

export type OpenMarker = z.infer<typeof OpenMarkerSchema>;
export type BatchResultLine = z.infer<typeof BatchResultLineSchema>;

const OPEN_MARKER_SUFFIX = '.json';

export async function writeManifest(
  bucket: DataBucket,
  key: string,
  manifest: Manifest,
): Promise<void> {
  await bucket.putJson(key, manifest, ManifestSchema);
}

export async function readManifest(bucket: DataBucket, key: string): Promise<Manifest | null> {
  return bucket.getJson(key, ManifestSchema);
}

/** A page manifest; a label manifest at the key fails its parse. */
export async function readPageManifest(
  bucket: DataBucket,
  key: string,
): Promise<PageManifest | null> {
  return bucket.getJson(key, PageManifestSchema);
}

/** `ai-batches/open/<batch id>.json`. */
export async function writeOpenMarker(bucket: DataBucket, marker: OpenMarker): Promise<void> {
  await bucket.putJson(bucketKeys.aiBatchOpen(marker.batch_id), marker, OpenMarkerSchema);
}

/** The batch ids that have an open marker, in key order. */
export async function listOpenMarkers(bucket: DataBucket): Promise<string[]> {
  const prefix = bucketKeys.aiBatchOpenPrefix();
  const keys: string[] = [];
  for await (const info of bucket.list(prefix)) {
    if (info.key.endsWith(OPEN_MARKER_SUFFIX) && !info.key.slice(prefix.length).includes('/')) {
      keys.push(info.key);
    }
  }
  keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return keys.map((key) => key.slice(prefix.length, -OPEN_MARKER_SUFFIX.length));
}

/** `ai-batches/<batch id>/results.jsonl.gz`, each line validated first. */
export async function writeBatchResults(
  bucket: DataBucket,
  batchId: string,
  lines: readonly BatchResultLine[],
): Promise<void> {
  const rows = lines.map((line) => BatchResultLineSchema.parse(line));
  await bucket.putBytes(
    bucketKeys.aiBatchResults(batchId),
    encodeNdjsonGz(rows),
    'application/gzip',
  );
}

/** The results lines, or null when the object is absent. */
export async function readBatchResults(
  bucket: DataBucket,
  batchId: string,
): Promise<BatchResultLine[] | null> {
  const found = await bucket.getStream(bucketKeys.aiBatchResults(batchId));
  if (found === null) {
    return null;
  }
  const lines: BatchResultLine[] = [];
  for await (const line of readNdjsonGz(found.body, BatchResultLineSchema)) {
    lines.push(line);
  }
  return lines;
}
