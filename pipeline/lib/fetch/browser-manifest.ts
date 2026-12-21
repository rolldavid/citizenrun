// The browser path's provenance rows (PIPE-browser, D-1005): one per rendered page, download or
// mirror read. Parallel collect jobs write per-shard files under the same run. A row never holds
// a body, a cookie or a header value: its schema has no field for one.
import { gunzipSync, gzipSync } from 'node:zlib';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../bucket.ts';
import type { DataBucket } from '../bucket.ts';
import type { BrowserManifestRow, ManifestWriter } from './types.ts';

const ManifestUrlSchema = z.url().max(4096);

export const BrowserManifestRowSchema = z.strictObject({
  source_id: z.string().min(1).max(200).nullable(),
  url: ManifestUrlSchema,
  final_url: ManifestUrlSchema,
  fetched_at: IsoInstantSchema,
  via: z.enum(['http', 'browser', 'browser_local', 'wayback', 'corpus_law']),
  user_agent: z.string().min(1).max(400),
  status: z.int().min(0).max(999).nullable(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  bytes: z.int().min(0).nullable(),
  content_type: z.string().max(200).nullable(),
  key: z.string().min(1).max(1024).nullable(),
  capture: z.strictObject({ url: ManifestUrlSchema, captured_at: IsoInstantSchema }).nullable(),
  run_id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
});

const NDJSON_GZ_TYPE = 'application/gzip';

/** A manifest writer that also hands back its run id and the rows added so far. */
export type RunManifestWriter = ManifestWriter & {
  readonly runId: string;
  rows(): readonly BrowserManifestRow[];
};

/**
 * Collects one run's rows. `add` refuses a row that fails the schema; `flush` writes every row
 * added so far to the run's key (each flush writes the whole file again), and a run with no row
 * writes nothing.
 */
export function createManifestWriter(
  bucket: DataBucket,
  runId: string,
  shard?: number,
): RunManifestWriter {
  const key =
    shard === undefined
      ? bucketKeys.browserManifest(runId)
      : bucketKeys.browserManifestPart(runId, shard);
  const rows: BrowserManifestRow[] = [];
  let written = 0;
  return {
    runId,
    add(row) {
      rows.push(BrowserManifestRowSchema.parse(row));
    },
    async flush() {
      if (rows.length === 0 || rows.length === written) {
        return;
      }
      const count = rows.length;
      const text = `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
      await bucket.putBytes(
        key,
        new Uint8Array(gzipSync(Buffer.from(text, 'utf8'))),
        NDJSON_GZ_TYPE,
      );
      written = count;
    },
    rows() {
      return [...rows];
    },
  };
}

/** Keep the original single-file layout readable. Collect jobs finish in arbitrary order. */
export async function readManifest(
  bucket: DataBucket,
  runId: string,
): Promise<BrowserManifestRow[]> {
  const rows = await readFileRows(bucket, bucketKeys.browserManifest(runId));
  const prefix = bucketKeys.browserManifestParts(runId);
  const shards: number[] = [];
  for await (const info of bucket.list(prefix)) {
    const match = /^(0|[1-9]\d*)\.ndjson\.gz$/.exec(info.key.slice(prefix.length));
    if (match) shards.push(Number(match[1]));
  }
  for (const shard of shards.sort((a, b) => a - b)) {
    const part = await readFileRows(bucket, bucketKeys.browserManifestPart(runId, shard));
    for (const row of part) rows.push(row);
  }
  return rows;
}

async function readFileRows(bucket: DataBucket, key: string): Promise<BrowserManifestRow[]> {
  const bytes = await bucket.getBytes(key);
  if (bytes === null) {
    return [];
  }
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line): BrowserManifestRow => BrowserManifestRowSchema.parse(JSON.parse(line)));
}
