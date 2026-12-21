import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { streetAddressesIn } from '../../money/bulk-test-support.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  RSS_ALL_URL,
  RssUnavailableError,
  fetchRssFilings,
  isLoggedForm,
  mergeFilingsLog,
  parseFilingsFeed,
  parseRss,
  parseRssCounted,
  readFilingsFeed,
  rssGapOf,
  rssInstant,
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
      [RSS_ALL_URL]: { kind: 'disallowed', reason: 'blocked_host' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-11-30T12:00:00.000Z') });
    await expect(fetchRssFilings(ctx, 'C00247403')).rejects.toBeInstanceOf(RssUnavailableError);
  });
});

describe('the filings log of the money pipeline', () => {
  const SEEN = '2026-12-04T12:00:00.000Z';

  it('the saved excerpt parses with the expected fields', async () => {
    const { filings } = parseFilingsFeed(await feed());
    expect(filings).toHaveLength(1907);
    // The first item: F3XN of C00872325, published Mon, 30 Nov 2026 20:00:47 GMT.
    expect(filings[0]).toEqual({
      committeeId: 'C00872325',
      fileNumber: 2_050_775,
      formType: 'F3XN',
      coverageFrom: '2026-10-01',
      coverageThrough: '2026-11-23',
      reportType: 'POST-GENERAL',
      publishedAt: '2026-11-30T20:00:47.000Z',
      filedOn: '2026-11-30',
    });
  });

  it('reads publication dates with their zone', () => {
    expect(rssInstant('Mon, 30 Nov 2026 20:00:47 GMT')).toBe('2026-11-30T20:00:47.000Z');
    expect(rssInstant('Fri, 30 Oct 2026 22:48:48 -0400')).toBe('2026-10-31T02:48:48.000Z');
    expect(rssInstant('Fri, 31 Feb 2026 22:48:48 GMT')).toBeNull();
    expect(rssInstant('yesterday')).toBeNull();
  });

  it('an F3X item and an F3 item of the saved feed are logged; an F99 item is not logged', async () => {
    const { filings } = parseFilingsFeed(await feed());
    const { entries, appended } = mergeFilingsLog([], filings, SEEN);
    const logged = filings.filter((filing) => isLoggedForm(filing.formType));
    expect(appended).toBe(logged.length);
    expect(entries.map((entry) => entry.fileNumber)).toContain(2_050_775);
    // F3N of C00890921 (2050719), a campaign committee's report, is logged for its own spending
    // (D-942 O-O); F99 2050734 is not logged; F1N of C00676544 (2050769) is.
    expect(entries.find((entry) => entry.fileNumber === 2_050_719)).toMatchObject({
      committeeId: 'C00890921',
      form: 'F3N',
    });
    expect(entries.some((entry) => entry.fileNumber === 2_050_734)).toBe(false);
    expect(entries.find((entry) => entry.fileNumber === 2_050_769)).toMatchObject({
      committeeId: 'C00676544',
      form: 'F1N',
      filedOn: '2026-11-30',
      seenAt: SEEN,
    });
    const forms = new Set(entries.map((entry) => entry.form.slice(0, 3)));
    for (const form of ['F3X', 'F1A', 'F1N', 'F1M', 'F3N']) {
      expect(forms.has(form), form).toBe(true);
    }
    expect([...forms].every((form) => /^(F3X|F3L|F3[NAT]?|F1[NAM]?)$/.test(form))).toBe(true);
    expect(isLoggedForm('F3L')).toBe(true);
    expect(isLoggedForm('F13')).toBe(false);
    expect(isLoggedForm('F3')).toBe(true);
    expect(isLoggedForm('F3N')).toBe(true);
    expect(isLoggedForm('F3A')).toBe(true);
    expect(isLoggedForm('F3T')).toBe(true);
    expect(isLoggedForm('F3P')).toBe(false);
    expect(isLoggedForm('F3PS')).toBe(false);
  });

  it('an item whose file number is already logged keeps its first sighting', async () => {
    const { filings } = parseFilingsFeed(await feed());
    const first = mergeFilingsLog([], filings.slice(0, 1), '2026-11-30T21:00:00.000Z');
    const again = mergeFilingsLog(first.entries, filings, SEEN);
    expect(again.appended).toBe(
      filings.filter((filing) => isLoggedForm(filing.formType)).length - 1,
    );
    expect(again.entries.find((entry) => entry.fileNumber === 2_050_775)?.seenAt).toBe(
      '2026-11-30T21:00:00.000Z',
    );
    const thrice = mergeFilingsLog(again.entries, filings, '2026-12-05T12:00:00.000Z');
    expect(thrice.appended).toBe(0);
    expect(thrice.entries).toEqual(again.entries);
  });

  it('rss_gap is recorded when the feed oldest item is later than the previous read', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [RSS_ALL_URL]: { body: await feed(), contentType: 'application/rss+xml' },
    });
    const read = await readFilingsFeed(
      fixtureContext({ bucket, fetcher, now: new Date('2026-11-30T21:00:00.000Z') }),
    );
    expect(read.oldestPublishedAt).toBe('2026-11-22T05:16:49.000Z');
    expect(rssGapOf('2026-11-15T12:00:00.000Z', read.oldestPublishedAt)).toEqual({
      from: '2026-11-15T12:00:00.000Z',
      to: '2026-11-22T05:16:49.000Z',
    });
    expect(rssGapOf('2026-11-25T12:00:00.000Z', read.oldestPublishedAt)).toBeNull();
    expect(rssGapOf(null, read.oldestPublishedAt)).toBeNull();
  });

  it('no street-address pattern appears in any log entry', async () => {
    const { entries } = mergeFilingsLog([], parseFilingsFeed(await feed()).filings, SEEN);
    expect(streetAddressesIn(entries)).toEqual([]);
  });
});
