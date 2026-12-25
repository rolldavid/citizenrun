import { describe, expect, it } from 'vitest';
import { buildPrOceSearchBody, parsePrOcePublishedGifts } from './pr-oce.ts';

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
});
