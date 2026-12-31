import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { captureLogger } from '../../testing/capture-log.ts';
import { filingsRunContext } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  COLORADO_SPRINGS_INDEX_URL,
  COLORADO_SPRINGS_KNOWN_DATES,
  SOURCE_IDS,
  coColoradoSpringsResults,
  firstTuesdayOfApril,
  parseColoradoSpringsIndexLinks,
  parseColoradoSpringsLines,
  parseColoradoSpringsPdf,
  resolveColoradoSpringsPdfUrl,
} from './co-colorado-springs.ts';
import { ResultsFormatError } from './types.ts';

async function buildMultiPagePdf(pages: readonly (readonly string[])[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    let y = 750;
    for (const line of lines) {
      page.drawText(line, { x: 40, y, size: 10, font });
      y -= 14;
    }
  }
  return new Uint8Array(await doc.save());
}

describe('co-colorado-springs', () => {
  it('registers expected source metadata and odd-year April general dates', () => {
    expect(SOURCE_IDS).toEqual(['co-colorado-springs']);
    expect(coColoradoSpringsResults).toMatchObject({
      id: 'co-colorado-springs',
      state: 'CO',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: 'Official',
      countyScoped: true,
      backfillListedDates: true,
    });
    expect(COLORADO_SPRINGS_KNOWN_DATES).toEqual(['2023-04-04', '2023-05-16', '2025-04-01']);
    expect(firstTuesdayOfApril(2023)).toBe('2023-04-04');
    expect(firstTuesdayOfApril(2025)).toBe('2025-04-01');
    expect(firstTuesdayOfApril(2027)).toBe('2027-04-06');
  });

  it('discovers 2023 general, 2023 runoff, 2025 district, and future 2027 municipal links while resolving Drupal HTML .pdf wrappers to /system/files/', () => {
    const indexHtml = `<html><body>
      <h2>Past Election Results</h2>
      <ul>
        <li><a href="/document/april-4-2023-general-municipal-election-official-results.pdf">April 4, 2023 General Municipal Election Official Results</a></li>
        <li><a href="/document/may-16-2023-runoff-election-official-results.pdf">May 16, 2023 Mayor Runoff Official Results</a></li>
        <li><a href="/document/april-1-2025-municipal-election-unofficial.pdf">April 1, 2025 Unofficial Results</a></li>
        <li><a href="/document/april-1-2025-general-municipal-election-official-results.pdf">April 1, 2025 General Municipal Election Official Results</a></li>
        <li><a href="/document/april-6-2027-general-municipal-election-official-results.pdf">April 6, 2027 General Municipal Election Official Results</a></li>
      </ul>
    </body></html>`;

    const links = parseColoradoSpringsIndexLinks(indexHtml, COLORADO_SPRINGS_INDEX_URL);
    expect([...links.entries()].sort()).toEqual([
      [
        '2023-04-04',
        'https://coloradosprings.gov/document/april-4-2023-general-municipal-election-official-results.pdf',
      ],
      [
        '2023-05-16',
        'https://coloradosprings.gov/document/may-16-2023-runoff-election-official-results.pdf',
      ],
      [
        '2025-04-01',
        'https://coloradosprings.gov/document/april-1-2025-general-municipal-election-official-results.pdf',
      ],
      [
        '2027-04-06',
        'https://coloradosprings.gov/document/april-6-2027-general-municipal-election-official-results.pdf',
      ],
    ]);

    // Simulate Drupal HTML wrapper served at a URL ending in `.pdf`.
    const wrapperHtml = `<!doctype html><html><body>
      <h1>April 1, 2025 Official Election Results</h1>
      <div class="file-download">
        <a href="/system/files/2025-04/2025_general_municipal_official_results.pdf">Download Official Results PDF</a>
      </div>
    </body></html>`;
    expect(
      resolveColoradoSpringsPdfUrl(
        wrapperHtml,
        'https://coloradosprings.gov/document/april-1-2025-general-municipal-election-official-results.pdf',
      ),
    ).toBe(
      'https://coloradosprings.gov/system/files/2025-04/2025_general_municipal_official_results.pdf',
    );

    // Rejects off-host or non-/system/files/ links.
    expect(
      resolveColoradoSpringsPdfUrl(
        '<html><body><a href="https://evil.example.org/system/files/fake.pdf">Download</a></body></html>',
        COLORADO_SPRINGS_INDEX_URL,
      ),
    ).toBeNull();
  });

  it('parses 2023-04-04 (3 at-large council seats) and 2023-05-16 (mayor runoff) official PDFs', async () => {
    const april2023Pdf = await buildMultiPagePdf([
      [
        'CITY OF COLORADO SPRINGS',
        'OFFICIAL ABSTRACT OF VOTES - GENERAL MUNICIPAL ELECTION APRIL 4, 2023',
        '',
        'City Council At-Large (Vote for 3)',
        'Avery Hollow 41,200 22.1%',
        'Jordan Brook 38,900 20.9%',
        'Casey Vale 36,450 19.6%',
        'Morgan Pine 29,100 15.6%',
        'Taylor Reed 24,800 13.3%',
        'Write-In 410',
        'Total Votes Cast 170,860',
        '',
        'Ballot Issue 2A',
        'Yes 55,000',
        'No 45,000',
      ],
    ]);

    const parsed2023 = await parseColoradoSpringsPdf(april2023Pdf, { electionDate: '2023-04-04' });
    expect(parsed2023.official).toBe(true);
    expect(parsed2023.tallies).toHaveLength(1);
    expect(parsed2023.tallies[0]).toMatchObject({
      contestName: 'City Council At-Large',
      jurisdictionText: 'Colorado Springs',
      districtText: 'At-Large',
      magnitude: 3,
      writeInTotal: 410,
      candidates: [
        { name: 'Avery Hollow', partyText: 'NP', votes: 41200, writeIn: false },
        { name: 'Casey Vale', partyText: 'NP', votes: 36450, writeIn: false },
        { name: 'Jordan Brook', partyText: 'NP', votes: 38900, writeIn: false },
        { name: 'Morgan Pine', partyText: 'NP', votes: 29100, writeIn: false },
        { name: 'Taylor Reed', partyText: 'NP', votes: 24800, writeIn: false },
      ],
    });

    const runoffPdf = await buildMultiPagePdf([
      [
        'CITY OF COLORADO SPRINGS',
        'OFFICIAL RESULTS - MUNICIPAL RUNOFF ELECTION MAY 16, 2023',
        '',
        'Mayor',
        'Vote for 1',
        'Avery Hollow 58,412 56.1%',
        'Jordan Brook 45,710 43.9%',
      ],
    ]);

    const parsedRunoff = await parseColoradoSpringsPdf(runoffPdf, { electionDate: '2023-05-16' });
    expect(parsedRunoff.official).toBe(true);
    expect(parsedRunoff.tallies).toHaveLength(1);
    expect(parsedRunoff.tallies[0]).toMatchObject({
      contestName: 'Mayor Runoff',
      jurisdictionText: 'Colorado Springs',
      magnitude: 1,
      candidates: [
        { name: 'Avery Hollow', partyText: 'NP', votes: 58412, writeIn: false },
        { name: 'Jordan Brook', partyText: 'NP', votes: 45710, writeIn: false },
      ],
    });
  });

  it('detects missing embedded text on page 2 of 2025-04-01 (Districts 5 & 6) and parses all 6 districts via OCR fallback hook', async () => {
    // Page 1 has Districts 1-4 embedded text; Page 2 is an empty/scanned page with no embedded text.
    const pdf2025 = await buildMultiPagePdf([
      [
        'CITY OF COLORADO SPRINGS',
        'OFFICIAL RESULTS - GENERAL MUNICIPAL ELECTION APRIL 1, 2025',
        '',
        'City Council District 1',
        'Avery Hollow 9,120',
        'Jordan Brook 7,410',
        '',
        'City Council District 2',
        'Casey Vale 8,550',
        'Morgan Pine 6,210',
        '',
        'City Council District 3',
        'Taylor Reed 7,900',
        'Robin Lane 5,320',
        '',
        'City Council District 4',
        'Quinn Brooks 6,410',
        'Devon Crest 4,820',
      ],
      [],
    ]);

    // Without OCR fallback: reports missingTextPages = [2] and missingDistricts = ['District 5', 'District 6'].
    const withoutOcr = await parseColoradoSpringsPdf(pdf2025, { electionDate: '2025-04-01' });
    expect(withoutOcr.missingTextPages).toEqual([2]);
    expect(withoutOcr.missingDistricts).toEqual(['District 5', 'District 6']);
    expect(withoutOcr.usedFallback).toBe(false);
    expect(withoutOcr.tallies).toHaveLength(4);

    // With OCR fallback hook: fills page 2 Districts 5 & 6 cleanly.
    const seenMissingPages: number[] = [];
    const withOcr = await parseColoradoSpringsPdf(pdf2025, {
      electionDate: '2025-04-01',
      ocrFallback: (_raw, missingPages) => {
        seenMissingPages.push(...missingPages);
        return [
          'City Council District 5',
          'Riley Stone 8,240',
          'Parker Glen 6,190',
          'City Council District 6',
          'Sage Mercer 9,010',
          'Jamie Field 7,305',
        ];
      },
    });
    expect(seenMissingPages).toEqual([2]);
    expect(withOcr.usedFallback).toBe(true);
    expect(withOcr.missingDistricts).toEqual([]);
    expect(withOcr.tallies).toHaveLength(6);
    expect(withOcr.tallies.find((t) => t.districtText === 'District 5')).toMatchObject({
      contestName: 'City Council District 5',
      magnitude: 1,
      candidates: [
        { name: 'Parker Glen', votes: 6190 },
        { name: 'Riley Stone', votes: 8240 },
      ],
    });
    expect(withOcr.tallies.find((t) => t.districtText === 'District 6')).toMatchObject({
      contestName: 'City Council District 6',
      magnitude: 1,
      candidates: [
        { name: 'Jamie Field', votes: 7305 },
        { name: 'Sage Mercer', votes: 9010 },
      ],
    });
  });

  it('rejects HTML wrapper bytes passed directly to parse and rejects unofficial results', async () => {
    const htmlBytes = new TextEncoder().encode('<html><body>Wrapper page</body></html>');
    await expect(parseColoradoSpringsPdf(htmlBytes)).rejects.toThrow(ResultsFormatError);

    expect(() =>
      parseColoradoSpringsLines([
        'CITY OF COLORADO SPRINGS',
        'UNOFFICIAL ELECTION NIGHT RESULTS',
        'Mayor',
        'Avery Hollow 10,000',
      ]),
    ).toThrow(ResultsFormatError);
  });

  it('returns known dates from listDates without throwing when the fetcher is unavailable offline', async () => {
    const bucket = createMemoryBucket();
    const captured = captureLogger();
    const noFetchCtx = filingsRunContext({
      bucket,
      now: new Date('2026-12-30T12:00:00.000Z'),
      log: captured.log,
    });
    await expect(coColoradoSpringsResults.listDates(noFetchCtx)).resolves.toEqual([
      '2023-04-04',
      '2023-05-16',
      '2025-04-01',
    ]);
  });
});
