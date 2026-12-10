import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  PlatformTotalSchema,
  finishPlatformTotals,
  loadConduitEarmarks,
  newPlatformAccumulator,
  platformAccumulatorResult,
  takePlatformRow,
} from './platforms.ts';
import type { ConduitEarmarkIndex, PlatformTotal } from './platforms.ts';
import { rawContext } from './raw-testing.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'platforms');
const CAMPAIGN = 'C99999101';
const OTHER_CAMPAIGN = 'C99999102';
const PLATFORM = 'C99999801';
const CONDUIT = 'C99999901';

type Row = { campaign: string; platform: string; amountCents: number; date: string | null };

/** Twelve platform rows of the campaign, one a day from 2026-09-01; the first six are earmarked. */
const AMOUNTS = [250, 500, 1000, 100, 2000, 750, 300, 1500, 50, 400, 600, 800].map((d) => d * 100);
const ROWS: Row[] = AMOUNTS.map((amountCents, i) => ({
  campaign: CAMPAIGN,
  platform: PLATFORM,
  amountCents,
  date: `2026-09-${String(i + 1).padStart(2, '0')}`,
}));

function index(
  earmarks: readonly { campaign: string; amountCents: number; date: string }[],
  pending: readonly string[] = [],
): ConduitEarmarkIndex {
  const remaining = new Map<string, number>();
  for (const e of earmarks) {
    const key = `${e.campaign}|${String(e.amountCents)}|${e.date}`;
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  return { remaining, pending: new Set(pending) };
}

function fold(rows: readonly Row[], idx: ConduitEarmarkIndex, cycle = 2026): PlatformTotal[] {
  const acc = newPlatformAccumulator(idx);
  for (const row of rows) {
    takePlatformRow(acc, row);
  }
  const totals = finishPlatformTotals(platformAccumulatorResult(acc), cycle, idx);
  for (const line of totals) {
    PlatformTotalSchema.parse(line);
  }
  return totals;
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
const firstSix = () =>
  index(
    ROWS.slice(0, 6).map((r) => ({
      campaign: CAMPAIGN,
      amountCents: r.amountCents,
      date: r.date ?? '',
    })),
  );

describe('PIPE-money-platforms: the match and the totals', () => {
  it("a fixture where half of a platform's recipient-side rows match a conduit's raw rows gives a total of the other half", () => {
    expect(fold(ROWS, firstSix())).toEqual([
      {
        campaign_committee_id: CAMPAIGN,
        platform_committee_id: PLATFORM,
        cycle: 2026,
        status: 'total',
        cents: sum(AMOUNTS.slice(6)),
        rows: 6,
        matched_rows: 6,
        matched_cents: sum(AMOUNTS.slice(0, 6)),
      },
    ]);
  });

  it('an earmark row matches at most one platform row', () => {
    const twin: Row = {
      campaign: CAMPAIGN,
      platform: PLATFORM,
      amountCents: 77_700,
      date: '2026-10-01',
    };
    const acc = newPlatformAccumulator(
      index([{ campaign: CAMPAIGN, amountCents: 77_700, date: '2026-10-01' }]),
    );
    takePlatformRow(acc, twin);
    takePlatformRow(acc, { ...twin });
    expect(platformAccumulatorResult(acc).totals).toEqual([
      {
        campaign: CAMPAIGN,
        platform: PLATFORM,
        remainderCents: 77_700,
        remainderRows: 1,
        matchedRows: 1,
        matchedCents: 77_700,
      },
    ]);
  });

  it('a different date or amount does not match', () => {
    const idx = index([{ campaign: CAMPAIGN, amountCents: 50_000, date: '2026-09-02' }]);
    const acc = newPlatformAccumulator(idx);
    // A day later, a cent more, another campaign, no date, and a negative row of the same size.
    takePlatformRow(acc, {
      campaign: CAMPAIGN,
      platform: PLATFORM,
      amountCents: 50_000,
      date: '2026-09-03',
    });
    takePlatformRow(acc, {
      campaign: CAMPAIGN,
      platform: PLATFORM,
      amountCents: 50_001,
      date: '2026-09-02',
    });
    takePlatformRow(acc, {
      campaign: OTHER_CAMPAIGN,
      platform: PLATFORM,
      amountCents: 50_000,
      date: '2026-09-02',
    });
    takePlatformRow(acc, {
      campaign: CAMPAIGN,
      platform: PLATFORM,
      amountCents: 50_000,
      date: null,
    });
    takePlatformRow(acc, {
      campaign: CAMPAIGN,
      platform: PLATFORM,
      amountCents: -50_000,
      date: '2026-09-02',
    });
    const totals = platformAccumulatorResult(acc).totals;
    expect(totals.map((t) => [t.campaign, t.matchedRows, t.remainderRows])).toEqual([
      [CAMPAIGN, 0, 4],
      [OTHER_CAMPAIGN, 0, 1],
    ]);
    expect(idx.remaining.get(`${CAMPAIGN}|50000|2026-09-02`)).toBe(1);
  });

  it('four remainder rows give status small with no numbers; five give a total', () => {
    const none = index([]);
    expect(fold(ROWS.slice(0, 4), none)).toEqual([
      {
        campaign_committee_id: CAMPAIGN,
        platform_committee_id: PLATFORM,
        cycle: 2026,
        status: 'small',
        cents: null,
        rows: null,
        matched_rows: null,
        matched_cents: null,
      },
    ]);
    expect(fold(ROWS.slice(0, 5), index([]))).toEqual([
      expect.objectContaining({ status: 'total', cents: sum(AMOUNTS.slice(0, 5)), rows: 5 }),
    ]);
    // A remainder at or below zero on five rows is still written as its value.
    const refunds = ROWS.slice(0, 5).map((r) => ({ ...r, amountCents: -r.amountCents }));
    expect(fold(refunds, index([]))[0]).toMatchObject({
      status: 'total',
      cents: -sum(AMOUNTS.slice(0, 5)),
      rows: 5,
    });
  });

  it('four matched rows give matched_rows and matched_cents null while the total is still written', () => {
    const four = index(
      ROWS.slice(0, 4).map((r) => ({
        campaign: CAMPAIGN,
        amountCents: r.amountCents,
        date: r.date ?? '',
      })),
    );
    expect(fold(ROWS, four)).toEqual([
      {
        campaign_committee_id: CAMPAIGN,
        platform_committee_id: PLATFORM,
        cycle: 2026,
        status: 'total',
        cents: sum(AMOUNTS.slice(4)),
        rows: 8,
        matched_rows: null,
        matched_cents: null,
      },
    ]);
  });

  it('a campaign whose private line has no earmarks key is pending_conduit_rows with no numbers', async () => {
    const bucket = createMemoryBucket();
    await bucket.putBytes(
      bucketKeys.txnKey(2024, CAMPAIGN, CONDUIT),
      readFileSync(join(FIXTURES, 'zz-txn-2024-C99999101-C99999901.ndjson.gz')),
      'application/gzip',
    );
    await bucket.putBytes(
      bucketKeys.txnKey(2026, CAMPAIGN, CONDUIT),
      readFileSync(join(FIXTURES, 'zz-txn-2026-C99999101-C99999901.ndjson.gz')),
      'application/gzip',
    );
    const { ctx, events } = await rawContext(bucket, new Map());
    const covered = new Set([CAMPAIGN, OTHER_CAMPAIGN]);
    const old = await loadConduitEarmarks(ctx, { cycle: 2024, coveredCampaigns: covered });
    expect([...old.pending]).toEqual([CAMPAIGN]);
    expect(old.remaining.size).toBe(0);
    expect(fold(ROWS, old, 2024)).toEqual([
      {
        campaign_committee_id: CAMPAIGN,
        platform_committee_id: PLATFORM,
        cycle: 2024,
        status: 'pending_conduit_rows',
        cents: null,
        rows: null,
        matched_rows: null,
        matched_cents: null,
      },
    ]);
    // The 2026 line carries earmarks: six index entries, nothing pending, and the fixture's half matched.
    const fresh = await loadConduitEarmarks(ctx, { cycle: 2026, coveredCampaigns: covered });
    expect(fresh.pending.size).toBe(0);
    expect(fresh.remaining.size).toBe(6);
    expect(fold(ROWS, fresh)[0]).toMatchObject({ status: 'total', rows: 6, matched_rows: 6 });
    // The log carries counts only: no amount, date or transaction id of the index.
    const logged = JSON.stringify(events());
    expect(logged).not.toContain('2026-09-01');
    expect(logged).not.toContain('FIXTURE-');
    expect(logged).not.toContain('25000');
  });

  it("a Form 3L parse result under the campaign is not read as a conduit's line", async () => {
    const bucket = createMemoryBucket();
    await bucket.putBytes(
      `funding-private/txn/2024/${CAMPAIGN}/form3l.ndjson.gz`,
      readFileSync(join(FIXTURES, 'zz-txn-2024-C99999101-C99999901.ndjson.gz')),
      'application/gzip',
    );
    const { ctx } = await rawContext(bucket, new Map());
    const idx = await loadConduitEarmarks(ctx, {
      cycle: 2024,
      coveredCampaigns: new Set([CAMPAIGN]),
    });
    expect(idx.pending.size).toBe(0);
  });

  it('the totals do not depend on the order of the rows', () => {
    const rows: Row[] = [
      ...ROWS,
      { campaign: CAMPAIGN, platform: PLATFORM, amountCents: 25_000, date: '2026-09-01' },
      { campaign: CAMPAIGN, platform: PLATFORM, amountCents: -10_000, date: '2026-09-20' },
      { campaign: OTHER_CAMPAIGN, platform: PLATFORM, amountCents: 30_000, date: '2026-09-01' },
    ];
    const forward = fold(rows, firstSix());
    const backward = fold([...rows].reverse(), firstSix());
    const shuffled = fold(
      rows
        .map((row, i) => ({ row, k: (i * 7) % rows.length }))
        .sort((a, b) => a.k - b.k)
        .map((x) => x.row),
      firstSix(),
    );
    expect(backward).toEqual(forward);
    expect(shuffled).toEqual(forward);
    expect(forward.map((t) => [t.campaign_committee_id, t.status, t.rows, t.matched_rows])).toEqual(
      [
        [CAMPAIGN, 'total', 8, 6],
        [OTHER_CAMPAIGN, 'small', null, null],
      ],
    );
  });

  it('a line with a number under five fails the stage schema', () => {
    const base = {
      campaign_committee_id: CAMPAIGN,
      platform_committee_id: PLATFORM,
      cycle: 2026,
    };
    expect(
      PlatformTotalSchema.safeParse({
        ...base,
        status: 'total',
        cents: 100,
        rows: 4,
        matched_rows: null,
        matched_cents: null,
      }).success,
    ).toBe(false);
    expect(
      PlatformTotalSchema.safeParse({
        ...base,
        status: 'total',
        cents: 100,
        rows: 5,
        matched_rows: 4,
        matched_cents: 400,
      }).success,
    ).toBe(false);
    expect(
      PlatformTotalSchema.safeParse({
        ...base,
        status: 'small',
        cents: 100,
        rows: null,
        matched_rows: null,
        matched_cents: null,
      }).success,
    ).toBe(false);
  });
});
