import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NJ_SALEM_DEMOCRATIC_COMMITTEE,
  NJ_SALEM_REPUBLICAN_COMMITTEE,
  SALEM_ELECTION_SERVICES_URL,
  discoverSalemCommitteeLinks,
  parseSalemCommitteeLines,
  readNjSalemDemocraticCommittee,
  readNjSalemRepublicanCommittee,
  salemDateFromUrl,
} from './nj-salem-party.ts';

const LISTING_HTML = `
<html><body>
  <a href="https://salemcountyclerk.org/wp-content/uploads/2026/03/Democratic-County-Committee-List-03102026-1.pdf">Democratic County Committee Members</a>
  <a href="https://salemcountyclerk.org/wp-content/uploads/2024/03/Current-SCDC-Bylaws-as-of-March-23rd-2024-.pdf">Download Democratic By-Laws</a>
  <a href="https://salemcountyclerk.org/wp-content/uploads/2026/09/Republican-County-Committee-Members-Sept2026-v2_Optimized.pdf">Republican County Committee Members</a>
  <a href="https://evil.example.invalid/Republican-County-Committee.pdf">Republican County Committee Members</a>
</body></html>
`;

const DEM_PDF_URL =
  'https://salemcountyclerk.org/wp-content/uploads/2026/03/Democratic-County-Committee-List-03102026-1.pdf';
const REP_PDF_URL =
  'https://salemcountyclerk.org/wp-content/uploads/2026/09/Republican-County-Committee-Members-Sept2026-v2_Optimized.pdf';

describe('Salem County NJ party committee reader', () => {
  it('discovers both same-host committee PDF links and ignores bylaws and external hosts', () => {
    const links = discoverSalemCommitteeLinks(LISTING_HTML);
    expect(links).toEqual([
      {
        party: 'democratic',
        url: DEM_PDF_URL,
        label: 'Democratic County Committee Members',
        asOf: '2026-03-10',
      },
      {
        party: 'republican',
        url: REP_PDF_URL,
        label: 'Republican County Committee Members',
        asOf: '2026-09-01',
      },
    ]);
    expect(salemDateFromUrl(DEM_PDF_URL)).toBe('2026-03-10');
    expect(salemDateFromUrl(REP_PDF_URL)).toBe('2026-09-01');
  });

  it('parses district headings and strips street addresses, voter IDs, and vacant lines', () => {
    const lines = [
      'SALEM COUNTY DEMOCRATIC COUNTY COMMITTEE',
      'Alloway Township - District 1',
      'A12345678 Avery Meadow 123 Main St Alloway NJ 08001 DEM E',
      'Jordan Brook 123 Main Rd Alloway NJ 08001 DEM A',
      'VACANT',
      'Carneys Point Township - District 2',
      'Casey Quill 555-0142 casey@example.invalid',
      'Robin Sample REP E',
      'Pennsville Township - District 3',
      'Morgan Cedar E',
      'Report Totals: 4',
    ];
    const parsed = parseSalemCommitteeLines({
      lines,
      party: 'democratic',
      sourceUrl: SALEM_ELECTION_SERVICES_URL,
      bodyPage: DEM_PDF_URL,
      readOn: '2026-12-29',
      asOf: '2026-03-10',
    });
    expect(parsed.reportedTotal).toBe(4);
    expect(parsed.rows.map((r) => [r.seat, r.holder?.full, r.selection, r.party])).toEqual([
      ['Alloway District 1', 'Avery Meadow', 'elected', 'democratic'],
      ['Alloway District 1', 'Jordan Brook', 'appointed', 'democratic'],
      ['Carneys Point District 2', 'Robin Sample', 'elected', 'democratic'],
      ['Pennsville District 3', 'Morgan Cedar', 'elected', 'democratic'],
    ]);
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('555-0142');
    expect(serialized).not.toContain('example.invalid');
    expect(serialized).not.toContain('A12345678');
  });

  it('streams both HTML and PDFs in memory and falls back to OCR when a PDF has no text layer', async () => {
    const streamedUrls: string[] = [];
    const transientFlags: boolean[] = [];
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        streamedUrls.push(req.url);
        transientFlags.push(req.transientStream === true);
        const payload =
          req.url === SALEM_ELECTION_SERVICES_URL
            ? Buffer.from(LISTING_HTML)
            : Buffer.from('%PDF-scanned');
        await consume(Readable.from([payload]), {
          status: 200,
          contentType: req.url === SALEM_ELECTION_SERVICES_URL ? 'text/html' : 'application/pdf',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: payload.length,
        });
        return {
          kind: 'streamed',
          bytes: payload.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-29T02:00:00Z') });

    const dem = await readNjSalemDemocraticCommittee(ctx, {
      extractText: () => Promise.resolve([]),
      ocrPdf: () =>
        Promise.resolve([
          'Woodstown Borough - District 1',
          'Avery Meadow E',
          'Jordan Brook A',
          'Report Totals: 2',
        ]),
    });
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') throw Error('expected ok');
    expect(dem.directory).toBe(NJ_SALEM_DEMOCRATIC_COMMITTEE.key);
    expect(dem.rows).toHaveLength(2);
    expect(dem.rows[0]?.bodyPage).toBe(DEM_PDF_URL);

    const rep = await readNjSalemRepublicanCommittee(ctx, {
      extractText: () => Promise.resolve([]),
      ocrPdf: () =>
        Promise.resolve(['Salem City - Ward 1 District 1', 'Taylor Pine E', 'Report Totals: 1']),
    });
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') throw Error('expected ok');
    expect(rep.directory).toBe(NJ_SALEM_REPUBLICAN_COMMITTEE.key);
    expect(rep.rows).toHaveLength(1);
    expect(rep.rows[0]?.seat).toBe('Salem Ward 1 District 1');
    expect(rep.rows[0]?.bodyPage).toBe(REP_PDF_URL);

    // Every request used transientStream: true so raw PDFs are never stored in the bucket.
    expect(streamedUrls).toEqual([
      SALEM_ELECTION_SERVICES_URL,
      DEM_PDF_URL,
      SALEM_ELECTION_SERVICES_URL,
      REP_PDF_URL,
    ]);
    expect(transientFlags.every(Boolean)).toBe(true);

    // Fails cleanly with format when OCR returns null (e.g. binaries unavailable).
    const noOcr = await readNjSalemRepublicanCommittee(ctx, {
      extractText: () => Promise.resolve([]),
      ocrPdf: () => Promise.resolve(null),
    });
    expect(noOcr.kind).toBe('format');
  });
});
