import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { memoryBucket } from '../testing/filings.ts';
import { addFirstSeen, firstSeenKey, readFirstSeen, recordFirstSeen } from './first-seen.ts';

const FIRST = '2027-05-04T09:29:00.000Z';
const LATER = '2027-05-04T10:29:00.000Z';
const KEY_A = 'ZZ|zz-alpha|2027-11-02|fixture office|Alpha Fixture';
const KEY_B = 'ZZ|zz-alpha|2027-11-02|fixture office|Beta Fixture';

describe('first-seen keys', () => {
  it('a key seen twice keeps its first time', async () => {
    const bucket = memoryBucket();
    expect(
      await recordFirstSeen(bucket, { source: 'zz-alpha', keys: [KEY_A], fetchedAt: FIRST }),
    ).toEqual({ added: 1, total: 1 });
    expect(
      await recordFirstSeen(bucket, {
        source: 'zz-alpha',
        keys: [KEY_A, KEY_B],
        fetchedAt: LATER,
      }),
    ).toEqual({ added: 1, total: 2 });
    const file = await readFirstSeen(bucket, 'zz-alpha');
    expect(file.keys).toEqual({ [KEY_A]: FIRST, [KEY_B]: LATER });
  });

  it('an earlier fetch time never replaces a key already seen', () => {
    const file = { version: 1 as const, source: 'zz-alpha', keys: { [KEY_A]: LATER } };
    expect(addFirstSeen(file, [KEY_A], FIRST)).toEqual({ file, added: 0 });
  });

  it('writes nothing when no key is new', async () => {
    const bucket = memoryBucket();
    await recordFirstSeen(bucket, { source: 'zz-alpha', keys: [KEY_A], fetchedAt: FIRST });
    const bytes = await bucket.getBytes(firstSeenKey('zz-alpha'));
    const writes: string[] = [];
    const watching = {
      ...bucket,
      putBytes(key: string, body: Uint8Array, type: string) {
        writes.push(key);
        return bucket.putBytes(key, body, type);
      },
    };
    expect(
      await recordFirstSeen(watching, { source: 'zz-alpha', keys: [KEY_A], fetchedAt: LATER }),
    ).toEqual({ added: 0, total: 1 });
    expect(writes).toEqual([]);
    expect(await bucket.getBytes(firstSeenKey('zz-alpha'))).toEqual(bytes);
  });

  it('keeps one file per source under pipeline-state/filings/first-seen/', async () => {
    const bucket = memoryBucket();
    await recordFirstSeen(bucket, { source: 'zz-alpha', keys: [KEY_A], fetchedAt: FIRST });
    await recordFirstSeen(bucket, { source: 'zz-beta', keys: [KEY_A], fetchedAt: LATER });
    expect(bucket.keys().sort()).toEqual([
      'pipeline-state/filings/first-seen/zz-alpha.json.gz',
      'pipeline-state/filings/first-seen/zz-beta.json.gz',
    ]);
    expect((await readFirstSeen(bucket, 'zz-beta')).keys).toEqual({ [KEY_A]: LATER });
  });

  it('a file that does not read, or is another source, reads as empty', async () => {
    const bucket = memoryBucket();
    await bucket.putBytes(firstSeenKey('zz-alpha'), Buffer.from('not gzip'), 'application/gzip');
    expect((await readFirstSeen(bucket, 'zz-alpha')).keys).toEqual({});
    await bucket.putBytes(
      firstSeenKey('zz-alpha'),
      gzipSync(JSON.stringify({ version: 1, source: 'zz-beta', keys: { [KEY_A]: FIRST } })),
      'application/gzip',
    );
    expect((await readFirstSeen(bucket, 'zz-alpha')).keys).toEqual({});
    expect(() => firstSeenKey('../escape')).toThrow();
  });
});
