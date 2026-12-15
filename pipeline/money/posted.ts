// The one way the pipeline gets a posted `.fec` filing (PIPE-money-raw; D-331).
// A raw filing names donors, so it is only ever written under `raw/fec-filings/` (private, INV-86)
// and never through `fetcher.fetch()`, whose cache is the public `cache/raw/` prefix. The report
// viewer pages are receipt links and are never requested.
import type { Readable } from 'node:stream';
import { bucketKeys } from '../lib/bucket.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { readZipSequential } from '../lib/zip-stream.ts';

export type PostedFilingRequest = {
  readonly committeeId: string;
  readonly fileNumber: number;
  readonly filedOn: string | null;
};

export type PostedFilingResult =
  | {
      readonly kind: 'ok';
      readonly bytes: Uint8Array;
      readonly via: 'stored' | 'posted' | 'efiling_zip';
    }
  | { readonly kind: 'refused'; readonly host: string; readonly status: number | null }
  | { readonly kind: 'deferred'; readonly reason: 'daily_cap' }
  | {
      readonly kind: 'unavailable';
      readonly reason: 'no_filing_date' | 'not_in_zip' | 'fetch_error';
    };

export const DOCQUERY_HOST = 'docquery.fec.gov';

/** The posted file of a filing: the only docquery URL the pipeline requests. */
export function postedFilingUrl(fileNumber: number): string {
  return `https://${DOCQUERY_HOST}/dcdev/posted/${String(fileNumber)}.fec`;
}

/** The FEC's daily e-filing zip of one day, `YYYY-MM-DD`. */
export function efilingZipUrl(date: string): string {
  return `https://www.fec.gov/files/bulk-downloads/electronic/${date.replaceAll('-', '')}.zip`;
}

/** A day's e-filing zip can pass the 200 MB default, which would stop it with `too_large`. */
export const EFILING_ZIP_MAX_BYTES = 4_000_000_000;

/** The purpose a refused posted filing is queued with for the owner's local fetch (PIPE-local-fetch). */
export function fecRawPurpose(committeeId: string): string {
  return `fec_raw:${committeeId}`;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function nextDay(date: string): string {
  const match = ISO_DATE.exec(date);
  if (match === null) {
    throw new RangeError('not a YYYY-MM-DD date');
  }
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

async function collect(stream: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return new Uint8Array(Buffer.concat(chunks));
}

type ZipOutcome =
  | { kind: 'found'; bytes: Uint8Array }
  | { kind: 'absent' }
  | { kind: 'daily_cap' }
  | { kind: 'failed' };

/** Streams one day's zip and stores only the entry `<n>.fec`, under the filing's raw key. */
async function fromEfilingZip(
  ctx: RunContext,
  req: PostedFilingRequest,
  date: string,
  key: string,
): Promise<ZipOutcome> {
  const wanted = `${String(req.fileNumber)}.fec`;
  let found: Uint8Array | null = null;
  const result = await ctx.fetcher.stream(
    { url: efilingZipUrl(date), class: 'dataset', maxBytes: EFILING_ZIP_MAX_BYTES },
    async (body) => {
      await readZipSequential(body, async (name, open) => {
        if (name !== wanted) {
          return 'skip';
        }
        found = await collect(open());
        return 'stop';
      });
      return 'abort';
    },
  );
  const bytes = found as Uint8Array | null;
  if (bytes !== null) {
    await ctx.bucket.putBytes(key, bytes, 'application/octet-stream');
    return { kind: 'found', bytes };
  }
  if (result.kind === 'streamed') {
    return { kind: 'absent' };
  }
  if (result.kind === 'disallowed' && result.reason === 'daily_cap') {
    return { kind: 'daily_cap' };
  }
  return { kind: 'failed' };
}

function logOutcome(
  ctx: RunContext,
  req: PostedFilingRequest,
  outcome: string,
  detail: Readonly<Record<string, string | number | null>> = {},
): void {
  ctx.log.info('money.posted_filing', {
    committeeId: req.committeeId,
    fileNumber: req.fileNumber,
    outcome,
    ...detail,
  });
}

/** A request the crawl policy refused before it was sent. */
function disallowedResult(
  ctx: RunContext,
  req: PostedFilingRequest,
  reason: Extract<FetchResult, { kind: 'disallowed' }>['reason'],
): PostedFilingResult {
  switch (reason) {
    case 'daily_cap':
      logOutcome(ctx, req, 'deferred', { reason });
      return { kind: 'deferred', reason };
    case 'blocked_host':
    case 'needs_browser':
    case 'local_only':
    case 'terms_unread':
      // A host stopped for this run, or marked from CI (the fetcher queued the URL then), or one
      // this process cannot read without a browser.
      logOutcome(ctx, req, 'refused', { reason });
      return { kind: 'refused', host: DOCQUERY_HOST, status: null };
    case 'election_night':
    case 'election_night_pace':
    case 'not_https':
    case 'retry_later':
    case 'host_cap':
      logOutcome(ctx, req, 'unavailable', { reason: 'fetch_error' });
      return { kind: 'unavailable', reason: 'fetch_error' };
  }
}

/**
 * The bytes of one posted filing, in this order: the stored raw object a stopped session or a
 * local fetch left; the posted file through `download()` to its raw key; on a challenge or a 403,
 * the daily e-filing zip of `filedOn` and of the next day, when the date is known. The caller
 * deletes the raw object with `deletePostedFiling` once its parse result is written (INV-86).
 */
export async function fetchPostedFiling(
  ctx: RunContext,
  req: PostedFilingRequest,
): Promise<PostedFilingResult> {
  const key = bucketKeys.rawFecFiling(req.committeeId, req.fileNumber);
  const stored = await ctx.bucket.getBytes(key);
  if (stored !== null) {
    logOutcome(ctx, req, 'stored');
    return { kind: 'ok', bytes: stored, via: 'stored' };
  }
  const result = await ctx.fetcher.download(
    {
      url: postedFilingUrl(req.fileNumber),
      class: 'adapter',
      purpose: fecRawPurpose(req.committeeId),
    },
    key,
  );
  switch (result.kind) {
    case 'ok': {
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) {
        logOutcome(ctx, req, 'unavailable', { reason: 'fetch_error' });
        return { kind: 'unavailable', reason: 'fetch_error' };
      }
      logOutcome(ctx, req, 'posted');
      return { kind: 'ok', bytes, via: 'posted' };
    }
    case 'disallowed':
      return disallowedResult(ctx, req, result.reason);
    case 'challenge':
      return refusedWithFallback(ctx, req, key, result.status);
    case 'error':
      if (result.status === 403) {
        return refusedWithFallback(ctx, req, key, 403);
      }
      logOutcome(ctx, req, 'unavailable', { reason: 'fetch_error' });
      return { kind: 'unavailable', reason: 'fetch_error' };
    case 'not_modified':
      logOutcome(ctx, req, 'unavailable', { reason: 'fetch_error' });
      return { kind: 'unavailable', reason: 'fetch_error' };
  }
}

/** A refusal: the e-filing zips are tried when the filing's date is known, else it waits for the local fetch. */
async function refusedWithFallback(
  ctx: RunContext,
  req: PostedFilingRequest,
  key: string,
  status: number,
): Promise<PostedFilingResult> {
  if (req.filedOn === null) {
    // The bulk files carry no filing date; the file number is listed for OI-local-fetches.
    logOutcome(ctx, req, 'refused', { status, fallback: 'no_filing_date' });
    return { kind: 'refused', host: DOCQUERY_HOST, status };
  }
  for (const date of [req.filedOn, nextDay(req.filedOn)]) {
    const outcome = await fromEfilingZip(ctx, req, date, key);
    if (outcome.kind === 'found') {
      logOutcome(ctx, req, 'efiling_zip');
      return { kind: 'ok', bytes: outcome.bytes, via: 'efiling_zip' };
    }
    if (outcome.kind === 'daily_cap') {
      logOutcome(ctx, req, 'deferred', { reason: 'daily_cap' });
      return { kind: 'deferred', reason: 'daily_cap' };
    }
  }
  logOutcome(ctx, req, 'refused', { status, fallback: 'not_in_zip' });
  return { kind: 'refused', host: DOCQUERY_HOST, status };
}

/** Deletes the raw object once the caller has written its parse result (INV-86). */
export async function deletePostedFiling(ctx: RunContext, req: PostedFilingRequest): Promise<void> {
  await deletePostedFilings(ctx, [req]);
}

/** Deletes many raw objects in the store's batches, each key once. */
export async function deletePostedFilings(
  ctx: RunContext,
  reqs: readonly Pick<PostedFilingRequest, 'committeeId' | 'fileNumber'>[],
): Promise<void> {
  const keys = [
    ...new Set(reqs.map((req) => bucketKeys.rawFecFiling(req.committeeId, req.fileNumber))),
  ];
  if (keys.length > 0) {
    await ctx.bucket.delete(keys);
  }
}
