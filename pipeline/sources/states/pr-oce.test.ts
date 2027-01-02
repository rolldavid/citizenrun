import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../../money/build-testing.ts';
import {
  PR_OCE_SEARCH_URL,
  buildPrOceSearchBody,
  parsePrOcePublishedGifts,
  readPrOcePublishedGifts,
} from './pr-oce.ts';

describe('pr-oce', () => {
  it('builds a full pageSize=6000 body, deduplicates exact repeats, filters dates client-side, and strips donor PII', () => {
    expect(buildPrOceSearchBody()).toEqual({ page: 1, pageSize: 6000 });

    const payload = {
      data: [
        {
          CommitteeName: 'Amigos de Ana',
          Party: 'PNP',
          Amount: '$250.00',
          Date: '03/15/2026',
          DonorName: 'Juan Perez',
          City: 'San Juan',
        },
        // Exact repeat row -> must be deduplicated
        {
          CommitteeName: 'Amigos de Ana',
          Party: 'PNP',
          Amount: '$250.00',
          Date: '03/15/2026',
          DonorName: 'Juan Perez',
          City: 'San Juan',
        },
        {
          CommitteeName: 'Amigos de Ana',
          Party: 'PNP',
          Amount: 100.5,
          Date: '05/02/2026',
          DonorName: 'Maria Ortiz',
          City: 'Ponce',
        },
        // Outside client-side dateFrom filter
        {
          CommitteeName: 'Amigos de Ana',
          Party: 'PNP',
          Amount: 500,
          Date: '11/01/2024',
          DonorName: 'Luis Cruz',
          City: 'Bayamon',
        },
      ],
    };

    const result = parsePrOcePublishedGifts(payload, { dateFrom: '2026-01-01' });
    expect(result.rawRowCount).toBe(4);
    expect(result.duplicateRowsDropped).toBe(1);
    expect(result.filteredOutByDate).toBe(1);
    expect(result.committees).toEqual([
      {
        committeeName: 'Amigos de Ana',
        party: 'PNP',
        metricKind: 'published_gifts',
        publishedGiftCount: 2,
        publishedGiftTotalCents: 35050,
        earliestDate: '2026-03-15',
        latestDate: '2026-05-02',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('Juan Perez');
    expect(JSON.stringify(result)).not.toContain('San Juan');
  });

  it('streams PR OCE published gifts in memory, preserves published_gifts metricKind, and strips donor PII', async () => {
    const requests: FetchRequest[] = [];
    const payload = JSON.stringify({
      data: [
        {
          CommitteeName: 'Comite Ejemplo Norte',
          Party: 'PPD',
          Amount: '$150.00',
          Date: '04/10/2026',
          DonorName: 'Synthetic Donor One',
          City: 'Caguas',
        },
        {
          CommitteeName: 'Comite Ejemplo Norte',
          Party: 'PPD',
          Amount: '$150.00',
          Date: '04/10/2026',
          DonorName: 'Synthetic Donor One',
          City: 'Caguas',
        },
        {
          CommitteeName: 'Comite Ejemplo Norte',
          Party: 'PPD',
          Amount: 75,
          Date: '2026-06-01',
          DonorName: 'Synthetic Donor Two',
          City: 'Mayaguez',
        },
      ],
    });
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unexpected fetch')),
      download: () => Promise.reject(new Error('unexpected download')),
      async stream(req, consume) {
        requests.push(req);
        const bytes = Buffer.from(payload, 'utf8');
        const outcome = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.byteLength,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.byteLength,
          aborted: outcome === 'abort',
        };
      },
    };
    const ctx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'pr-oce-test' },
      now: new Date('2026-12-26T12:00:00Z'),
      bucket: createMemoryBucket(),
      fetcher,
      log: captureLogger().log,
    });

    const result = await readPrOcePublishedGifts(ctx, {
      dateFrom: '2025-01-01',
      dateTo: '2026-12-31',
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(PR_OCE_SEARCH_URL);
    expect(requests[0]?.method).toBe('POST');
    expect(JSON.parse(Buffer.from(requests[0]?.body ?? []).toString('utf8'))).toEqual({
      page: 1,
      pageSize: 6000,
    });
    expect(result).toEqual({
      committees: [
        {
          committeeName: 'Comite Ejemplo Norte',
          party: 'PPD',
          metricKind: 'published_gifts',
          publishedGiftCount: 2,
          publishedGiftTotalCents: 22_500,
          earliestDate: '2026-04-10',
          latestDate: '2026-06-01',
        },
      ],
      rawRowCount: 3,
      duplicateRowsDropped: 1,
      filteredOutByDate: 0,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('Synthetic Donor One');
    expect(serialized).not.toContain('Synthetic Donor Two');
    expect(serialized).not.toContain('Caguas');
    expect(serialized).not.toContain('Mayaguez');
  });
});
