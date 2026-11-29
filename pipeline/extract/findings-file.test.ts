import { describe, expect, it } from 'vitest';
import { BucketJsonError } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { FindingsFileSchema, readFindings, writeFindings } from './findings-file.ts';
import { fixtureEntry, fixtureFindingsFile, fixtureSha } from './queue.fixtures.ts';

const SHA = fixtureSha('findings');
const FILE = fixtureFindingsFile(fixtureEntry({ text_sha256: SHA }), [
  { ref: 'o1', field: 'seats', value: 5, quote: 'The council has five seats.', scanned: false },
  { ref: 'o1', field: 'pay_period', value: 'year', quote: 'paid $5,000 a year', scanned: false },
]);

describe('findings files', () => {
  it('a findings file round-trips under its key', async () => {
    const bucket = createMemoryBucket();
    await writeFindings(bucket, FILE);
    expect(bucket.keys()).toEqual([`extract/findings/${SHA}/A.json`]);
    expect(await readFindings(bucket, SHA, 'A')).toEqual(FILE);
    // A repeated write after a crash leaves the same object.
    await writeFindings(bucket, FILE);
    expect(bucket.keys()).toEqual([`extract/findings/${SHA}/A.json`]);
  });

  it('a file with an extra key is refused before the put', async () => {
    const bucket = createMemoryBucket();
    await expect(writeFindings(bucket, { ...FILE, extra: 1 } as typeof FILE)).rejects.toThrow();
    expect(bucket.keys()).toEqual([]);
  });

  it('a missing file reads as null', async () => {
    expect(await readFindings(createMemoryBucket(), SHA, 'B')).toBeNull();
  });

  it('a stored file that fails the schema throws with its key', async () => {
    const bucket = createMemoryBucket();
    const key = `extract/findings/${SHA}/A.json`;
    await bucket.putBytes(
      key,
      Buffer.from(JSON.stringify({ ...FILE, status: 'done' })),
      'application/json',
    );
    const error: unknown = await readFindings(bucket, SHA, 'A').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BucketJsonError);
    expect((error as BucketJsonError).objectKey).toBe(key);
  });

  it('a custom id that is not 40 hex characters and a pass letter is refused', () => {
    expect(FindingsFileSchema.safeParse(FILE).success).toBe(true);
    for (const customId of [
      `${SHA.slice(0, 39)}A`,
      `${SHA.slice(0, 40)}C`,
      SHA.slice(0, 40),
      `${SHA.slice(0, 39)}GA`,
    ]) {
      expect(FindingsFileSchema.safeParse({ ...FILE, custom_id: customId }).success).toBe(false);
    }
  });

  it('a quote with a control character is refused', () => {
    const findings = [{ ...FILE.findings[0], quote: 'five\u0007seats' }];
    expect(FindingsFileSchema.safeParse({ ...FILE, findings }).success).toBe(false);
  });
});
