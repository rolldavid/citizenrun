import type { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SourcesFileSchema, sourceHostRules } from '../data-files.ts';
import { FetchRequestError, ForbiddenHostError } from './fetcher.ts';
import { MIN_GAP_MS } from './rate.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from './test-fakes.ts';
import type { Handler, Scripted } from './test-fakes.ts';
import type { StreamMeta } from './types.ts';

const HOST = 'dump.example.test';
const URL_ = `https://${HOST}/monthly/file.bin`;
const CHALLENGE_BODY = '<html><head><title>Just a moment...</title></head></html>';

afterEach(async () => {
  await removeStateDirs();
});

function site(page: (req: Parameters<Handler>[0], url: URL) => Scripted): Handler {
  return (req, url) => (url.pathname === '/robots.txt' ? robotsAnswer(url) : page(req, url));
}

async function readAll(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

describe('Fetcher.stream', () => {
  it('a 206 body is consumed and nothing is written to the cache or the bucket', async () => {
    const body = new Uint8Array(100_000).map((_, i) => i % 251);
    const bucket = createMemoryBucket();
    const { fetcher } = await makeFetcher({
      bucket,
      handler: site(() => ({
        status: 206,
        headers: { 'content-range': 'bytes 0-99999/500000', 'content-length': '100000' },
        body,
      })),
    });
    const seen: { read: Buffer | null } = { read: null };
    const result = await fetcher.stream(
      { url: URL_, class: 'dataset', headers: { Range: 'bytes=0-99999' } },
      async (stream) => {
        seen.read = await readAll(stream);
        return 'done';
      },
    );
    expect(result).toEqual({
      kind: 'streamed',
      finalUrl: URL_,
      status: 206,
      bytes: 100_000,
      aborted: false,
    });
    expect(seen.read).not.toBeNull();
    expect(Buffer.compare(seen.read ?? Buffer.alloc(0), Buffer.from(body))).toBe(0);
    // Only the robots.txt record of rule 1 is in the bucket: no raw cache entry, no object.
    expect(bucket.keys()).toEqual([`cache/robots/${HOST}.json`]);
  });

  it('a 200 body is consumed and nothing is written to the cache or the bucket', async () => {
    const body = new Uint8Array(250_000).map((_, i) => (i * 7) % 256);
    const bucket = createMemoryBucket();
    const { fetcher } = await makeFetcher({
      bucket,
      handler: site(() => ({ status: 200, body, chunkSize: 10_000 })),
    });
    const seen: { read: Buffer | null } = { read: null };
    const result = await fetcher.stream({ url: URL_, class: 'dataset' }, async (stream) => {
      seen.read = await readAll(stream);
      return 'done';
    });
    expect(result).toEqual({
      kind: 'streamed',
      finalUrl: URL_,
      status: 200,
      bytes: 250_000,
      aborted: false,
    });
    expect(Buffer.compare(seen.read ?? Buffer.alloc(0), Buffer.from(body))).toBe(0);
    expect(bucket.keys()).toEqual([`cache/robots/${HOST}.json`]);
  });

  it('a host with link_only is refused before any request', async () => {
    const sources = SourcesFileSchema.parse([
      {
        id: 'zz-linked',
        kind: 'crawl_host',
        name: 'Fixture tracker',
        publisher: 'Fixture',
        url: `https://${HOST}/`,
        terms_url: null,
        terms_read_on: null,
        basis: 'Never fetched.',
        licence_spdx: null,
        attribution: null,
        robots_checked_on: null,
        ci_status: 'unknown',
        notes: null,
        link_only: true,
      },
    ]);
    let called = false;
    const { fetcher, transport } = await makeFetcher({
      hostRules: sourceHostRules(sources),
      handler: site(() => ({ status: 200, body: 'x' })),
    });
    await expect(
      fetcher.stream({ url: URL_, class: 'dataset' }, () => {
        called = true;
        return Promise.resolve('done');
      }),
    ).rejects.toThrow(ForbiddenHostError);
    expect(called).toBe(false);
    expect(transport.requests).toHaveLength(0);
  });

  it('returning abort closes the request and gives aborted true', async () => {
    const signals: AbortSignal[] = [];
    const tenMegabytes = new Uint8Array(10_000_000);
    const { fetcher, transport } = await makeFetcher({
      handler: site((req) => {
        signals.push(req.signal);
        return { status: 200, body: tenMegabytes, chunkSize: 16_384 };
      }),
    });
    const result = await fetcher.stream({ url: URL_, class: 'dataset' }, async (stream) => {
      for await (const chunk of stream) {
        expect((chunk as Uint8Array).byteLength).toBeGreaterThan(0);
        break;
      }
      return 'abort';
    });
    expect(result.kind).toBe('streamed');
    if (result.kind !== 'streamed') throw new Error('not streamed');
    expect(result.aborted).toBe(true);
    expect(result.status).toBe(200);
    expect(result.bytes).toBeGreaterThan(0);
    expect(result.bytes).toBeLessThan(1_000_000);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
    expect(transport.pages(HOST)[0]?.endedAt).not.toBeNull();
  });

  it('a consumer that throws aborts the request and the error reaches the caller', async () => {
    const signals: AbortSignal[] = [];
    const { log, lines } = captureLogger();
    const { fetcher } = await makeFetcher({
      log,
      handler: site((req) => {
        signals.push(req.signal);
        return { status: 200, body: new Uint8Array(1_000_000) };
      }),
    });
    await expect(
      fetcher.stream({ url: URL_, class: 'dataset' }, () =>
        Promise.reject(new RangeError('the consumer refused')),
      ),
    ).rejects.toThrow(RangeError);
    expect(signals[0]?.aborted).toBe(true);
    const done = lines.map((line) => line.parsed).filter((line) => line['event'] === 'fetch.done');
    expect(done.at(-1)).toMatchObject({ result: 'streamed', host: HOST });
  });

  it('two stream calls to one host start at least 2,000 ms apart', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ({ status: 200, body: 'x' })),
    });
    const done = () => Promise.resolve('done' as const);
    await Promise.all([
      fetcher.stream({ url: URL_, class: 'dataset' }, done),
      fetcher.stream({ url: `${URL_}?b`, class: 'dataset' }, done),
    ]);
    const starts = transport.requests.filter((req) => req.host === HOST).map((r) => r.startedAt);
    expect(starts).toHaveLength(3);
    for (let i = 1; i < starts.length; i += 1) {
      expect((starts[i] ?? 0) - (starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(MIN_GAP_MS);
    }
  });

  it('a challenge body returns challenge', async () => {
    let called = false;
    const { fetcher } = await makeFetcher({
      handler: site(() => ({ status: 403, body: CHALLENGE_BODY })),
    });
    const result = await fetcher.stream({ url: URL_, class: 'dataset' }, () => {
      called = true;
      return Promise.resolve('done');
    });
    expect(result).toEqual({ kind: 'challenge', status: 403 });
    expect(called).toBe(false);
  });

  it('a 304 returns not_modified', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ({ status: 304 })),
    });
    const result = await fetcher.stream(
      { url: URL_, class: 'dataset', conditional: { etag: '"e1"', lastModified: null } },
      () => Promise.resolve('done'),
    );
    expect(result).toEqual({ kind: 'not_modified', finalUrl: URL_ });
    expect(transport.pages(HOST)[0]?.headers['If-None-Match']).toBe('"e1"');
  });

  it('meta carries Content-Range and Content-Length', async () => {
    const seen: StreamMeta[] = [];
    const { fetcher } = await makeFetcher({
      handler: site(() => ({
        status: 206,
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': 'bytes 0-0/10800000000',
          'content-length': '1',
          etag: '"dump"',
          'last-modified': 'Sun, 01 Nov 2026 06:00:00 GMT',
        },
        body: 'P',
      })),
    });
    await fetcher.stream(
      { url: URL_, class: 'dataset', headers: { Range: 'bytes=0-0' } },
      (_body, meta) => {
        seen.push(meta);
        return Promise.resolve('abort');
      },
    );
    expect(seen).toEqual([
      {
        status: 206,
        contentType: 'application/octet-stream',
        etag: '"dump"',
        lastModified: 'Sun, 01 Nov 2026 06:00:00 GMT',
        contentRange: 'bytes 0-0/10800000000',
        contentLength: 1,
      },
    ]);
  });

  it('meta has null range and length when the answer has neither', async () => {
    const seen: StreamMeta[] = [];
    const { fetcher } = await makeFetcher({
      handler: site(() => ({ status: 200, headers: { 'content-length': 'many' }, body: 'x' })),
    });
    await fetcher.stream({ url: URL_, class: 'dataset' }, (_body, meta) => {
      seen.push(meta);
      return Promise.resolve('done');
    });
    expect(seen[0]?.contentRange).toBeNull();
    expect(seen[0]?.contentLength).toBeNull();
  });

  it('a Range header is sent, a Cookie header is refused', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ({ status: 206, headers: { 'content-range': 'bytes 5-9/10' } })),
    });
    await fetcher.stream({ url: URL_, class: 'dataset', headers: { Range: 'bytes=5-9' } }, () =>
      Promise.resolve('done'),
    );
    expect(transport.pages(HOST)[0]?.headers['Range']).toBe('bytes=5-9');
    await expect(
      fetcher.stream({ url: URL_, class: 'dataset', headers: { Cookie: 'session=1' } }, () =>
        Promise.resolve('done'),
      ),
    ).rejects.toThrow(FetchRequestError);
    expect(transport.pages(HOST)).toHaveLength(1);
  });

  it('a body over maxBytes ends as too_large', async () => {
    const { fetcher } = await makeFetcher({
      handler: site(() => ({ status: 200, body: new Uint8Array(100_000), chunkSize: 10_000 })),
    });
    const result = await fetcher.stream(
      { url: URL_, class: 'dataset', maxBytes: 50_000 },
      async (stream) => {
        await readAll(stream);
        return 'done';
      },
    );
    expect(result).toEqual({ kind: 'error', status: 200, reason: 'too_large' });
  });

  it('exposes Set-Cookie on StreamMeta and sends sessionCookie only to the same host', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: (req) => {
        const u = new URL(req.url);
        if (u.pathname === '/robots.txt') return { status: 404 };
        if (u.pathname === '/start') {
          return {
            status: 200,
            headers: { 'set-cookie': 'ASP.NET_SessionId=ephemeral123; path=/; HttpOnly' },
            body: 'ok',
          };
        }
        if (u.pathname === '/redir') {
          return { status: 302, headers: { location: 'https://other.example.test/target' } };
        }
        return { status: 200, body: 'done' };
      },
    });
    const cookiesSeen: string[] = [];
    await fetcher.stream({ url: `https://${HOST}/start`, class: 'adapter' }, (_body, meta) => {
      cookiesSeen.push(...(meta.setCookies ?? []));
      return Promise.resolve('abort');
    });
    expect(cookiesSeen).toEqual(['ASP.NET_SessionId=ephemeral123; path=/; HttpOnly']);

    await fetcher.stream(
      {
        url: `https://${HOST}/download`,
        class: 'adapter',
        sessionCookie: 'ASP.NET_SessionId=ephemeral123',
      },
      () => Promise.resolve('done'),
    );
    expect(transport.pages(HOST).at(-1)?.headers['Cookie']).toBe('ASP.NET_SessionId=ephemeral123');

    await fetcher.stream(
      {
        url: `https://${HOST}/redir`,
        class: 'adapter',
        sessionCookie: 'ASP.NET_SessionId=ephemeral123',
      },
      () => Promise.resolve('done'),
    );
    expect(transport.pages('other.example.test')[0]?.headers['Cookie']).toBeUndefined();

    await expect(
      fetcher.stream(
        { url: `https://${HOST}/download`, class: 'adapter', sessionCookie: 'a=b\r\nX-Bad: 1' },
        () => Promise.resolve('done'),
      ),
    ).rejects.toThrow(FetchRequestError);
  });
});
