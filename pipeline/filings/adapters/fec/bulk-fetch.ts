// Downloads of the FEC's per-cycle bulk zips for the filings adapters (PIPE-adapter-fec): each zip
// goes through `Fetcher.download` straight into its `raw/filings/US/<date>/<source>/` key with the
// stored validators, never through `Fetcher.fetch` and its public cache, because the candidate and
// committee masters hold mailing addresses (D-084). An unchanged file costs one 304.
import { bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { FetchResult } from '../../../lib/fetch/types.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { fecBulkUrl, cycleSuffix } from '../../../sources/fec/common.ts';
import {
  FilingSidecarSchema,
  newestArchivedSnapshot,
  readRawBody,
  recordRawSnapshot,
} from '../../raw-snapshot.ts';
import { FilingFetchError } from '../../types.ts';
import type { RawSnapshot } from '../../types.ts';

/** The URL of one cycle's bulk zip: `cn`, `ccl` or `cm` and the cycle's two digits. */
export function bulkZipUrl(prefix: 'cn' | 'ccl' | 'cm', cycle: number): string {
  return fecBulkUrl(cycle, `${prefix}${cycleSuffix(cycle)}.zip`);
}

/** The validators of a source's last stored copy, sent only for the URL they came from. */
export type StoredValidators = {
  readonly url: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
};

/** A bulk file the FEC answers 404 for: not posted yet. */
export class BulkNotPostedError extends FilingFetchError {
  constructor() {
    super('fetch_failed');
  }
}

/** The FilingFetchError of a refused or failed download. */
export function bulkFetchError(result: Exclude<FetchResult, { kind: 'ok' }>): FilingFetchError {
  if (result.kind === 'error' && result.status === 404) {
    return new BulkNotPostedError();
  }
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

/**
 * Downloads `url` into `raw/filings/US/<UTC date>/<source>/<HHMMSS>Z.zip` with conditional headers
 * when `previous` is the same URL, and writes its sidecar. Null when the server answers not modified.
 */
export async function downloadBulkZip(
  run: RunContext,
  input: { source: string; url: string; previous: StoredValidators | null },
): Promise<RawSnapshot | null> {
  const iso = run.now.toISOString();
  const bodyKey = bucketKeys.rawFilings(
    'US',
    iso.slice(0, 10),
    input.source,
    iso.slice(11, 19).replaceAll(':', ''),
    'zip',
  );
  const previous = input.previous;
  const conditional =
    previous !== null && previous.url === input.url
      ? { etag: previous.etag, lastModified: previous.lastModified }
      : undefined;
  const result = await run.fetcher.download(
    {
      url: input.url,
      // www.fec.gov is a dataset host: its bulk files are fetched in that class (12b 1.7 rule 1).
      class: 'dataset',
      purpose: `snapshot:${input.source}`,
      ...(conditional === undefined ? {} : { conditional }),
    },
    bodyKey,
  );
  if (result.kind === 'not_modified') {
    return null;
  }
  if (result.kind !== 'ok') {
    throw bulkFetchError(result);
  }
  return recordRawSnapshot(run.bucket, {
    bodyKey,
    url: input.url,
    fetchedAt: iso,
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

/**
 * Date by which the new cycle's bulk file is expected to be posted (January 10 of the odd year
 * opening the two-year cycle, e.g. 2027-01-10 for the 2028 cycle).
 */
export function cycleFileExpectedBy(cycle: number): string {
  return `${String(cycle - 1)}-01-10`;
}

/**
 * Downloads a cycle's bulk zip, or, while the FEC has not posted that period's file yet (a 404),
 * the current period's file `cycle - 2`, whose rows of the election year `cycle` are the new
 * cycle's registrations. The next period's file is asked for first on every run, so the adapter
 * moves to it the day it appears. If the new cycle file is still missing on or after
 * `cycleFileExpectedBy(cycle)`, emits a warning before falling back to `cycle - 2`.
 */
export async function downloadCycleZip(
  run: RunContext,
  input: {
    source: string;
    prefix: 'cn' | 'ccl' | 'cm';
    cycle: number;
    previous: StoredValidators | null;
  },
): Promise<RawSnapshot | null> {
  const base = { source: input.source, previous: input.previous };
  try {
    return await downloadBulkZip(run, { ...base, url: bulkZipUrl(input.prefix, input.cycle) });
  } catch (error) {
    if (!(error instanceof BulkNotPostedError)) {
      throw error;
    }
    const expectedBy = cycleFileExpectedBy(input.cycle);
    if (run.today >= expectedBy) {
      run.log.warn('fec.cycle_file_missing', {
        source: input.source,
        prefix: input.prefix,
        cycle: input.cycle,
        expectedBy,
        today: run.today,
      });
    }
  }
  try {
    return await downloadBulkZip(run, {
      ...base,
      url: bulkZipUrl(input.prefix, input.cycle - 2),
    });
  } catch (error) {
    throw error instanceof BulkNotPostedError ? new FilingFetchError('fetch_failed') : error;
  }
}

/** The newest stored copy of a source under `raw/filings/US/`: its body key and validators, or null. */
export async function newestBulkCopy(
  bucket: DataBucket,
  source: string,
): Promise<(StoredValidators & { readonly bodyKey: string; readonly fetchedAt: string }) | null> {
  const newest = await newestArchivedSnapshot(bucket, 'US', source);
  if (newest === null) {
    return null;
  }
  const sidecarKey = newest.bodyKey.replace(/\.[a-z0-9]+$/u, '.json');
  let etag: string | null = null;
  let lastModified: string | null = null;
  try {
    const sidecar = await bucket.getJson(sidecarKey, FilingSidecarSchema);
    if (sidecar !== null && sidecar.url === newest.url) {
      etag = sidecar.etag;
      lastModified = sidecar.last_modified;
    }
  } catch {
    // A sidecar that fails its schema gives no validators: the file is fetched whole.
  }
  return {
    bodyKey: newest.bodyKey,
    url: newest.url,
    fetchedAt: newest.fetchedAt,
    etag,
    lastModified,
  };
}

/** The bytes of a stored copy, or null when it is gone. */
export async function storedBody(bucket: DataBucket, bodyKey: string): Promise<Uint8Array | null> {
  try {
    return await readRawBody(bucket, bodyKey);
  } catch {
    return null;
  }
}
