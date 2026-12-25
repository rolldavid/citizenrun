import { BUNDLE_LOAD_STATUS_KEY, BundleLoadStatusSchema } from '@citizenrun/shared';
import type { BundleLoadStatus } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext } from '../testing/filings.ts';
import {
  WITHHOLDABLE,
  adviseOnShrink,
  currentLoads,
  isWithholdable,
  parseWithholdFlag,
  shrinkWarnings,
} from './load-status.ts';

function statusReceipt(checkedAt: string, loadedAt = '2026-12-21T16:00:00.000Z'): BundleLoadStatus {
  return BundleLoadStatusSchema.parse({
    checked_at: checkedAt,
    loads: [
      {
        kind: 'full',
        latest: '20261221T150000Z-full',
        status: 'loaded',
        failed_gate: null,
        active: {
          version: '20261221T150000Z-full',
          loaded_at: loadedAt,
          rows: { offices: 100, results: 500 },
        },
      },
    ],
  });
}

describe('advisory comparison against the last accepted edition', () => {
  it('detects a rejected decline, handles partitions and ignores omitted tables', () => {
    const before = { office_powers: 454268, offices: 100, filing_tracks: 200 };
    expect(
      shrinkWarnings(before, [
        { name: 'office_powers', rows: 425844 },
        { name: 'offices', rows: 20 },
        { name: 'offices', rows: 75 },
      ]),
    ).toEqual([{ table: 'office_powers', before: 454268, rows: 425844, shortfall: 5711 }]);
    expect(shrinkWarnings(before, [{ name: 'office_powers', rows: 454592 }])).toEqual([]);
    expect(shrinkWarnings(before, [{ name: 'offices', rows: 0 }])).toEqual([
      { table: 'offices', before: 100, rows: 0, shortfall: 95 },
    ]);
  });

  it('rejects mixed versions, unknown gates, unexpected fields, duplicate kinds and impossible totals', () => {
    const row = {
      kind: 'full',
      latest: '20261220T225238Z-full',
      status: 'rejected',
      failed_gate: 'shrink:office_powers',
      active: {
        version: '20261220T093511Z-full',
        loaded_at: '2026-12-20T11:00:00.000Z',
        rows: { offices: 100 },
      },
    };
    const check = (...loads: unknown[]) =>
      BundleLoadStatusSchema.safeParse({ checked_at: '2026-12-21T00:00:00.000Z', loads }).success;
    expect(check(row)).toBe(true);
    expect(check(row, row)).toBe(false);
    for (const change of [
      { kind: 'records' },
      { failed_gate: 'private' },
      { detail: 'private' },
      { status: 'loaded' },
      { active: { ...row.active, version: row.latest } },
      { active: { ...row.active, rows: { offices: -1 } } },
      { active: { ...row.active, rows: { private: 9 } } },
    ])
      expect(check({ ...row, ...change })).toBe(false);
  });
});

describe('currentLoads clock and reason checks', () => {
  it('reads the clock after fetching the receipt so a poll finishing after process start is accepted', async () => {
    const bucket = createMemoryBucket();
    const receipt = statusReceipt('2026-12-21T18:45:10.000Z');
    await bucket.putJson(BUNDLE_LOAD_STATUS_KEY, receipt, BundleLoadStatusSchema);

    const events: string[] = [];
    const originalGetJson = bucket.getJson.bind(bucket);
    const trackedBucket = {
      ...bucket,
      async getJson<T>(
        key: string,
        schema: Parameters<typeof bucket.getJson<T>>[1],
      ): Promise<T | null> {
        events.push('read');
        return originalGetJson(key, schema);
      },
    };
    const clock = () => {
      events.push('clock');
      return new Date('2026-12-21T18:48:00.000Z');
    };

    const result = await currentLoads(trackedBucket, clock);
    expect(result).toEqual({ status: 'ok', report: receipt });
    expect(events).toEqual(['read', 'clock']);
  });

  it('classifies missing, invalid, stale and future load reports with specific reasons', async () => {
    const bucket = createMemoryBucket();
    const readAt = () => new Date('2026-12-21T18:48:00.000Z');

    expect(await currentLoads(bucket, readAt)).toEqual({ status: 'missing', report: null });

    await bucket.putBytes(
      BUNDLE_LOAD_STATUS_KEY,
      Buffer.from('{"broken":true}'),
      'application/json',
    );
    expect(await currentLoads(bucket, readAt)).toEqual({ status: 'invalid', report: null });

    // 61 minutes old -> stale, but keeps the last known accepted receipt for fallback.
    const staleReceipt = statusReceipt('2026-12-21T17:47:00.000Z');
    await bucket.putJson(BUNDLE_LOAD_STATUS_KEY, staleReceipt, BundleLoadStatusSchema);
    expect(await currentLoads(bucket, readAt)).toEqual({ status: 'stale', report: staleReceipt });

    // 5 minutes ahead of real clock -> future.
    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      statusReceipt('2026-12-21T18:53:00.000Z'),
      BundleLoadStatusSchema,
    );
    expect(await currentLoads(bucket, readAt)).toEqual({ status: 'future', report: null });

    // Active loaded_at after checked_at -> invalid.
    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      statusReceipt('2026-12-21T18:45:10.000Z', '2026-12-21T18:46:00.000Z'),
      BundleLoadStatusSchema,
    );
    expect(await currentLoads(bucket, readAt)).toEqual({ status: 'invalid', report: null });
  });

  it('logs the specific unavailable reason in adviseOnShrink', () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = filingsRunContext({ bucket, now: '2026-12-21T18:44:02.000Z', log });

    adviseOnShrink(ctx, { status: 'stale', report: null }, []);
    adviseOnShrink(ctx, { status: 'future', report: null }, []);
    adviseOnShrink(ctx, { status: 'invalid', report: null }, []);
    adviseOnShrink(ctx, { status: 'missing', report: null }, []);

    expect(
      lines
        .filter((line) => line.parsed.event === 'bundle.accepted_counts_unavailable')
        .map((line) => line.parsed.reason),
    ).toEqual(['stale', 'future', 'invalid', 'missing']);
  });
});

describe('WITHHOLDABLE allowlist and flag parsing', () => {
  it('permits only results and rejects forms and parent tables', () => {
    expect(WITHHOLDABLE).toEqual(['results']);
    expect(isWithholdable('results')).toBe(true);
    for (const disallowed of [
      'forms',
      'people',
      'offices',
      'jurisdictions',
      'districts',
      'elections',
      'officeholders',
      '',
    ]) {
      expect(isWithholdable(disallowed), disallowed).toBe(false);
    }

    expect(parseWithholdFlag('results')).toEqual(['results']);
    for (const invalid of ['people', 'forms', 'results,forms', 'results,results', '', 'offices']) {
      expect(parseWithholdFlag(invalid), invalid).toBeNull();
    }
  });
});
