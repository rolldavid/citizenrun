// Byte-range reads of the Open States dump (PC12B-05). A server that ignores
// `Range` is a failed fetch: the answer is checked before a byte of its body is read, and the
// whole 10.8 GB file is never requested.
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import type { Readable } from 'node:stream';
import type { RunContext } from '../../lib/runner.ts';

export function dumpUrl(month: string): string {
  return `https://data.openstates.org/postgres/monthly/${month}-public.pgdump`;
}

/** The server did not answer with exactly the range asked for (`dump_range_refused`). */
export class DumpRangeRefused extends Error {
  override readonly name = 'DumpRangeRefused';
  readonly code = 'dump_range_refused';
  readonly status: number;
  readonly contentRange: string | null;

  constructor(status: number, contentRange: string | null) {
    super(`dump_range_refused: status ${String(status)}`);
    this.status = status;
    this.contentRange = contentRange;
  }
}

/** A dump request refused by the crawl policy, challenged or failed; it carries no URL. */
export class DumpFetchFailed extends Error {
  override readonly name = 'DumpFetchFailed';
  readonly code = 'dump_fetch_failed';
  readonly reason: string;
  readonly status: number | null;

  constructor(reason: string, status: number | null) {
    super(`dump_fetch_failed: ${reason}`);
    this.reason = reason;
    this.status = status;
  }
}

function failure(
  result: Exclude<Awaited<ReturnType<RunContext['fetcher']['stream']>>, { kind: 'streamed' }>,
): DumpFetchFailed {
  switch (result.kind) {
    case 'disallowed':
      return new DumpFetchFailed(result.reason, null);
    case 'challenge':
      return new DumpFetchFailed('challenge', result.status);
    case 'error':
      return new DumpFetchFailed(result.reason, result.status);
    case 'not_modified':
      return new DumpFetchFailed('not_modified', 304);
  }
}

/**
 * Streams bytes `start` to `endExclusive − 1` of `url` to `consume`. Before a byte is read the
 * answer must be 206 with `Content-Range: bytes <start>-<end>/<size>`; anything else aborts at once
 * and throws DumpRangeRefused. The compressed bytes are hashed as they pass.
 */
export async function streamRange(
  ctx: RunContext,
  url: string,
  start: number,
  endExclusive: number,
  consume: (body: Readable) => Promise<void>,
): Promise<{ bytes: number; sha256: string }> {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(endExclusive) ||
    start < 0 ||
    endExclusive <= start
  ) {
    throw new RangeError('a byte range needs 0 <= start < endExclusive');
  }
  const last = endExclusive - 1;
  const expected = new RegExp(`^bytes ${String(start)}-${String(last)}/\\d+$`);
  const seen: { refused: DumpRangeRefused | null } = { refused: null };
  const hash = createHash('sha256');
  let bytes = 0;
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', headers: { Range: `bytes=${String(start)}-${String(last)}` } },
    async (body, meta) => {
      if (
        meta.status !== 206 ||
        meta.contentRange === null ||
        !expected.test(meta.contentRange.trim())
      ) {
        seen.refused = new DumpRangeRefused(meta.status, meta.contentRange);
        return 'abort';
      }
      const tap = new PassThrough();
      body.on('data', (chunk: Buffer) => {
        hash.update(chunk);
        bytes += chunk.byteLength;
      });
      body.on('error', (error) => tap.destroy(error));
      body.pipe(tap);
      await consume(tap);
      return 'done';
    },
  );
  if (seen.refused !== null) {
    throw seen.refused;
  }
  if (result.kind !== 'streamed') {
    throw failure(result);
  }
  return { bytes, sha256: hash.digest('hex') };
}

/**
 * The dump of `month`: its size from `Content-Range` of a one-byte range request (never `HEAD`)
 * and its `Last-Modified`; null when the month is not published (404). A server that ignores
 * `Range` is found here, before any table is requested.
 */
export async function headDump(
  ctx: RunContext,
  month: string,
): Promise<{ url: string; size: number; lastModified: string | null } | null> {
  const url = dumpUrl(month);
  const seen: {
    found: { size: number; lastModified: string | null } | null;
    refused: DumpRangeRefused | null;
  } = { found: null, refused: null };
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', headers: { Range: 'bytes=0-0' } },
    (_body, meta) => {
      const match =
        meta.contentRange === null ? null : /^bytes 0-0\/(\d+)$/.exec(meta.contentRange.trim());
      const size = match === null ? Number.NaN : Number(match[1]);
      if (meta.status !== 206 || !Number.isSafeInteger(size) || size <= 0) {
        seen.refused = new DumpRangeRefused(meta.status, meta.contentRange);
      } else {
        seen.found = { size, lastModified: meta.lastModified };
      }
      return Promise.resolve('abort');
    },
  );
  if (seen.refused !== null) {
    throw seen.refused;
  }
  if (result.kind === 'error' && result.status === 404) {
    return null;
  }
  if (result.kind !== 'streamed') {
    throw failure(result);
  }
  if (seen.found === null) {
    throw new DumpRangeRefused(result.status, null);
  }
  return { url, size: seen.found.size, lastModified: seen.found.lastModified };
}
