import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from './__fixtures__/zz-fake-fetcher.ts';
import {
  GA_CHARTER_ROUTES,
  fetchGaCharterFallback,
  gaCharterFallbackRoute,
} from './ga-charters.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's03');
const NOW = new Date('2026-12-24T10:00:00.000Z');

describe('ga-charters Augusta official PDF routes', () => {
  it('maps Columbus, Macon-Bibb, and Athens-Clarke Municode URLs to their exact Augusta DocumentCenter PDFs', () => {
    expect(GA_CHARTER_ROUTES).toHaveLength(3);
    expect(
      gaCharterFallbackRoute(
        'https://library.municode.com/ga/columbus/codes/code_of_ordinances?nodeId=PTICH',
      ),
    ).toMatchObject({
      jurisdiction: 'Columbus',
      pdfUrl: 'https://www.augustaga.gov/DocumentCenter/View/19614',
      printedOn: '2024-07-01',
    });
    expect(
      gaCharterFallbackRoute(
        'https://library.municode.com/ga/macon-bibb_county/codes/code_of_ordinances?nodeId=PTITHCH',
      ),
    ).toMatchObject({
      jurisdiction: 'Macon-Bibb County',
      pdfUrl: 'https://www.augustaga.gov/DocumentCenter/View/19613',
      printedOn: '2024-06-10',
    });
    expect(
      gaCharterFallbackRoute(
        'https://library.municode.com/ga/athens-clarke_county/codes/code_of_ordinances?nodeId=PTICH#sec-2-101',
      ),
    ).toMatchObject({
      jurisdiction: 'Athens-Clarke County',
      pdfUrl: 'https://www.augustaga.gov/DocumentCenter/View/19616',
      printedOn: '2023-12-21',
    });
    expect(
      gaCharterFallbackRoute(
        'https://library.municode.com/ga/atlanta/codes/code_of_ordinances?nodeId=PTICH',
      ),
    ).toBeNull();
  });

  it('fetches the Augusta PDF with the template PDF byte limit', async () => {
    const pdf = new Uint8Array(await readFile(join(FIXTURES, 'zz-statute-section.pdf')));
    const route = gaCharterFallbackRoute(
      'https://library.municode.com/ga/columbus/codes/code_of_ordinances?nodeId=PTICH',
    );
    expect(route).not.toBeNull();
    if (route === null) return;

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [route.pdfUrl]: { body: pdf, contentType: 'application/pdf' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const result = await fetchGaCharterFallback(ctx, route, 'GA', 50_000_000);
    expect(result.kind).toBe('ok');
    expect(fetcher.requests).toEqual([
      {
        url: 'https://www.augustaga.gov/DocumentCenter/View/19614',
        class: 'crawl',
        method: 'GET',
        maxBytes: 50_000_000,
        state: 'GA',
      },
    ]);
  });
});
