import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { bucketKeys } from '../bucket.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { HostRegistrySchema } from './hosts.ts';
import {
  HostModesFileSchema,
  STRIKE_BASIS,
  liftReenabledHostModes,
  readHostModes,
  recordHostResult,
  repairHostState,
} from './host-modes.ts';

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
      next_probe_at: '2026-12-09T02:37:00.000Z',
    });
    const beforeProbe = '2026-12-08T12:00:00.000Z';
    await recordHostResult(bucket, HOST, 'ok', beforeProbe);
    expect((await readHostModes(bucket))[HOST]).toMatchObject({
      mode: 'browser-local',
      consecutive_challenges: 0,
      last_result: 'ok',
      last_checked_at: beforeProbe,
      since: T2,
      next_probe_at: '2026-12-09T02:37:00.000Z',
    });
    // A clean ok after the 1-day next_probe_at clears the browser-local entry completely.
    await recordHostResult(bucket, HOST, 'ok', '2026-12-09T02:37:00.000Z');
    expect((await readHostModes(bucket))[HOST]).toBeUndefined();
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

describe('the repair after the strike rule (D-1005)', () => {
  const LEGACY = {
    mode: 'browser',
    consecutive_challenges: 1,
    last_result: 'challenge',
    last_checked_at: T1,
    since: T1,
  };

  it('an entry written without a strike basis reads as none', async () => {
    const bucket = createMemoryBucket();
    await bucket.putBytes(
      bucketKeys.browserHostModes(),
      Buffer.from(JSON.stringify({ [HOST]: LEGACY })),
      'application/json',
    );
    expect(await readHostModes(bucket)).toEqual({});
  });

  it('drops unbacked entries, lifts plain-status blocks, keeps challenge blocks, then does nothing', async () => {
    const bucket = createMemoryBucket();
    await recordHostResult(bucket, 'kept.example.test', 'challenge', T1);
    const stored = await bucket.getJson(bucketKeys.browserHostModes(), HostModesFileSchema);
    await bucket.putBytes(
      bucketKeys.browserHostModes(),
      Buffer.from(JSON.stringify({ ...stored, 'api.example.test': LEGACY, [HOST]: LEGACY })),
      'application/json',
    );
    const block = (reason: 'challenge' | 'first_request_403' | 'repeated_429') => ({
      status: 'blocked_from_ci' as const,
      since: T1,
      last_status: 403,
      last_checked_at: T1,
      reason,
    });
    await bucket.putBytes(
      bucketKeys.hosts(),
      Buffer.from(
        JSON.stringify({
          'api.example.test': block('first_request_403'),
          'busy.example.test': block('repeated_429'),
          'walled.example.test': block('challenge'),
        }),
      ),
      'application/json',
    );
    const { log, lines } = captureLogger();
    expect(await repairHostState(bucket, log)).toEqual({
      modesBefore: 3,
      modesAfter: 1,
      modesReset: 2,
      blockedBefore: 3,
      blockedAfter: 1,
      blockedLifted: 2,
    });
    expect(Object.keys(await readHostModes(bucket))).toEqual(['kept.example.test']);
    const file = await bucket.getJson(bucketKeys.browserHostModes(), HostModesFileSchema);
    expect(Object.keys(file ?? {})).toEqual(['kept.example.test']);
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(Object.keys(registry ?? {})).toEqual(['walled.example.test']);
    expect(lines.find((line) => line.parsed.event === 'host_state.repaired')?.parsed).toMatchObject(
      { modesBefore: 3, modesAfter: 1, blockedLifted: 2 },
    );
    // Once every entry has its basis the repair writes nothing, and a new plain block stays.
    await bucket.putJson(
      bucketKeys.hosts(),
      { 'api.example.test': block('first_request_403') },
      HostRegistrySchema,
    );
    expect(await repairHostState(bucket, log)).toBeNull();
    expect(
      Object.keys((await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema)) ?? {}),
    ).toEqual(['api.example.test']);
  });

  it('an absent file is nothing to repair', async () => {
    expect(await repairHostState(createMemoryBucket(), captureLogger().log)).toBeNull();
  });

  it('lifts stale browser-local marks on plain-GET reenabled hosts while keeping fresh marks', async () => {
    const bucket = createMemoryBucket();
    const stale = '2026-12-22T00:00:00.000Z';
    const fresh = '2026-12-25T10:00:00.000Z';
    await bucket.putJson(
      bucketKeys.browserHostModes(),
      {
        'www.cga.ct.gov': {
          mode: 'browser-local',
          consecutive_challenges: 2,
          last_result: 'challenge',
          last_checked_at: stale,
          since: stale,
          strike_basis: STRIKE_BASIS,
        },
        'www.miamidade.gov': {
          mode: 'browser-local',
          consecutive_challenges: 2,
          last_result: 'challenge',
          last_checked_at: fresh,
          since: fresh,
          strike_basis: STRIKE_BASIS,
        },
        'other.example.gov': {
          mode: 'browser-local',
          consecutive_challenges: 2,
          last_result: 'challenge',
          last_checked_at: stale,
          since: stale,
          strike_basis: STRIKE_BASIS,
        },
      },
      HostModesFileSchema,
    );
    const { log } = captureLogger();
    expect(await liftReenabledHostModes(bucket, log)).toEqual(['www.cga.ct.gov']);
    expect(Object.keys(await readHostModes(bucket)).sort()).toEqual([
      'other.example.gov',
      'www.miamidade.gov',
    ]);
  });
});
