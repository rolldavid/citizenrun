import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../bucket.ts';
import { getTestBucket, resetStorage } from '../../testing/setup.ts';
import { HostModesFileSchema, readHostModes, recordHostResult } from './host-modes.ts';

const HOST = 'a.example.test';

beforeEach(async () => {
  await resetStorage();
});

describe('host modes in the store', () => {
  it('strikes are read, changed and written through the bucket', async () => {
    const { bucket } = await getTestBucket('data');
    expect(await readHostModes(bucket)).toEqual({});
    await recordHostResult(bucket, HOST, 'challenge', '2026-12-01T02:37:00.000Z');
    await recordHostResult(bucket, HOST, 'challenge', '2026-12-08T02:37:00.000Z');
    const stored = await bucket.getJson(bucketKeys.browserHostModes(), HostModesFileSchema);
    expect(stored?.[HOST]).toMatchObject({ mode: 'browser-local', consecutive_challenges: 2 });
    expect((await bucket.head(bucketKeys.browserHostModes()))?.contentType).toBe(
      'application/json',
    );
    await recordHostResult(bucket, HOST, 'ok', '2026-12-08T12:00:00.000Z');
    expect((await readHostModes(bucket))[HOST]).toMatchObject({
      mode: 'browser-local',
      consecutive_challenges: 0,
      last_result: 'ok',
    });
    // After the 1-day probe cooldown expires, a clean ok clears the host-modes entry.
    await recordHostResult(bucket, HOST, 'ok', '2026-12-15T02:37:00.000Z');
    expect((await readHostModes(bucket))[HOST]).toBeUndefined();
  });
});
