import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { archiveHouseFile, HOUSE_LDA_MAX_BYTES } from './house-lda-archive.ts';

const part = 'datasets/house-lda/incoming/q.zip.part-test';
const key = 'datasets/house-lda/20261220T110000Z/q.zip';
const body = Buffer.from('fixture body');
const receipt = { sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length };
const expected = { ...receipt, contentType: 'application/zip' };
const read = (bucket: DataBucket) => archiveHouseFile(bucket, part, key, expected);

describe('House archive promotion', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it('finishes a bounded incoming stream before opening the archive upload', async () => {
    const bucket = createMemoryBucket();
    const stream = Readable.from([body.subarray(0, 4), body.subarray(4)]);
    const opened: DataBucket = {
      ...bucket,
      getStream: () => Promise.resolve({ body: stream, contentType: null, size: body.length }),
      putBytes: (to, bytes, media) => {
        expect(stream.readableEnded).toBe(true);
        expect(stream.destroyed).toBe(true);
        return bucket.putBytes(to, bytes, media);
      },
    };
    expect(await read(opened)).toEqual(receipt);
    expect(Buffer.from((await bucket.getBytes(key)) ?? [])).toEqual(body);
  });
  it('never archives forged, truncated or oversized bytes', async () => {
    const bucket = createMemoryBucket();
    for (const b of [Buffer.from('fixture copy'), body.subarray(1), Buffer.concat([body, body])]) {
      const source = {
        ...bucket,
        getStream: () =>
          Promise.resolve({ body: Readable.from([b]), size: body.length, contentType: null }),
      };
      expect(await read(source)).toEqual({ failed: 'part_integrity' });
    }
    expect(
      await archiveHouseFile(bucket, part, key, { ...expected, bytes: HOUSE_LDA_MAX_BYTES + 1 }),
    ).toEqual({ failed: 'part_integrity' });
    expect(await bucket.head(key)).toBeNull();
  });
  it('recovers an unsettled storage read, with no second source download', async () => {
    vi.useFakeTimers();
    const bucket = createMemoryBucket();
    await bucket.putBytes(part, body, 'application/zip');
    let calls = 0;
    const delayed: DataBucket = {
      ...bucket,
      getStream: (path) => (++calls === 1 ? new Promise(() => {}) : bucket.getStream(path)),
    };
    const result = read(delayed);
    await vi.advanceTimersByTimeAsync(120_001);
    expect(await result).toEqual(receipt);
    expect(calls).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('reports a stalled archive separately and never accepts a wrong stored receipt', async () => {
    vi.useFakeTimers();
    const bucket = createMemoryBucket();
    await bucket.putBytes(part, body, 'application/zip');
    const timed = read({ ...bucket, putBytes: () => new Promise(() => {}) });
    await vi.advanceTimersByTimeAsync(120_001);
    expect(await timed).toEqual({ failed: 'archive_timeout' });
    expect(
      await read({ ...bucket, putBytes: () => Promise.resolve({ ...receipt, bytes: 0 }) }),
    ).toEqual({ failed: 'archive_integrity' });
    expect(vi.getTimerCount()).toBe(0);
  });
});
