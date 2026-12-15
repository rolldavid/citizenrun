import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { RSS_ALL_URL } from '../../sources/fec/rss.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MARKERS,
  fecFiling,
  fixtureLawFirm,
  fixtureMapping,
  fixtureOccupation,
  fixtureRun,
  rssFeed,
} from './__fixtures__/federal/zz-federal.fixtures.ts';
import type { FecFiling, FeedItem } from './__fixtures__/federal/zz-federal.fixtures.ts';
import { runIncrements } from './increments.ts';
import type { IncrementsOptions } from './increments.ts';
import {
  CATEGORY_CURSOR_KEY,
  emptyCategoryCursor,
  mergePartials,
  readCategoryCursor,
  readPartials,
  writeCategoryCursor,
} from './partials.ts';

const CAMPAIGN = 'C99999101';
const OTHER = 'C99999301';
const POSTED = (n: number) => `GET https://docquery.fec.gov/dcdev/posted/${String(n)}.fec`;

let files: CategoryFiles;

beforeAll(async () => {
  files = await loadCategoryFiles();
});

/** A quarterly campaign filing: `people` law-firm employees giving $100.00 each. */
function campaignFiling(people: readonly number[], opts: Partial<FecFiling> = {}): string {
  return fecFiling({
    committeeId: CAMPAIGN,
    form: 'F3N',
    coverageFrom: '20260701',
    coverageThrough: '20260930',
    receipts: people.map((person) => ({
      kind: 'individual',
      person,
      employer: fixtureLawFirm(person),
      occupation: fixtureOccupation(person),
      amount: '100.00',
    })),
    ...opts,
  });
}

function item(fileNumber: number, opts: Partial<FeedItem> = {}): FeedItem {
  return {
    committeeId: CAMPAIGN,
    fileNumber,
    form: 'F3N',
    coverageFrom: '07/01/2026',
    coverageThrough: '09/30/2026',
    ...opts,
  };
}

async function runOn(
  bucket: MemoryBucket,
  feed: readonly FeedItem[],
  posted: ReadonlyMap<number, string>,
  opts: Partial<IncrementsOptions> = {},
) {
  const run = await fixtureRun(bucket, { rss: rssFeed(feed), posted });
  const report = await runIncrements(run.ctx, {
    dryRun: false,
    recipients: new Set([CAMPAIGN]),
    mapping: fixtureMapping(),
    files,
    ...opts,
  });
  return { report, requests: run.requests };
}

const SORTS = (): Map<string, number> =>
  new Map(files.scheme.categories.map((category) => [category.code, category.sort]));

describe('the daily increments', () => {
  it('a new campaign filing becomes a partial and its raw file is deleted', async () => {
    const bucket = createMemoryBucket();
    const { report, requests } = await runOn(
      bucket,
      [item(2_000_001), item(2_000_002, { committeeId: OTHER }), item(2_000_003, { form: 'F3L' })],
      new Map([[2_000_001, campaignFiling([1, 2, 3, 4, 5])]]),
    );
    expect(requests).toEqual([`GET ${RSS_ALL_URL}`, POSTED(2_000_001)]);
    expect(report).toMatchObject({ taken: 1, read: 1, individualRows: 5, pending: 0, failed: 0 });
    const lines = await readPartials(bucket, 2026, CAMPAIGN);
    expect(lines).toEqual([
      {
        kind: 'filing',
        source: 'efile:2000001',
        file_num: 2_000_001,
        bound: 5,
        amends: null,
        coverage_from: '2026-07-01',
        coverage_through: '2026-09-30',
      },
      {
        kind: 'cell',
        source: 'efile:2000001',
        file_num: 2_000_001,
        code: 'naics-5411',
        cents: 50_000,
        rule_cents: 50_000,
        model_cents: 0,
        bound: 5,
      },
    ]);
    expect(bucket.keys().filter((key) => key.startsWith('raw/'))).toEqual([]);
    const cursor = await readCategoryCursor(bucket);
    expect(cursor.rss.last_file_number).toBe(2_000_003);
    expect(cursor.pending).toEqual([]);
    // No stored partial or cursor holds a contributor's text.
    const stored = bucket
      .keys()
      .filter(
        (key) =>
          key.startsWith('funding-private/categories/partials/') || key === CATEGORY_CURSOR_KEY,
      );
    expect(stored).toHaveLength(2);
    for (const key of stored) {
      const bytes = Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array());
      const text = key.endsWith('.gz')
        ? gunzipSync(bytes).toString('utf8')
        : bytes.toString('utf8');
      for (const marker of MARKERS) expect(text, key).not.toContain(marker);
    }
    // A second run reads nothing new.
    const again = await runOn(bucket, [item(2_000_001)], new Map());
    expect(again.requests).toEqual([`GET ${RSS_ALL_URL}`]);
    expect(again.report.taken).toBe(0);
  });

  it("an amendment replaces the original's partial", async () => {
    const bucket = createMemoryBucket();
    await runOn(bucket, [item(2_000_001)], new Map([[2_000_001, campaignFiling([1, 2])]]));
    await runOn(
      bucket,
      [item(2_000_005, { form: 'F3A' })],
      new Map([[2_000_005, campaignFiling([1, 2, 3], { form: 'F3A', amends: 2_000_001 })]]),
    );
    const lines = await readPartials(bucket, 2026, CAMPAIGN);
    expect(new Set(lines.map((line) => line.source))).toEqual(new Set(['efile:2000005']));
    expect(lines).toContainEqual(
      expect.objectContaining({ kind: 'filing', file_num: 2_000_005, amends: 2_000_001, bound: 3 }),
    );
    const merged = mergePartials(lines, { sorts: SORTS() });
    expect(merged.cells.baseCents).toBe(30_000);
  });

  it('a filing the bulk edition covers is skipped', async () => {
    const bucket = createMemoryBucket();
    await writeCategoryCursor(bucket, {
      ...emptyCategoryCursor(),
      indiv: {
        '2026': {
          last_modified: 'Mon, 14 Dec 2026 06:00:00 GMT',
          edition: '2026-12-14',
          streamed_at: '2026-12-14T13:07:00.000Z',
          file_numbers: [2_000_001],
        },
      },
    });
    const { report, requests } = await runOn(
      bucket,
      [item(2_000_001)],
      new Map([[2_000_001, campaignFiling([1])]]),
    );
    expect(report).toMatchObject({ taken: 1, skippedBulk: 1, read: 0 });
    expect(requests).toEqual([`GET ${RSS_ALL_URL}`]);
    expect(await readPartials(bucket, 2026, CAMPAIGN)).toEqual([]);
  });

  it('the byte budget stops and the cursor resumes', async () => {
    const bucket = createMemoryBucket();
    const posted = new Map([
      [2_000_001, campaignFiling([1])],
      [2_000_002, campaignFiling([2], { coverageFrom: '20261001', coverageThrough: '20261014' })],
      [2_000_003, campaignFiling([3], { coverageFrom: '20261015', coverageThrough: '20261103' })],
    ]);
    const feed = [item(2_000_001), item(2_000_002), item(2_000_003)];
    const first = await runOn(bucket, feed, posted, { maxBytes: 1 });
    expect(first.report).toMatchObject({ read: 1, deferred: 2, pending: 2 });
    expect(first.requests).toEqual([`GET ${RSS_ALL_URL}`, POSTED(2_000_001)]);
    expect((await readCategoryCursor(bucket)).pending.map((p) => p.file_number)).toEqual([
      2_000_002, 2_000_003,
    ]);
    // The feed has moved on and no longer lists them; the cursor still does.
    const second = await runOn(bucket, [], posted);
    expect(second.report).toMatchObject({ read: 2, pending: 0 });
    expect(second.requests).toEqual([`GET ${RSS_ALL_URL}`, POSTED(2_000_002), POSTED(2_000_003)]);
    const lines = await readPartials(bucket, 2026, CAMPAIGN);
    expect(new Set(lines.map((line) => line.source))).toEqual(
      new Set(['efile:2000001', 'efile:2000002', 'efile:2000003']),
    );
  });

  it('a dry run lists the filings and writes nothing', async () => {
    const bucket = createMemoryBucket();
    const run = await fixtureRun(bucket, { rss: rssFeed([item(2_000_001)]) });
    const before = bucket.keys();
    const report = await runIncrements(run.ctx, {
      dryRun: true,
      recipients: new Set([CAMPAIGN]),
    });
    expect(report).toMatchObject({ planned: 1, read: 0 });
    expect(run.requests).toEqual([`GET ${RSS_ALL_URL}`]);
    expect(bucket.keys()).toEqual(before);
  });

  it('a filing that fails to parse is deleted and counted', async () => {
    const bucket = createMemoryBucket();
    const bad = campaignFiling([1]).replace('100.00', '100.005');
    const { report } = await runOn(bucket, [item(2_000_001)], new Map([[2_000_001, bad]]));
    expect(report).toMatchObject({ failed: 1, read: 0, pending: 0 });
    expect(bucket.keys().filter((key) => key.startsWith('raw/'))).toEqual([]);
    expect(await readPartials(bucket, 2026, CAMPAIGN)).toEqual([]);
  });
});
