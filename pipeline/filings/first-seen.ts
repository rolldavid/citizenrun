// When each filing key of a source was first seen (D-945): `pipeline-state/filings/first-seen/
// <source>.json.gz` holds every key of the source's `full` snapshots with the `fetched_at` of the
// first snapshot that held it. A key seen again keeps its first time. The keys carry names, so the
// file stays in the home and no line logs a key (D-116).
import { gunzipSync, gzipSync } from 'node:zlib';
import { IsoInstantSchema, SlugSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';

export const FirstSeenFileSchema = z.strictObject({
  version: z.literal(1),
  source: SlugSchema,
  /** Each filing key and the instant of the first `full` snapshot that held it. */
  keys: z.record(z.string().min(1).max(2000), IsoInstantSchema),
});
export type FirstSeenFile = z.infer<typeof FirstSeenFileSchema>;

/** `pipeline-state/filings/first-seen/<source>.json.gz`. */
export function firstSeenKey(source: string): string {
  return `pipeline-state/filings/first-seen/${SlugSchema.parse(source)}.json.gz`;
}

/** The source's file, or an empty one when it is absent or does not read. */
export async function readFirstSeen(bucket: DataBucket, source: string): Promise<FirstSeenFile> {
  const empty: FirstSeenFile = { version: 1, source, keys: {} };
  const bytes = await bucket.getBytes(firstSeenKey(source));
  if (bytes === null) {
    return empty;
  }
  try {
    const parsed = FirstSeenFileSchema.safeParse(JSON.parse(gunzipSync(bytes).toString('utf8')));
    return parsed.success && parsed.data.source === source ? parsed.data : empty;
  } catch {
    return empty;
  }
}

/**
 * Pure: the file with each key of `keys` not yet in it added at `fetchedAt`, and how many were
 * added. A key already in the file keeps its first time, even when `fetchedAt` is earlier.
 */
export function addFirstSeen(
  file: FirstSeenFile,
  keys: readonly string[],
  fetchedAt: string,
): { file: FirstSeenFile; added: number } {
  const merged: Record<string, string> = { ...file.keys };
  let added = 0;
  for (const key of keys) {
    if (merged[key] === undefined) {
      merged[key] = fetchedAt;
      added += 1;
    }
  }
  return { file: { version: 1, source: file.source, keys: merged }, added };
}

/** The keys sorted in byte order, so an unchanged file is written with the same bytes. */
function sortedKeys(keys: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(keys).sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
  );
}

/**
 * After a `full` snapshot: adds each of its keys not yet seen with the snapshot's `fetched_at`
 * and returns how many were new. Writes nothing when no key is new.
 */
export async function recordFirstSeen(
  bucket: DataBucket,
  input: { source: string; keys: readonly string[]; fetchedAt: string },
): Promise<{ added: number; total: number }> {
  const before = await readFirstSeen(bucket, input.source);
  const { file, added } = addFirstSeen(before, input.keys, input.fetchedAt);
  if (added > 0) {
    const value = FirstSeenFileSchema.parse({ ...file, keys: sortedKeys(file.keys) });
    await bucket.putBytes(
      firstSeenKey(input.source),
      gzipSync(Buffer.from(JSON.stringify(value), 'utf8')),
      'application/gzip',
    );
  }
  return { added, total: Object.keys(file.keys).length };
}
