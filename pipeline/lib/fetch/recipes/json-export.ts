// A public endpoint that the agency's own page calls for an anonymous visitor, called directly
// with a JSON body (D-1005 item 1): every rule of the crawl policy holds, because the request goes
// through the fetcher. An answer that holds candidates' contact data goes only to its download key,
// never through `Fetcher.fetch` (7.1 rule 8).
import type { Logger } from '@citizenrun/shared';
import { FetchRequestError } from '../errors.ts';
import type { FetchClass, FetchRequest, FetchResult, Fetcher } from '../types.ts';

/**
 * Where an export's answer goes: `'cache'` stores it in the raw cache through `Fetcher.fetch`;
 * `{ rawKey }` downloads it to that bucket key (a candidate list's raw/filings key, or a dataset
 * edition), and it never enters the cache.
 */
export type ExportSink = 'cache' | { readonly rawKey: string };

/** An answer read whole into memory and never stored, or why it was not read. */
export type InMemoryAnswer =
  | {
      readonly kind: 'read';
      readonly finalUrl: string;
      readonly status: number;
      readonly contentType: string | null;
      readonly bytes: Uint8Array;
    }
  | Exclude<FetchResult, { kind: 'ok' }>;

/**
 * Reads a 2xx answer into memory through `Fetcher.stream`, so nothing reaches the cache or the
 * bucket. An answer over `maxBytes` is `error: too_large`.
 */
export async function readInMemory(
  fetcher: Pick<Fetcher, 'stream'>,
  req: FetchRequest,
  maxBytes: number,
): Promise<InMemoryAnswer> {
  const kept: { bytes: Uint8Array | null; contentType: string | null; over: boolean } = {
    bytes: null,
    contentType: null,
    over: false,
  };
  const result = await fetcher.stream({ ...req, maxBytes }, async (body, meta) => {
    kept.contentType = meta.contentType;
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of body as AsyncIterable<Buffer | string>) {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      total += buffer.byteLength;
      if (total > maxBytes) {
        kept.over = true;
        return 'abort';
      }
      chunks.push(buffer);
    }
    kept.bytes = new Uint8Array(Buffer.concat(chunks));
    return 'done';
  });
  if (result.kind !== 'streamed') {
    return result;
  }
  if (kept.over) {
    return { kind: 'error', status: result.status, reason: 'too_large' };
  }
  if (result.aborted || kept.bytes === null) {
    return { kind: 'error', status: result.status, reason: 'network' };
  }
  return {
    kind: 'read',
    finalUrl: result.finalUrl,
    status: result.status,
    contentType: kept.contentType,
    bytes: kept.bytes,
  };
}

/** Sends `req` to its sink: `fetch` for the cache, `download` for a key. */
export async function sendToSink(
  fetcher: Pick<Fetcher, 'fetch' | 'download'>,
  req: FetchRequest,
  sink: ExportSink,
): Promise<FetchResult> {
  return sink === 'cache' ? fetcher.fetch(req) : fetcher.download(req, sink.rawKey);
}

/** The lower-case host of a URL, for a log line; never its path or query (00 section 11.1). */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return 'invalid';
  }
}

/** What a recipe's log line carries of a result: its kind, status and reason. */
export function resultFields(result: {
  readonly kind: string;
  readonly status?: number | null;
  readonly reason?: string;
}): Record<string, string | number | null> {
  return {
    result: result.kind,
    status: result.status ?? null,
    reason: result.reason ?? null,
  };
}

export type JsonExportOptions = {
  readonly url: string;
  readonly method: 'GET' | 'POST';
  /** The JSON body of a POST, as the agency's page sends it. */
  readonly json?: unknown;
  readonly sink: ExportSink;
  readonly maxBytes: number;
  /** `api` by default: an `api` answer outside 2xx keeps its `bodyHead` (D-984). */
  readonly class?: FetchClass;
  readonly state?: string;
  readonly purpose?: string;
  /** The Accept header; the one an agency's script sends by default. */
  readonly accept?: string;
  readonly log?: Logger;
};

/** The Accept header a browser script sends when it asks a JSON endpoint. */
export const JSON_EXPORT_ACCEPT = 'application/json, text/plain, */*';

/**
 * Calls a public JSON endpoint (D-1005 item 1) through the fetcher: a POST carries `json` as its
 * body with `Content-Type: application/json`. The result is the fetcher's: a challenge or a non-2xx
 * ends with that result, and an `api` answer outside 2xx keeps `bodyHead` in memory, never logged.
 * New Hampshire's bulk export is one use:
 * `{"type":"CSV","filingYear":"YYYY","transactionTypeCode":"TCON"|"TEXP"}`.
 */
export async function jsonExport(
  fetcher: Pick<Fetcher, 'fetch' | 'download'>,
  opts: JsonExportOptions,
): Promise<FetchResult> {
  if (opts.method === 'GET' && opts.json !== undefined) {
    throw new FetchRequestError('a GET carries no body');
  }
  const body =
    opts.method === 'POST' && opts.json !== undefined
      ? new Uint8Array(Buffer.from(JSON.stringify(opts.json), 'utf8'))
      : undefined;
  const req: FetchRequest = {
    url: opts.url,
    class: opts.class ?? 'api',
    method: opts.method,
    headers: {
      accept: opts.accept ?? JSON_EXPORT_ACCEPT,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    maxBytes: opts.maxBytes,
    ...(body === undefined ? {} : { body }),
    ...(opts.state === undefined ? {} : { state: opts.state }),
    ...(opts.purpose === undefined ? {} : { purpose: opts.purpose }),
  };
  const result = await sendToSink(fetcher, req, opts.sink);
  opts.log?.info('recipe.json_export', {
    host: hostOf(opts.url),
    method: opts.method,
    sink: opts.sink === 'cache' ? 'cache' : 'download',
    ...resultFields(result),
    bytes: result.kind === 'ok' ? result.bytes : null,
  });
  return result;
}
