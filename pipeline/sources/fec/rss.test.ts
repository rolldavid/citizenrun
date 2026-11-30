import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  RSS_ALL_URL,
  RssUnavailableError,
  fetchRssFilings,
  parseRss,
  parseRssCounted,
} from './rss.ts';

const FILE = join(import.meta.dirname, '__fixtures__', 'rss-all.xml');

async function feed(): Promise<string> {
  return Buffer.from((await readSavedSample(FILE)).bytes).toString('utf8');
}

describe('the FEC RSS reader', () => {
  it('items parse to RssFiling', async () => {
    const filings = parseRss(await feed());
    expect(filings).toHaveLength(1907);
    expect(filings[0]).toEqual({
      committeeId: 'C00872325',
      fileNumber: 2_050_775,
      formType: 'F3XN',
      coverageFrom: '2026-10-01',
      coverageThrough: '2026-11-23',
      reportType: 'POST-GENERAL',
    });
    const norpac = filings.filter((filing) => filing.committeeId === 'C00247403');
    expect(norpac).toEqual([expect.objectContaining({ fileNumber: 2_049_388, formType: 'F3XN' })]);
    // A filing with no coverage has nulls, never a guessed date.
    expect(
      filings.some((filing) => filing.coverageFrom === null && filing.reportType === null),
    ).toBe(true);
  });

  it('an item without a file number is skipped and counted', async () => {
    const text = (await feed()).replace('FilingId: 2050775 |', 'FilingId:  |');
    const parsed = parseRssCounted(text);
    expect(parsed.skipped).toBe(1);
    expect(parsed.filings).toHaveLength(1906);
  });

  it('fetchRssFilings reads the ALL feed once per run and filters by committee', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [RSS_ALL_URL]: { body: await feed(), contentType: 'application/rss+xml' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-11-30T12:00:00.000Z') });
    expect(await fetchRssFilings(ctx, 'C00247403')).toHaveLength(1);
    expect(await fetchRssFilings(ctx, 'C00797670')).toEqual([]);
    expect(fetcher.requests.map((req) => [req.url, req.class])).toEqual([[RSS_ALL_URL, 'api']]);
    expect(bucket.keys().some((key) => key.startsWith(bucketKeys.rawCachePrefix()))).toBe(true);
  });

  it('a refused feed fails with its reason', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [RSS_ALL_URL]: { kind: 'disallowed', reason: 'robots' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-11-30T12:00:00.000Z') });
    await expect(fetchRssFilings(ctx, 'C00247403')).rejects.toBeInstanceOf(RssUnavailableError);
  });
});
