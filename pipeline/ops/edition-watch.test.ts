import { BundlePointerSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  FULL_EDITION_MAX_AGE_HOURS,
  checkFullEditionAge,
  evaluateFullEditionAge,
  formatFullEditionAgeAlarm,
} from './edition-watch.ts';

const NOW = new Date('2026-12-27T10:43:00.000Z');
const HOUR_MS = 3_600_000;

function publishedHoursAgo(hours: number): string {
  return new Date(NOW.getTime() - hours * HOUR_MS).toISOString();
}

describe('full-edition 30-hour write-age watch', () => {
  it('stays green at or below 30 hours and rings strictly past 30 hours', () => {
    expect(FULL_EDITION_MAX_AGE_HOURS).toBe(30);

    const atThirty = evaluateFullEditionAge(
      { version: '20261226T044300Z-full', published_at: publishedHoursAgo(30) },
      NOW,
    );
    expect(atThirty.ok).toBe(true);
    expect(atThirty.status).toBe('fresh');
    expect(atThirty.ageHours).toBe(30);

    const pastThirty = evaluateFullEditionAge(
      { version: '20261226T040000Z-full', published_at: publishedHoursAgo(30.5) },
      NOW,
    );
    expect(pastThirty.ok).toBe(false);
    expect(pastThirty.status).toBe('stale');
    expect(pastThirty.ageHours).toBeCloseTo(30.5, 5);
    expect(formatFullEditionAgeAlarm(pastThirty)).toContain('20261226T040000Z-full');
    expect(formatFullEditionAgeAlarm(pastThirty)).toContain('30.5h');
  });

  it('stays silent when no full edition pointer exists yet', async () => {
    const bucket = createMemoryBucket();
    const result = await checkFullEditionAge(bucket, NOW);
    expect(result).toEqual({
      ok: true,
      status: 'none',
      version: null,
      publishedAt: null,
      ageHours: null,
      thresholdHours: 30,
    });
  });

  it('reads bundles/index/full.json and measures published_at write time rather than load time', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version: '20261225T200000Z-full',
        manifest: 'bundles/20261225T200000Z-full/manifest.json',
        published_at: publishedHoursAgo(38.7),
      },
      BundlePointerSchema,
    );

    const stale = await checkFullEditionAge(bucket, NOW);
    expect(stale.ok).toBe(false);
    expect(stale.status).toBe('stale');
    expect(stale.version).toBe('20261225T200000Z-full');
    expect(stale.ageHours).toBeCloseTo(38.7, 2);

    // A newly written full edition (2h ago) is fresh even before any worker load completes.
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version: '20261227T084300Z-full',
        manifest: 'bundles/20261227T084300Z-full/manifest.json',
        published_at: publishedHoursAgo(2),
      },
      BundlePointerSchema,
    );
    const fresh = await checkFullEditionAge(bucket, NOW);
    expect(fresh.ok).toBe(true);
    expect(fresh.status).toBe('fresh');
    expect(fresh.version).toBe('20261227T084300Z-full');
  });
});
