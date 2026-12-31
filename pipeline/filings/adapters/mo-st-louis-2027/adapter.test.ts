import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import {
  MO_STL_FILING_CLOSE_DATE,
  MO_STL_INDEX_URL,
  MO_STL_PRIMARY_PDF_URL,
  MO_STL_SCHOOL_PDF_URL,
  checkStLouisFilingUrlStaleness,
  discoverStLouisFilingPdfUrls,
  parseStLouisRevisionDateFromUrl,
} from './parse.ts';
import {
  MO_ST_LOUIS_2027_SOURCE_ID,
  extractStLouisPdfEntries,
  fetchMoStLouis2027,
  moStLouis2027,
  parseMoStLouis2027,
  resolveStLouisFilingUrls,
} from './adapter.ts';

describe('mo-st-louis-2027 adapter', () => {
  it('registers metadata, extracts PDF lines, and parses primary, school, and combined envelopes', () => {
    expect(moStLouis2027.id).toBe(MO_ST_LOUIS_2027_SOURCE_ID);
    expect(moStLouis2027.state).toBe('MO');
    expect(moStLouis2027.coversLocalOffices).toBe(true);

    const primaryEntries = extractStLouisPdfEntries([
      'ALDERPERSON, WARD 3 (TO FILL UNEXPIRED TERM)',
      '* Avery Example 12/15/2026',
    ]);
    const schoolEntries = extractStLouisPdfEntries([
      'ST. LOUIS PUBLIC SCHOOLS BOARD OF EDUCATION',
      '* Jordan School 12/16/2026',
    ]);
    expect(primaryEntries).toHaveLength(1);
    expect(schoolEntries).toHaveLength(1);

    const parsed = parseMoStLouis2027(
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'combined',
          primary: { headerDate: '2026-12-28', entries: primaryEntries },
          school: { headerDate: '2026-12-28', entries: schoolEntries },
        }),
      ),
    );
    expect(parsed.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);
    expect(parsed.rows[0]?.officeHint).toBe('mo-st-louis-city-st-louis-alderperson-ward-3');
    expect(parsed.rows[0]?.electionKind).toBe('primary');
    expect(parsed.rows[1]?.electionKind).toBe('general');
    expect(parsed.rows[1]?.row.name).toBe('Jordan School');

    expect(() => parseMoStLouis2027(new TextEncoder().encode('%PDF-1.7 raw bytes'))).toThrow(
      FilingFormatError,
    );
  });

  it('streams both PDFs in memory and leaves zero raw PDFs in bucket when fetches fail', async () => {
    const bucket = createMemoryBucket();
    const seenUrls: string[] = [];
    const failingFetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      download: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      stream: (req) => {
        seenUrls.push(req.url);
        return Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' });
      },
    };
    const ctx = {
      run: {
        bucket,
        now: new Date('2026-12-30T12:00:00.000Z'),
        today: '2026-12-30',
        fetcher: failingFetcher,
        log: { info: () => {}, warn: () => {}, error: () => {} },
      },
      parse: {
        state: 'MO',
        today: '2026-12-30',
        checkedAt: '2026-12-30T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      },
      previous: null,
    } as unknown as AdapterContext;

    await expect(fetchMoStLouis2027(ctx, failingFetcher)).rejects.toThrow(FilingFetchError);
    expect(seenUrls).toHaveLength(2);
    const stored: string[] = [];
    for await (const obj of bucket.list('')) stored.push(obj.key);
    expect(stored).toEqual([]);
  });

  it('discovers newer St. Louis Rev-27-01-04 primary and school PDF links over older pinned filenames and emits stale-date warnings', async () => {
    const indexHtml = `
      <html><body>
        <ul>
          <li><a href="/government/departments/board-election-commissioners/documents/upload/List-of-Candidates-General-2027-Rev-26-12-28.pdf">March 2, 2027 Primary Candidate List (Dec 28)</a></li>
          <li><a href="/government/departments/board-election-commissioners/documents/upload/List-of-Candidates-General-2027-Rev-27-01-04.pdf">March 2, 2027 Primary Candidate List (Jan 4)</a></li>
          <li><a href="/government/departments/board-election-commissioners/documents/upload/List-of-Candidates-General-Rev-26-12-28.pdf">April 6, 2027 School Board Candidate List (Dec 28)</a></li>
          <li><a href="/government/departments/board-election-commissioners/documents/upload/List-of-Candidates-General-Rev-27-01-04.pdf">April 6, 2027 School Board Candidate List (Jan 4)</a></li>
        </ul>
      </body></html>
    `;
    const discovered = discoverStLouisFilingPdfUrls(indexHtml, MO_STL_INDEX_URL);
    expect(discovered.primary).toEqual({
      url: 'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/documents/upload/List-of-Candidates-General-2027-Rev-27-01-04.pdf',
      versionDate: '2027-01-04',
      linkText: 'March 2, 2027 Primary Candidate List (Jan 4)',
    });
    expect(discovered.school).toEqual({
      url: 'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/documents/upload/List-of-Candidates-General-Rev-27-01-04.pdf',
      versionDate: '2027-01-04',
      linkText: 'April 6, 2027 School Board Candidate List (Jan 4)',
    });
    expect(parseStLouisRevisionDateFromUrl(MO_STL_PRIMARY_PDF_URL)).toBe('2026-12-28');
    expect(checkStLouisFilingUrlStaleness(discovered.primary?.url ?? '', 'primary')).toMatchObject({
      stale: true,
      versionDate: '2027-01-04',
      filingCloseDate: MO_STL_FILING_CLOSE_DATE,
    });
    expect(
      checkStLouisFilingUrlStaleness(
        'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/documents/upload/List-of-Candidates-General-2027-Rev-27-01-05.pdf',
        'primary',
      ),
    ).toMatchObject({
      stale: false,
      versionDate: '2027-01-05',
      warning: null,
    });

    const bucket = createMemoryBucket();
    const cacheKey = 'cache/raw/stl-index.html';
    await bucket.putBytes(cacheKey, new TextEncoder().encode(indexHtml), 'text/html');
    const warnings: { readonly event: string; readonly fields: Record<string, unknown> }[] = [];
    const seenStreamUrls: string[] = [];
    const fetcher: Fetcher = {
      fetch: (req) => {
        if (req.url === MO_STL_INDEX_URL) {
          return Promise.resolve({
            kind: 'ok',
            finalUrl: MO_STL_INDEX_URL,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: 'def',
            bytes: indexHtml.length,
            cacheKey,
          });
        }
        return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
      },
      download: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      stream: (req) => {
        seenStreamUrls.push(req.url);
        return Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' });
      },
    };
    const ctx = {
      run: {
        bucket,
        now: new Date('2027-01-06T12:00:00.000Z'),
        today: '2027-01-06',
        fetcher,
        log: {
          info: () => {},
          warn: (event: string, fields: Record<string, unknown>) => {
            warnings.push({ event, fields });
          },
          error: () => {},
        },
      },
      parse: {
        state: 'MO',
        today: '2027-01-06',
        checkedAt: '2027-01-06T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      },
      previous: null,
    } as unknown as AdapterContext;

    const resolved = await resolveStLouisFilingUrls(ctx, fetcher);
    expect(resolved.primary.discoveredFromIndex).toBe(true);
    expect(resolved.school.discoveredFromIndex).toBe(true);
    expect(resolved.primary.url).toContain('Rev-27-01-04.pdf');
    expect(resolved.school.url).toContain('Rev-27-01-04.pdf');
    expect(resolved.primary.staleWarning).toContain('2027-01-04');
    expect(resolved.school.staleWarning).toContain('2027-01-04');
    expect(warnings).toHaveLength(2);
    expect(warnings.map((w) => [w.event, w.fields['kind'], w.fields['versionDate']])).toEqual([
      ['mo_st_louis_2027.stale_candidate_list', 'primary', '2027-01-04'],
      ['mo_st_louis_2027.stale_candidate_list', 'school', '2027-01-04'],
    ]);

    await expect(fetchMoStLouis2027(ctx, fetcher)).rejects.toThrow(FilingFetchError);
    expect(seenStreamUrls).toContain(resolved.primary.url);
    expect(seenStreamUrls).toContain(resolved.school.url);
    expect(seenStreamUrls).toContain(MO_STL_PRIMARY_PDF_URL);
    expect(seenStreamUrls).toContain(MO_STL_SCHOOL_PDF_URL);
  });
});
