import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { bucketKeys } from '../bucket.ts';
import { HostModesFileSchema, readHostModes, recordHostResult } from './host-modes.ts';

const HOST = 'a.example.test';
const T1 = '2026-12-01T02:37:00.000Z';
const T2 = '2026-12-08T02:37:00.000Z';
const T3 = '2026-12-15T02:37:00.000Z';

describe('host modes (PIPE-host-registry)', () => {
  it('two strikes flip the host to browser-local; one ok resets the count', async () => {
    const bucket = createMemoryBucket();
    await recordHostResult(bucket, 'A.example.test', 'challenge', T1);
    expect((await readHostModes(bucket))[HOST]).toEqual({
      mode: 'browser',
      consecutive_challenges: 1,
      last_result: 'challenge',
      last_checked_at: T1,
      since: T1,
    });
    await recordHostResult(bucket, HOST, 'challenge', T2);
    expect((await readHostModes(bucket))[HOST]).toEqual({
      mode: 'browser-local',
      consecutive_challenges: 2,
      last_result: 'challenge',
      last_checked_at: T2,
      since: T2,
    });
    await recordHostResult(bucket, HOST, 'ok', T3);
    expect((await readHostModes(bucket))[HOST]).toMatchObject({
      mode: 'browser-local',
      consecutive_challenges: 0,
      last_result: 'ok',
      last_checked_at: T3,
      since: T2,
    });
  });

  it('an ok between two challenges keeps the host browser', async () => {
    const bucket = createMemoryBucket();
    await recordHostResult(bucket, HOST, 'challenge', T1);
    await recordHostResult(bucket, HOST, 'ok', T2);
    await recordHostResult(bucket, HOST, 'challenge', T3);
    expect((await readHostModes(bucket))[HOST]).toMatchObject({
      mode: 'browser',
      consecutive_challenges: 1,
    });
  });

  it('an error changes neither the count nor the mode', async () => {
    const bucket = createMemoryBucket();
    await recordHostResult(bucket, HOST, 'challenge', T1);
    await recordHostResult(bucket, HOST, 'error', T2);
    expect((await readHostModes(bucket))[HOST]).toMatchObject({
      mode: 'browser',
      consecutive_challenges: 1,
      last_result: 'error',
    });
  });

  it('an ok on a host with no entry writes nothing', async () => {
    const bucket = createMemoryBucket();
    expect(await recordHostResult(bucket, HOST, 'ok', T1)).toEqual({});
    expect(await bucket.head(bucketKeys.browserHostModes())).toBeNull();
  });

  it('keeps the other hosts, and reads an absent or invalid file as none', async () => {
    const bucket = createMemoryBucket();
    expect(await readHostModes(bucket)).toEqual({});
    await recordHostResult(bucket, 'b.example.test', 'challenge', T1);
    await recordHostResult(bucket, HOST, 'challenge', T2);
    const file = await bucket.getJson(bucketKeys.browserHostModes(), HostModesFileSchema);
    expect(Object.keys(file ?? {}).sort()).toEqual([HOST, 'b.example.test']);
    await bucket.putBytes(
      bucketKeys.browserHostModes(),
      Buffer.from('{"a.example.test":{"mode":"http"}}'),
      'application/json',
    );
    expect(await readHostModes(bucket)).toEqual({});
  });
});
