import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { createDataBucket, STORE_ATTEMPTS } from './bucket.ts';
import type { DataBucket } from './bucket.ts';

const payload = Buffer.from('a\u{1f4cc}bcd\nsecond');
const first = 3; // Cut through a UTF-8 character.
const tag = '"20261221-red"';
type Seen = { range: string | undefined; match: string | undefined; version: string | null };

async function withStore(
  respond: (index: number, res: ServerResponse, req: IncomingMessage) => void,
  verify: (store: DataBucket, seen: Seen[]) => Promise<void>,
  opts: { readStallMs?: number } = {},
): Promise<void> {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const index = seen.length;
    seen.push({
      range: req.headers.range,
      match: req.headers['if-match'],
      version: new URL(req.url ?? '/', 'http://localhost').searchParams.get('versionId'),
    });
    req.resume();
    respond(index, res, req);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { log } = captureLogger();
  const store = createDataBucket(
    {
      bucket: 'data',
      region: 'us-east-1',
      endpoint: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
      accessKeyId: 'test',
      secretAccessKey: 'test',
      forcePathStyle: true,
    },
    { log, dryRun: true, ...opts },
  );
  try {
    await verify(store, seen);
  } finally {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  }
}

const headers = (start: number) => ({
  ETag: tag,
  'x-amz-version-id': 'edition-3',
  'content-length': payload.length - start,
  ...(start
    ? {
        'content-range': `bytes ${String(start)}-${String(payload.length - 1)}/${String(payload.length)}`,
      }
    : {}),
});

function reset(res: ServerResponse, start = 0, etag = tag): void {
  res.writeHead(start ? 206 : 200, { ...headers(start), ETag: etag });
  res.write(payload.subarray(start, start + first), () => {
    setTimeout(() => res.destroy(), 25);
  });
}

describe('interrupted bucket bodies', () => {
  it('recovers successive resets at the next byte and never replays a prefix', async () => {
    await withStore(
      (index, res) => {
        const start = first * index;
        if (index < 2) {
          reset(res, start);
          return;
        }
        res.writeHead(206, headers(start));
        res.end(payload.subarray(start));
      },
      async (store, seen) => {
        expect(Buffer.from((await store.getBytes('text')) ?? [])).toEqual(payload);
        expect(seen).toEqual([
          { range: undefined, match: undefined, version: null },
          { range: 'bytes=3-', match: tag, version: 'edition-3' },
          { range: 'bytes=6-', match: tag, version: 'edition-3' },
        ]);
      },
    );
  }, 12_000);

  it.each(['changed', 'ignored', 'offset', 'version', 'size', 'refused'])(
    'rejects a %s response before emitting any additional bytes',
    async (mode) => {
      await withStore(
        (index, res) => {
          if (index === 0) {
            reset(res);
            return;
          }
          if (mode === 'refused') {
            res.writeHead(412);
            res.end();
            return;
          }
          res.writeHead(mode === 'ignored' ? 200 : 206, {
            ...headers(first),
            ...(mode === 'changed' ? { ETag: '"different"' } : {}),
            ...(mode === 'offset' ? { 'content-range': 'bytes 0-10/11' } : {}),
            ...(mode === 'version' ? { 'x-amz-version-id': 'edition-4' } : {}),
            ...(mode === 'size' ? { 'content-length': payload.length - first - 1 } : {}),
          });
          res.end(payload.subarray(first));
        },
        async (store, seen) => {
          const found = await store.getStream('text');
          if (!found) throw new Error('missing object');
          const chunks: Buffer[] = [];
          await expect(
            (async () => {
              for await (const bytes of found.body as AsyncIterable<Buffer>) chunks.push(bytes);
            })(),
          ).rejects.toThrow();
          expect(Buffer.concat(chunks)).toEqual(payload.subarray(0, first));
          expect(seen).toHaveLength(2);
        },
      );
    },
  );

  it('requires a strong object identity before requesting a range', async () => {
    await withStore(
      (_, res) => {
        reset(res, 0, 'W/"weak"');
      },
      async (store, seen) => {
        await expect(store.getBytes('text')).rejects.toThrow();
        expect(seen).toHaveLength(1);
      },
    );
  });

  it('limits interrupted requests including the first response', async () => {
    await withStore(
      (index, res) => {
        reset(res, first * index);
      },
      async (store, seen) => {
        await expect(store.getBytes('text')).rejects.toThrow();
        expect(seen).toHaveLength(STORE_ATTEMPTS);
      },
    );
  }, 15_000);

  it('closes a request immediately if the consumer stops after the headers', async () => {
    await withStore(
      (_, res) => {
        res.writeHead(200, headers(0));
        res.flushHeaders();
      },
      async (store, seen) => {
        const found = await store.getStream('text');
        if (!found) throw new Error('missing object');
        const closed = once(found.body, 'close');
        found.body.destroy();
        await closed;
        expect(seen).toHaveLength(1);
      },
    );
  });

  it('resumes a body that stalls without an error at the next byte', async () => {
    await withStore(
      (index, res) => {
        if (index === 0) {
          // The bytes stop, and the connection stays open.
          res.writeHead(200, headers(0));
          res.write(payload.subarray(0, first));
          return;
        }
        res.writeHead(206, headers(first));
        res.end(payload.subarray(first));
      },
      async (store, seen) => {
        expect(await store.getBytes('text')).toEqual(new Uint8Array(payload));
        expect(seen.map((request) => request.range)).toEqual([
          undefined,
          `bytes=${String(first)}-`,
        ]);
      },
      { readStallMs: 100 },
    );
  });

  it('gives a slow reader all the time it takes', async () => {
    await withStore(
      (_, res) => {
        res.writeHead(200, headers(0));
        res.write(payload.subarray(0, first), () => {
          setImmediate(() => res.end(payload.subarray(first)));
        });
      },
      async (store, seen) => {
        const found = await store.getStream('text');
        if (!found) throw new Error('missing object');
        const chunks: Buffer[] = [];
        for await (const bytes of found.body as AsyncIterable<Buffer>) {
          chunks.push(bytes);
          await delay(250);
        }
        expect(Buffer.concat(chunks)).toEqual(payload);
        expect(seen).toHaveLength(1);
      },
      { readStallMs: 100 },
    );
  });
});
