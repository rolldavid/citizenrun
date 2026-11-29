import { expect, it } from 'vitest';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';

const FixtureSchema = z.strictObject({ name: z.string(), count: z.int() });

/** Fixture keys, built by `bucketKeys` like every other key (PIPE-bucket-layout). */
const json = (file: string): string => bucketKeys.dataset('fixture', '1', file);
const listed = (id: string, edition: string): string => bucketKeys.dataset(id, edition, 'x');
const cached = bucketKeys.rawCache('0'.repeat(64), 'bin');

/** A bucket under test and the parsed lines its logger wrote. */
export type BucketUnderTest = {
  bucket: DataBucket;
  logLines: () => readonly Record<string, unknown>[];
};

/**
 * The json, list, delete and invalid-index cases, run against the store (`bucket.int.test.ts`) and
 * against the memory bucket (`memory-bucket.test.ts`), so both keep the same contract.
 */
export function bucketContractCases(make: () => Promise<BucketUnderTest>): void {
  it('json round trip with its schema', async () => {
    const { bucket } = await make();
    await bucket.putJson(json('fixture.json'), { name: 'a', count: 2 }, FixtureSchema);
    expect(await bucket.getJson(json('fixture.json'), FixtureSchema)).toEqual({
      name: 'a',
      count: 2,
    });
    const info = await bucket.head(json('fixture.json'));
    expect(info?.contentType).toBe('application/json');
    expect(await bucket.getJson(json('absent.json'), FixtureSchema)).toBeNull();
    await expect(
      bucket.putJson(json('bad.json'), { name: 'a' } as never, FixtureSchema),
    ).rejects.toThrow();
    expect(await bucket.head(json('bad.json'))).toBeNull();
  });

  it('a stored object that fails the schema throws with its key', async () => {
    const { bucket } = await make();
    await bucket.putBytes(json('x.json'), Buffer.from('{"name":1}'), 'application/json');
    const attempt = bucket.getJson(json('x.json'), FixtureSchema);
    await expect(attempt).rejects.toBeInstanceOf(BucketJsonError);
    await expect(attempt).rejects.toMatchObject({ objectKey: json('x.json') });
    await bucket.putBytes(json('y.json'), Buffer.from('not json'), 'application/json');
    await expect(bucket.getJson(json('y.json'), FixtureSchema)).rejects.toBeInstanceOf(
      BucketJsonError,
    );
  });

  it('an invalid index file reads as absent and logs index_file.invalid with objectKey only', async () => {
    const { bucket, logLines } = await make();
    await bucket.putBytes(
      'bundles/index/full.json',
      Buffer.from('{"kind":"fixture-content"}'),
      'application/json',
    );
    expect(await bucket.readIndexFile('bundles/index/full.json', FixtureSchema)).toBeNull();
    const lines = logLines().filter((line) => line.event === 'index_file.invalid');
    expect(lines).toHaveLength(1);
    expect(lines[0]?.objectKey).toBe('bundles/index/full.json');
    expect(JSON.stringify(lines[0])).not.toContain('fixture-content');
    expect(await bucket.readIndexFile('bundles/index/geometry.json', FixtureSchema)).toBeNull();
  });

  it('lists a prefix and deletes keys', async () => {
    const { bucket } = await make();
    for (const key of [listed('a', '1'), listed('a', '2'), listed('b', '1'), cached]) {
      await bucket.putBytes(key, Buffer.from(key), 'text/plain');
    }
    const found: string[] = [];
    for await (const info of bucket.list(bucketKeys.datasetPrefix('a'))) {
      found.push(info.key);
      expect(info.size).toBe(info.key.length);
      expect(info.lastModified).toBeInstanceOf(Date);
    }
    expect(found.sort()).toEqual([listed('a', '1'), listed('a', '2')]);
    await bucket.delete([listed('a', '1'), cached]);
    await bucket.delete([]);
    expect(await bucket.head(listed('a', '1'))).toBeNull();
    expect(await bucket.head(cached)).toBeNull();
    expect(await bucket.head(listed('b', '1'))).not.toBeNull();
  });
}
