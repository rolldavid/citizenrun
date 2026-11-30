import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { makeFetcher, removeStateDirs } from '../../lib/fetch/test-fakes.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { DumpRangeRefused, dumpUrl, headDump, streamRange } from './range.ts';
import { rangeHandler } from './testing-dump.ts';

const URL_ = dumpUrl('2026-11');
const FILE = new Uint8Array(10_000_000).map((_, i) => (i * 31) % 256);
const NOW = new Date('2026-11-30T12:00:00.000Z');

afterEach(async () => {
  await removeStateDirs();
});

async function readAll(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

async function context(opts: { ignoreRange?: boolean; wrongRange?: boolean } = {}) {
  const { log, lines } = captureLogger();
  const made = await makeFetcher({ handler: rangeHandler({ [URL_]: FILE }, opts), log });
  return {
    ...made,
    lines,
    ctx: fixtureContext({ bucket: made.bucket, fetcher: made.fetcher, now: NOW, log }),
  };
}

describe('byte-range reads of the dump', () => {
  it('206 with the right Content-Range streams', async () => {
    const { ctx, transport } = await context();
    const seen: { got: Buffer | null } = { got: null };
    const result = await streamRange(ctx, URL_, 1000, 5000, async (body) => {
      seen.got = await readAll(body);
    });
    const expected = Buffer.from(FILE.subarray(1000, 5000));
    expect(Buffer.compare(seen.got ?? Buffer.alloc(0), expected)).toBe(0);
    expect(result).toEqual({
      bytes: 4000,
      sha256: createHash('sha256').update(expected).digest('hex'),
    });
    expect(transport.pages()[0]?.headers['Range']).toBe('bytes=1000-4999');
  });

  it('200 aborts', async () => {
    const { ctx, transport, lines } = await context({ ignoreRange: true });
    let consumed = false;
    let thrown: unknown = null;
    try {
      await streamRange(ctx, URL_, 0, 65_536, () => {
        consumed = true;
        return Promise.resolve();
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DumpRangeRefused);
    expect((thrown as DumpRangeRefused).status).toBe(200);
    expect((thrown as DumpRangeRefused).code).toBe('dump_range_refused');
    expect(consumed).toBe(false);
    expect(transport.pages()[0]?.endedAt).not.toBeNull();
    const done = lines.map((line) => line.parsed).filter((line) => line['event'] === 'fetch.done');
    expect(done).toHaveLength(1);
    expect(done[0]?.['bytes']).toBeLessThan(1_000_000);
  });

  it('206 for another range aborts', async () => {
    const { ctx } = await context({ wrongRange: true });
    await expect(
      streamRange(ctx, URL_, 100, 200, () => Promise.reject(new Error('never consumed'))),
    ).rejects.toThrow(DumpRangeRefused);
  });

  it('headDump reads the size from a one-byte range and never sends HEAD', async () => {
    const { ctx, transport } = await context();
    expect(await headDump(ctx, '2026-11')).toEqual({
      url: URL_,
      size: FILE.byteLength,
      lastModified: 'Sun, 01 Nov 2026 01:37:31 GMT',
    });
    expect(transport.pages().map((req) => [req.method, req.headers['Range']])).toEqual([
      ['GET', 'bytes=0-0'],
    ]);
    expect(await headDump(ctx, '2026-10')).toBeNull();
  });

  it('headDump refuses a server that ignores Range', async () => {
    const { ctx } = await context({ ignoreRange: true });
    await expect(headDump(ctx, '2026-11')).rejects.toThrow(DumpRangeRefused);
  });
});
