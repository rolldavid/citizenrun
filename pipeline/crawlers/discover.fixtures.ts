// Test helpers for the crawl: a scripted site served by the table fetcher of the template tests, and
// a run context over a memory bucket.
import { createHash } from 'node:crypto';
import type { FetchedPage } from './discover.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer, FakeFetcher } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';

/** An HTML page whose body links to each `[href, anchor]`. */
export function htmlPage(
  title: string,
  links: readonly (readonly [string, string])[],
  body = '',
): string {
  const anchors = links
    .map(([href, anchor]) => `<li><a href="${href}">${anchor}</a></li>`)
    .join('');
  return `<!doctype html><html><head><title>${title}</title></head><body><nav><ul>${anchors}</ul></nav><main>${body}</main></body></html>`;
}

export function html(body: string): FakeAnswer {
  return { body, contentType: 'text/html; charset=utf-8' };
}

export type Harness = {
  readonly bucket: MemoryBucket;
  readonly fetcher: FakeFetcher;
  readonly ctx: RunContext;
  readonly urls: () => string[];
};

/** A run context at `now` over a memory bucket and a fetcher answering from `answers`. */
export function harness(answers: Readonly<Record<string, FakeAnswer>>, now: Date): Harness {
  const memory = createMemoryBucket();
  const fetcher = fakeFetcher(memory, answers);
  const ctx = fixtureContext({ bucket: memory, fetcher, now });
  return { bucket: memory, fetcher, ctx, urls: () => fetcher.requests.map((req) => req.url) };
}

/** Stores `body` in the raw cache as the fetcher would and returns its hash. */
export async function cacheRaw(
  bucket: DataBucket,
  body: string | Uint8Array,
  extension: 'html' | 'pdf',
): Promise<string> {
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
  const sha = createHash('sha256').update(bytes).digest('hex');
  await bucket.putBytes(
    bucketKeys.rawCache(sha, extension),
    bytes,
    extension === 'pdf' ? 'application/pdf' : 'text/html',
  );
  return sha;
}

/** A fetched page answered `ok` from a body already in the cache. */
export function fetchedOk(
  url: string,
  sha: string,
  kind: 'html' | 'pdf',
  extra: Partial<FetchedPage> = {},
): FetchedPage {
  const cacheKey = bucketKeys.rawCache(sha, kind);
  const result: FetchResult = {
    kind: 'ok',
    finalUrl: url,
    status: 200,
    contentType: kind === 'pdf' ? 'application/pdf' : 'text/html',
    etag: null,
    lastModified: null,
    sha256: sha,
    bytes: 1,
    cacheKey,
  };
  return {
    url,
    kind,
    depth: 1,
    anchor: '',
    title: null,
    result,
    bodyKey: cacheKey,
    rawSha256: sha,
    etag: null,
    lastModified: null,
    ...extra,
  };
}
