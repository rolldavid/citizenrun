// Test doubles for the named recipes: a fetcher, a browser path and a collect context over a
// memory bucket. Only tests import this file.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { FormBrowserSession } from '../../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type {
  BrowserManifestRow,
  BrowserPath,
  FetchRequest,
  FetchResult,
  ManifestWriter,
  StreamResult,
} from '../../../lib/fetch/types.ts';
import { filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import type { CollectContext } from '../../types.ts';

/** A scripted answer: a body with its status and type, or a fetch result that is not `ok`. */
export type FakeAnswer =
  | { readonly status: number; readonly body: Uint8Array | string; readonly contentType?: string }
  | Exclude<FetchResult, { kind: 'ok' }>;

export type Handler = (req: FetchRequest) => FakeAnswer;

const USER_AGENT = 'FixtureBot/0.0.0';

function bytesOf(body: Uint8Array | string): Uint8Array {
  return typeof body === 'string' ? new Uint8Array(Buffer.from(body, 'utf8')) : body;
}

function sha(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** A fetcher that answers from `handler` and records every request; downloads go to the bucket. */
export function fakeFetcher(
  bucket: DataBucket,
  handler: Handler,
): PipelineFetcher & { readonly requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  const answer = (req: FetchRequest): FakeAnswer => {
    requests.push(req);
    return handler(req);
  };
  const okOf = (
    req: FetchRequest,
    a: Extract<FakeAnswer, { status: number; body: unknown }>,
    key: string,
  ) => {
    const bytes = bytesOf(a.body);
    return {
      kind: 'ok' as const,
      finalUrl: req.url,
      status: a.status,
      contentType: a.contentType ?? null,
      etag: null,
      lastModified: null,
      sha256: sha(bytes),
      bytes: bytes.byteLength,
      cacheKey: key,
    };
  };
  const fetcher = {
    requests,
    userAgent: USER_AGENT,
    origin: 'github_runner' as const,
    async fetch(req: FetchRequest): Promise<FetchResult> {
      const a = answer(req);
      if ('kind' in a) {
        return a;
      }
      if (a.status >= 400) {
        return { kind: 'error', status: a.status, reason: 'http_status' };
      }
      const key = `cache/raw/${sha(bytesOf(a.body))}.bin`;
      await bucket.putBytes(key, bytesOf(a.body), a.contentType ?? 'application/octet-stream');
      return okOf(req, a, key);
    },
    async download(req: FetchRequest, key: string): Promise<FetchResult> {
      const a = answer(req);
      if ('kind' in a) {
        return a;
      }
      if (a.status >= 400) {
        return { kind: 'error', status: a.status, reason: 'http_status', bodyHead: null };
      }
      await bucket.putBytes(key, bytesOf(a.body), a.contentType ?? 'application/octet-stream');
      return okOf(req, a, key);
    },
    async stream(
      req: FetchRequest,
      consume: Parameters<PipelineFetcher['stream']>[1],
    ): Promise<StreamResult> {
      const a = answer(req);
      if ('kind' in a) {
        return a;
      }
      if (a.status >= 400) {
        return { kind: 'error', status: a.status, reason: 'http_status' };
      }
      const bytes = bytesOf(a.body);
      const verdict = await consume(Readable.from([Buffer.from(bytes)]), {
        status: a.status,
        contentType: a.contentType ?? null,
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: a.status,
        bytes: bytes.byteLength,
        aborted: verdict === 'abort',
      };
    },
    robotsFor: () => Promise.reject(new Error('not used')),
    acquireHostSlot: () => Promise.reject(new Error('not used')),
    isForbidden: () => false,
    reportChallenge: () => Promise.resolve(),
    stoppedHosts: () => [],
    close: () => Promise.resolve(),
  };
  return fetcher;
}

export type PathCall =
  | { readonly op: 'render'; readonly url: string }
  | {
      readonly op: 'download';
      readonly url: string;
      readonly from: string | null;
      readonly method: string;
      readonly body: string | null;
      readonly key: string;
    };

/** A browser path whose render and page requests answer from `handler`; downloads go to the bucket. */
export function fakeBrowserPath(
  bucket: DataBucket,
  handler: Handler,
  form?: FormBrowserSession,
): BrowserPath & { readonly calls: PathCall[] } {
  const calls: PathCall[] = [];
  return {
    calls,
    async render(req) {
      calls.push({ op: 'render', url: req.url });
      const a = handler(req);
      if ('kind' in a) {
        return a;
      }
      const bytes = bytesOf(a.body);
      const key = `cache/raw/${sha(bytes)}.html`;
      await bucket.putBytes(key, bytes, 'text/html');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: a.status,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256: sha(bytes),
        bytes: bytes.byteLength,
        cacheKey: key,
        via: 'browser',
      };
    },
    async download(req, key) {
      calls.push({
        op: 'download',
        url: req.url,
        from: req.from ?? null,
        method: req.method ?? 'GET',
        body: req.body === undefined ? null : Buffer.from(req.body).toString('utf8'),
        key,
      });
      const a = handler(req);
      if ('kind' in a) {
        return a;
      }
      if (a.status >= 400) {
        return { kind: 'error', status: a.status, reason: 'http_status' };
      }
      const bytes = bytesOf(a.body);
      await bucket.putBytes(key, bytes, a.contentType ?? 'application/octet-stream');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: a.status,
        contentType: a.contentType ?? null,
        etag: null,
        lastModified: null,
        sha256: sha(bytes),
        bytes: bytes.byteLength,
        cacheKey: key,
        via: 'browser',
      };
    },
    form() {
      return form === undefined
        ? Promise.reject(new Error('no form session'))
        : Promise.resolve(form);
    },
    close: () => Promise.resolve(),
  };
}

/** A manifest writer that keeps its rows. */
export function memoryManifest(): ManifestWriter & { readonly rows: BrowserManifestRow[] } {
  const rows: BrowserManifestRow[] = [];
  return { rows, add: (row) => rows.push(row), flush: () => Promise.resolve() };
}

/** A collect context over a memory bucket. */
export function collectContext(opts: {
  readonly now: string;
  readonly handler?: Handler;
  readonly browser?: BrowserPath;
  readonly local?: boolean;
  readonly state?: string;
  readonly bucket?: DataBucket;
}) {
  const bucket = opts.bucket ?? memoryBucket();
  const logged = captureLogger();
  const fetcher = fakeFetcher(
    bucket,
    opts.handler ??
      (() => {
        throw new Error('no request was expected');
      }),
  );
  const manifest = memoryManifest();
  const run = { ...filingsRunContext({ bucket, now: opts.now, log: logged.log }), fetcher };
  const ctx: CollectContext = {
    run,
    fetcher,
    browser: () =>
      opts.browser === undefined
        ? Promise.reject(new Error('no browser'))
        : Promise.resolve(opts.browser),
    manifest,
    state: opts.state ?? 'US',
    local: opts.local ?? false,
  };
  return { ctx, bucket, fetcher, manifest, lines: logged.lines };
}

/** Every key under `prefix`. */
export async function keysUnder(bucket: DataBucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  for await (const object of bucket.list(prefix)) {
    keys.push(object.key);
  }
  return keys.sort();
}
