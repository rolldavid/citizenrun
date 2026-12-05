// The export store of PIPE-results-state: one dataset id per election date, so
// PIPE-housekeeping's two editions per dataset keep every election's export and the previous
// download of a re-fetched one; the parsed tallies of each export under pipeline-state/results/.
import { gunzipSync, gzipSync } from 'node:zlib';
import { Hex64Schema, IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketKeyError, bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type {
  ContestTally,
  ResultsSourceId,
  ResultsState,
  StateResultsSource,
  StoredExport,
} from './types.ts';

/** The largest export the store takes (results exports stream to the bucket, PIPE-fetch). */
export const EXPORT_MAX_BYTES = 200_000_000;

/** `<same key>.json` beside each stored export. */
export const ExportSidecarSchema = z.strictObject({
  url: z.string().min(1).max(2048),
  fetched_at: IsoInstantSchema,
  sha256: Hex64Schema,
  etag: z.string().max(500).nullable(),
  last_modified: z.string().max(100).nullable(),
  bytes: z.int().min(0),
});
export type ExportSidecar = z.infer<typeof ExportSidecarSchema>;

const ContestTallySchema = z.strictObject({
  contestName: z.string().min(1).max(500),
  jurisdictionText: z.string().min(1).max(200).nullable(),
  districtText: z.string().min(1).max(300).nullable(),
  partyText: z.string().min(1).max(100).nullable(),
  electionLabel: z.string().min(1).max(200).nullable(),
  magnitude: z.int().min(1).max(500).nullable(),
  candidates: z.array(
    z.strictObject({
      name: z.string().min(1).max(300),
      partyText: z.string().min(1).max(100).nullable(),
      votes: z.int().min(0),
      writeIn: z.boolean(),
    }),
  ),
  writeInTotal: z.int().min(0),
});

/** `pipeline-state/results/<ST>/<YYYY-MM-DD>.json.gz`: one export's tallies, its hash and the parser version. */
export const TalliesFileSchema = z.strictObject({
  source_sha256: Hex64Schema,
  parser_version: z.int().min(1),
  tallies: z.array(ContestTallySchema),
});

/** `pipeline-state/results/<ST>/listing.json`: the newest date listing of a source that has one. */
export const ListingFileSchema = z.strictObject({
  listed_at: IsoInstantSchema,
  dates: z.array(IsoDateSchema),
});
export type ListingFile = z.infer<typeof ListingFileSchema>;

const STATE = /^[A-Z]{2}$/;
const DATASET_KEY = /^datasets\/([a-z-]+)-(\d{8})\/(\d{4}-\d{2}-\d{2})\/([^/]+)\.json$/;

function compactDate(date: string): string {
  return IsoDateSchema.parse(date).replaceAll('-', '');
}

function isoOfCompact(compact: string): string {
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}

/** The listing's key; bucket.ts has no builder for it, so the state code is checked here. */
function listingKey(state: ResultsState): string {
  if (!STATE.test(state)) {
    throw new BucketKeyError('not a valid state code');
  }
  return `pipeline-state/results/${state}/listing.json`;
}

/** A file name the bucket keys accept: every character outside `A-Za-z0-9._-` becomes `_`. */
export function storedFileName(original: string): string {
  const cleaned = original.replace(/[^A-Za-z0-9._-]/gu, '_').replace(/^\./u, '_');
  return cleaned.slice(0, 200);
}

export function exportKey(
  source: ResultsSourceId,
  electionDate: string,
  downloadDate: string,
  fileName: string,
): string {
  return bucketKeys.dataset(`${source}-${compactDate(electionDate)}`, downloadDate, fileName);
}

export async function readListing(
  ctx: RunContext,
  state: ResultsState,
): Promise<{ readonly listed_at: string; readonly dates: readonly string[] } | null> {
  return ctx.bucket.getJson(listingKey(state), ListingFileSchema);
}

/** listed_at = ctx.now as an ISO instant. */
export async function writeListing(
  ctx: RunContext,
  state: ResultsState,
  dates: readonly string[],
): Promise<void> {
  await ctx.bucket.putJson(
    listingKey(state),
    { listed_at: ctx.now.toISOString(), dates: [...dates] },
    ListingFileSchema,
  );
}

/**
 * Downloads one election date's export into the store (an `adapter`-class request, so the fetch
 * layer's election-night refusal applies), conditional on the stored copy of the same URL. Null
 * when not modified or not published (404, or a status `notPublished` names); ResultsFetchError when the fetch layer refused or failed.
 */
export async function downloadExport(
  ctx: RunContext,
  source: Pick<StateResultsSource, 'id' | 'state'>,
  input: {
    readonly date: string;
    readonly url: string;
    readonly fileName: string;
    readonly previous: StoredExport | null;
    /** Statuses that mean the host has no export for the date (default 404; S3 answers 403 for a missing key). */
    readonly notPublished?: readonly number[];
  },
): Promise<StoredExport | null> {
  const key = exportKey(source.id, input.date, ctx.today, storedFileName(input.fileName));
  const previous =
    input.previous !== null && input.previous.url === input.url ? input.previous : null;
  const result = await ctx.fetcher.download(
    {
      url: input.url,
      class: 'adapter',
      state: source.state,
      maxBytes: EXPORT_MAX_BYTES,
      ...(previous === null
        ? {}
        : { conditional: { etag: previous.etag, lastModified: previous.lastModified } }),
    },
    key,
  );
  switch (result.kind) {
    case 'ok': {
      const fetchedAt = ctx.now.toISOString();
      await ctx.bucket.putJson(
        `${key}.json`,
        {
          url: input.url,
          fetched_at: fetchedAt,
          sha256: result.sha256,
          etag: result.etag,
          last_modified: result.lastModified,
          bytes: result.bytes,
        },
        ExportSidecarSchema,
      );
      return {
        date: input.date,
        objectKey: key,
        url: input.url,
        sha256: result.sha256,
        etag: result.etag,
        lastModified: result.lastModified,
        fetchedAt,
      };
    }
    case 'not_modified':
      return null;
    case 'error':
      if (result.status !== null && (input.notPublished ?? [404]).includes(result.status)) {
        return null;
      }
      throw new ResultsFetchError(source.id, result.reason);
    case 'disallowed':
      throw new ResultsFetchError(source.id, result.reason);
    case 'challenge':
      throw new ResultsFetchError(source.id, 'challenge');
  }
}

/** The newest download per election date. */
export async function listStoredExports(
  ctx: RunContext,
  source: Pick<StateResultsSource, 'id'>,
): Promise<readonly StoredExport[]> {
  const newest = new Map<string, { download: string; sidecarKey: string }>();
  for await (const object of ctx.bucket.list(`${bucketKeys.datasetsRoot()}${source.id}-`)) {
    const match = DATASET_KEY.exec(object.key);
    if (match === null || match[1] !== source.id) continue;
    const date = isoOfCompact(match[2] ?? '');
    const download = match[3] ?? '';
    const known = newest.get(date);
    if (known === undefined || download > known.download) {
      newest.set(date, { download, sidecarKey: object.key });
    }
  }
  const stored: StoredExport[] = [];
  for (const [date, { sidecarKey }] of [...newest].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const sidecar = await ctx.bucket.getJson(sidecarKey, ExportSidecarSchema);
    if (sidecar === null) continue;
    stored.push({
      date,
      objectKey: sidecarKey.slice(0, -'.json'.length),
      url: sidecar.url,
      sha256: sidecar.sha256,
      etag: sidecar.etag,
      lastModified: sidecar.last_modified,
      fetchedAt: sidecar.fetched_at,
    });
  }
  return stored;
}

async function readCachedTallies(
  ctx: RunContext,
  key: string,
): Promise<z.infer<typeof TalliesFileSchema> | null> {
  const bytes = await ctx.bucket.getBytes(key);
  if (bytes === null) return null;
  try {
    return TalliesFileSchema.parse(JSON.parse(gunzipSync(bytes).toString('utf8')));
  } catch {
    // A cache that cannot be read is parsed again and rewritten.
    return null;
  }
}

/** The tallies of one stored export: the cache when its hash and parser version match, else a fresh parse that rewrites the cache. */
export async function readTallies(
  ctx: RunContext,
  source: StateResultsSource,
  stored: StoredExport,
): Promise<readonly ContestTally[]> {
  const key = bucketKeys.resultsState(source.state, stored.date);
  const cached = await readCachedTallies(ctx, key);
  if (
    cached !== null &&
    cached.source_sha256 === stored.sha256 &&
    cached.parser_version === source.parserVersion
  ) {
    return cached.tallies;
  }
  const raw = await ctx.bucket.getBytes(stored.objectKey);
  if (raw === null) {
    throw new ResultsFormatError(source.id, 'the stored export is missing');
  }
  const tallies = await source.parse(raw, stored.date);
  const file = TalliesFileSchema.parse({
    source_sha256: stored.sha256,
    parser_version: source.parserVersion,
    tallies,
  });
  await ctx.bucket.putBytes(
    key,
    new Uint8Array(gzipSync(Buffer.from(JSON.stringify(file), 'utf8'))),
    'application/gzip',
  );
  return file.tallies;
}
