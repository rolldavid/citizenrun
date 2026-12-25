import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  GA_ETHICS_LOCAL_FILINGS,
  GA_PEACHFILE_LOCAL_GRID_URL,
  GA_PEACHFILE_PORTAL_URL,
  buildGaLocalFilingsPayload,
  parseGaLocalFilingsCsv,
  readGaEthicsLocalFilings,
  resolveGaLocalFilingOffice,
} from './ga-ethics-local-filings.ts';

function streamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  response: { readonly body: string } | 'challenge',
): Fetcher & { readonly streamRequests: FetchRequest[] } {
  const base = fakeFetcher(bucket, {});
  const streamRequests: FetchRequest[] = [];
  return {
    ...base,
    streamRequests,
    async stream(req, consumer) {
      streamRequests.push(req);
      if (response === 'challenge') return { kind: 'challenge', status: 403 };
      const bytes = new TextEncoder().encode(response.body);
      const result = await consumer(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/csv',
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
        aborted: result === 'abort',
      };
    },
  };
}

const SAMPLE_GA_CSV = [
  'Filer Name,Document Name,Document Type Code,Local Filing Office,Office,Date Received,Home Address,Email',
  'LaRhonda Patrick,Personal Financial Disclosure Statement,PFDS,City of Warner Robbins Clerk,Mayor,04/12/2026,123 Main St,mayor@example.org',
  'Keith Lauritsen,Personal Financial Disclosure Statement,PFDS,City of Warner Robbins Clerk,City Council,03/15/2026,456 Oak St,council@example.org',
  'Keith Lauritsen,Personal Financial Disclosure Statement (Amended),PFDS,City of Warner Robbins Clerk,City Council,05/20/2026,456 Oak St,council@example.org',
  'Candidate Challenger,Declaration of Intent,DOI,City of Warner Robbins Clerk,City Council,02/01/2026,789 Pine St,challenger@example.org',
  'Candidate Challenger,Personal Financial Disclosure Statement,PFDS,City of Warner Robbins Clerk,City Council,03/10/2026,789 Pine St,challenger@example.org',
  'Misty Pirkle,Personal Financial Disclosure Statement,PFDS,City of Camilia City Clerk,City Council,04/05/2026,10 Elm St,misty@example.org',
  'Donald Durrence,Personal Financial Disclosure Statement,PFDS,Tattnall County - Glennville City,City Council,06/01/2026,20 Maple St,don@example.org',
  'Sarah School,Personal Financial Disclosure Statement,PFDS,City of Decatur Board of Education,School Board,04/18/2026,30 Cedar St,sarah@example.org',
  'Old Filer,Personal Financial Disclosure Statement,PFDS,City of Decatur Clerk,City Council,04/10/2025,40 Birch St,old@example.org',
  'County Sheriff,Personal Financial Disclosure Statement,PFDS,Bibb County Elections,Sheriff,04/10/2026,50 Ash St,sheriff@example.org',
  'Appointed Manager,Personal Financial Disclosure Statement,PFDS,City of Decatur Clerk,City Manager,04/10/2026,60 Walnut St,mgr@example.org',
].join('\n');

describe('Georgia Ethics Commission PeachFile local filings reader', () => {
  it('builds the exact LocalFilingsPublicGrid POST payload required by PeachFile', () => {
    const payload = buildGaLocalFilingsPayload();
    expect(payload['publicGridName']).toBe('LocalFilingsPublicGrid');
    expect(payload['type']).toBe('CSV');
    expect((payload['localFilingDetailsSearch'] as Record<string, unknown>)['sortBy']).toBe(
      'Date Received',
    );
  });

  it('normalizes known clerk spelling aliases and county-filed cities', () => {
    expect(resolveGaLocalFilingOffice('City of Warner Robbins Clerk', 'Mayor')?.unitName).toBe(
      'Warner Robins',
    );
    expect(resolveGaLocalFilingOffice('City of Camilia', 'Council')?.unitName).toBe('Camilla');
    expect(resolveGaLocalFilingOffice('City of East Elijay Clerk', 'Council')?.unitName).toBe(
      'East Ellijay',
    );
    expect(resolveGaLocalFilingOffice('Tattnall County - Glennville', 'Council')?.unitName).toBe(
      'Glennville',
    );
  });

  it('keeps 2026 PFDS filers, deduplicates amended filings, holds Declaration of Intent candidates, and strips all PII', () => {
    const parsed = parseGaLocalFilingsCsv(SAMPLE_GA_CSV, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: '2026-12-24',
      filingYear: 2026,
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full, r.asOf]),
    ).toEqual([
      ['city', 'Camilla', 'City Council Member', 'Misty Pirkle', '2026-04-05'],
      ['city', 'Glennville', 'City Council Member', 'Donald Durrence', '2026-06-01'],
      ['city', 'Warner Robins', 'City Council Member', 'Keith Lauritsen', '2026-05-20'],
      ['city', 'Warner Robins', 'Mayor', 'LaRhonda Patrick', '2026-04-12'],
      [
        'school_district',
        'Decatur City Schools',
        'School Board Member',
        'Sarah School',
        '2026-04-18',
      ],
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Candidate Challenger');
    expect(serialized).not.toContain('Old Filer');
    expect(serialized).not.toContain('County Sheriff');
    expect(serialized).not.toContain('Appointed Manager');
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('mayor@example.org');
    expect(parsed.unread.some((line) => line.includes('Declaration of Intent'))).toBe(true);
  });

  it('POSTs the CSV export strictly in memory with zero bucket writes', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, { body: SAMPLE_GA_CSV });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });

    const result = await readGaEthicsLocalFilings(ctx, { filingYear: 2026 });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(GA_ETHICS_LOCAL_FILINGS.key);
    expect(result.rows).toHaveLength(5);
    expect(result.counts.documents).toBe(1);
    expect(fetcher.streamRequests).toHaveLength(1);
    expect(fetcher.streamRequests[0]?.url).toBe(GA_PEACHFILE_LOCAL_GRID_URL);
    expect(fetcher.streamRequests[0]?.method).toBe('POST');
    expect(fetcher.streamRequests[0]?.transientStream).toBe(true);
    const keys: string[] = [];
    for await (const entry of bucket.list('')) keys.push(entry.key);
    expect(keys).toEqual([]);
  });

  it('returns refused on challenge response', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, 'challenge');
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });
    const result = await readGaEthicsLocalFilings(ctx, { filingYear: 2026 });
    expect(result.kind).toBe('refused');
  });
});
