// A scripted fetcher for the campaign links tests: each URL answers as scripted, a redirect is
// followed only when the request's `followRedirect` accepts it, and robots.txt is read from a map
// by host. Every host is a fixture host under example.test or a platform of the data file.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';

export type FakeAnswer = {
  readonly status: number;
  readonly body?: string;
  readonly contentType?: string;
  /** A 3xx answer's target. */
  readonly redirectTo?: string;
};

export type FakeFetcher = Fetcher & {
  readonly requests: { url: string; method: string; class: string }[];
  robotsFor(url: string): Promise<{ decision: 'allowed' | 'disallowed' | 'absent' }>;
};

export function fakeFetcher(
  bucket: DataBucket,
  answers: Readonly<Record<string, FakeAnswer>>,
  robots: Readonly<Record<string, 'allowed' | 'disallowed' | 'absent'>> = {},
): FakeFetcher {
  const requests: { url: string; method: string; class: string }[] = [];

  /** The final answer of a URL after the redirects the request accepts, or the refusal. */
  function resolve(req: FetchRequest): { url: string; answer: FakeAnswer } | FetchResult {
    let url = req.url;
    for (let hop = 0; hop < 5; hop += 1) {
      const answer = answers[url];
      if (answer === undefined) {
        return { kind: 'error', status: null, reason: 'network' };
      }
      if (answer.redirectTo === undefined) {
        return { url, answer };
      }
      if (req.followRedirect !== undefined && !req.followRedirect(answer.redirectTo)) {
        return { kind: 'error', status: answer.status, reason: 'redirect_refused' };
      }
      url = answer.redirectTo;
    }
    return { kind: 'error', status: null, reason: 'too_many_redirects' };
  }

  return {
    requests,
    robotsFor(url) {
      return Promise.resolve({ decision: robots[new URL(url).hostname] ?? 'absent' });
    },
    async fetch(req) {
      requests.push({ url: req.url, method: req.method ?? 'GET', class: req.class });
      const found = resolve(req);
      if ('kind' in found) {
        return found;
      }
      const { url, answer } = found;
      if (answer.status >= 400) {
        return { kind: 'error', status: answer.status, reason: 'http_status' };
      }
      const bytes = new TextEncoder().encode(answer.body ?? '');
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const cacheKey = bucketKeys.rawCache(sha256, 'html');
      await bucket.putBytes(cacheKey, bytes, answer.contentType ?? 'text/html');
      return {
        kind: 'ok',
        finalUrl: url,
        status: answer.status,
        contentType: answer.contentType ?? 'text/html; charset=utf-8',
        etag: null,
        lastModified: null,
        sha256,
        bytes: bytes.byteLength,
        cacheKey,
      };
    },
    download() {
      return Promise.reject(new Error('the campaign links tests make no download'));
    },
    async stream(req, consume): Promise<StreamResult> {
      requests.push({ url: req.url, method: 'GET', class: req.class });
      const found = resolve(req);
      if ('kind' in found) {
        return found.kind === 'ok' ? { kind: 'error', status: null, reason: 'network' } : found;
      }
      const result = await consume(Readable.from([]), {
        status: found.answer.status,
        contentType: null,
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: null,
      });
      return {
        kind: 'streamed',
        finalUrl: found.url,
        status: found.answer.status,
        bytes: 0,
        aborted: result === 'abort',
      };
    },
  };
}
