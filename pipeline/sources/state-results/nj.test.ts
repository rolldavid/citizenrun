import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import {
  SOURCE,
  SOURCE_IDS,
  njPrimaryDay,
  njYearPageUrl,
  parseNjPdf,
  parseNjYearPageLinks,
} from './nj.ts';
import { ResultsFormatError } from './types.ts';

type DrawLine = readonly { readonly x: number; readonly text: string }[];

async function syntheticNjPdf(lines: readonly DrawLine[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 760;
  for (const row of lines) {
    for (const cell of row) {
      page.drawText(cell.text, { x: cell.x, y, size: 7, font });
    }
    y -= 18;
  }
  return new Uint8Array(await doc.save());
}

const SYNTHETIC_2024_HTML = `<!doctype html>
<html><body>
  <a href="assets/pdf/election-results/2024/2024-official-general-results-us-senate.pdf">Official General Election Results: U.S. Senate</a>
  <a href="assets/pdf/election-results/2024/2024-official-general-results-us-house.pdf">Official General Election Results: U.S. House</a>
  <a href="assets/pdf/election-results/2024/2024-official-general-results-us-senate-atlantic.pdf">Atlantic County Results</a>
  <a href="assets/pdf/election-results/2024/2024-official-general-results-us-house-district1.pdf">District 1 Results</a>
  <a href="assets/pdf/election-results/2024/2024-unofficial-general-results-state-senate.pdf">Unofficial Results</a>
  <a href="assets/pdf/election-results/2024/2024-official-primary-results-us-senate.pdf">Official Primary Election Results: U.S. Senate</a>
  <a href="assets/pdf/election-results/2024/2024-official-primary-results-republican-at-large-delegates.pdf">Delegates</a>
</body></html>`;

describe('nj-dos-results', () => {
  it('registers as an active multi-export source backed by data/sources.yaml', async () => {
    expect(SOURCE_IDS).toEqual(['nj-dos-results']);
    expect(SOURCE).toMatchObject({
      id: 'nj-dos-results',
      state: 'NJ',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: 'Official List',
      severalPerDate: true,
    });
    const entry = (await loadSources()).find((s) => s.id === 'nj-dos-results');
    expect(entry).toMatchObject({ state: 'NJ', results_host: true });
    expect(entry?.hosts).toContain('www.nj.gov');
  });

  it('computes statutory NJ primary dates and extracts only statewide official PDF links', () => {
    expect(njPrimaryDay(2024)).toBe('2024-06-04');
    expect(njPrimaryDay(2025)).toBe('2025-06-10');
    expect(njPrimaryDay(2026)).toBe('2026-06-02');

    const links = parseNjYearPageLinks(SYNTHETIC_2024_HTML, njYearPageUrl(2024));
    expect(links.map((l) => [l.date, l.kind, l.officeSlug])).toEqual([
      ['2024-06-04', 'primary', 'us-senate'],
      ['2024-11-05', 'general', 'us-house'],
      ['2024-11-05', 'general', 'us-senate'],
    ]);
  });

  it('parses general election districted PDF tables, sums counties, and ignores addresses and Total rows', async () => {
    const pdf = await syntheticNjPdf([
      [
        { x: 16, text: '12/05/2024' },
        { x: 246, text: 'Official List' },
        { x: 518, text: 'Page 1 of 1' },
      ],
      [{ x: 169, text: 'Candidates for House of Representatives' }],
      [{ x: 102, text: 'For GENERAL ELECTION 11/05/2024 Election, * denotes incumbent' }],
      [
        { x: 14, text: 'Name' },
        { x: 134, text: 'Address' },
        { x: 265, text: 'Party' },
        { x: 320, text: 'County' },
        { x: 383, text: 'Slogan' },
        { x: 572, text: 'Tally' },
      ],
      [{ x: 14, text: 'First Congressional District: COUNTY ALPHA - COUNTY BETA Counties' }],
      [
        { x: 14, text: 'FIXTURE CANDIDATE A (w) *' },
        { x: 134, text: 'P.O. BOX 999' },
        { x: 265, text: 'Democratic' },
      ],
      [
        { x: 320, text: 'COUNTY ALPHA' },
        { x: 383, text: 'DEMOCRATIC' },
        { x: 568, text: '10,500' },
      ],
      [
        { x: 320, text: 'COUNTY BETA' },
        { x: 383, text: 'DEMOCRATIC' },
        { x: 568, text: '15,250' },
      ],
      [
        { x: 445, text: 'Total' },
        { x: 557, text: '25,750' },
      ],
      [
        { x: 14, text: 'FIXTURE CANDIDATE B' },
        { x: 134, text: '100 FIXTURE ST' },
        { x: 265, text: 'Republican' },
      ],
      [
        { x: 320, text: 'COUNTY ALPHA' },
        { x: 383, text: 'REPUBLICAN' },
        { x: 568, text: '8,100' },
      ],
      [
        { x: 320, text: 'COUNTY BETA' },
        { x: 383, text: 'REPUBLICAN' },
        { x: 568, text: '11,900' },
      ],
      [
        { x: 445, text: 'Total' },
        { x: 557, text: '20,000' },
      ],
      [
        { x: 445, text: 'Total' },
        { x: 557, text: '45,750' },
      ],
    ]);

    const parsed = await parseNjPdf(pdf, 'general');
    expect(parsed.official).toBe(true);
    expect(parsed.tallies).toEqual([
      {
        contestName: 'House of Representatives',
        jurisdictionText: null,
        districtText: 'First Congressional District',
        partyText: null,
        electionLabel: 'General Election',
        magnitude: null,
        candidates: [
          { name: 'FIXTURE CANDIDATE A', partyText: 'Democratic', votes: 25750, writeIn: false },
          { name: 'FIXTURE CANDIDATE B', partyText: 'Republican', votes: 20000, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('splits primary PDFs by candidate party and fetches all PDFs for an election date', async () => {
    const primaryPdf = await syntheticNjPdf([
      [
        { x: 15, text: '07/02/2024' },
        { x: 246, text: 'Official List' },
        { x: 517, text: 'Page 1 of 1' },
      ],
      [{ x: 209, text: 'Candidates for US Senate' }],
      [{ x: 166, text: 'For PRIMARY ELECTION 06/04/2024 Election' }],
      [
        { x: 14, text: 'Name' },
        { x: 134, text: 'Address' },
        { x: 266, text: 'Party' },
        { x: 321, text: 'County' },
        { x: 383, text: 'Slogan' },
        { x: 572, text: 'Tally' },
      ],
      [
        { x: 14, text: 'FIXTURE DEM A (w)' },
        { x: 134, text: 'P.O. BOX 1' },
        { x: 266, text: 'Democratic' },
      ],
      [
        { x: 320, text: 'COUNTY ALPHA' },
        { x: 383, text: 'REGULAR DEMOCRATS' },
        { x: 573, text: '9,802' },
      ],
      [
        { x: 14, text: 'FIXTURE REP B (w)' },
        { x: 134, text: 'P.O. BOX 2' },
        { x: 266, text: 'Republican' },
      ],
      [
        { x: 320, text: 'COUNTY ALPHA' },
        { x: 383, text: 'REGULAR REPUBLICANS' },
        { x: 573, text: '7,421' },
      ],
    ]);

    const { ctx } = tableContext({
      [njYearPageUrl(2024)]: new TextEncoder().encode(SYNTHETIC_2024_HTML),
      'https://www.nj.gov/state/elections/assets/pdf/election-results/2024/2024-official-primary-results-us-senate.pdf':
        primaryPdf,
    });
    const stored = await SOURCE.fetchDate(ctx, '2024-06-04', null);
    expect(stored).toMatchObject({
      date: '2024-06-04',
      url: 'https://www.nj.gov/state/elections/assets/pdf/election-results/2024/2024-official-primary-results-us-senate.pdf',
    });
    if (stored === null) throw new Error('expected stored export');
    const tallies = await SOURCE.parseStored?.(stored, primaryPdf);
    expect(tallies).toHaveLength(2);
    expect(
      tallies?.map((t) => [t.contestName, t.partyText, t.jurisdictionText, t.candidates[0]?.votes]),
    ).toEqual([
      ['US Senate', 'Democratic', 'COUNTY ALPHA', 9802],
      ['US Senate', 'Republican', 'COUNTY ALPHA', 7421],
    ]);
    await expect(SOURCE.certifiedStored?.(stored, primaryPdf)).resolves.toBe(true);
  });

  it('rejects non-PDF bytes', async () => {
    await expect(SOURCE.parse(new Uint8Array(), '2024-11-05')).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new TextEncoder().encode('not a pdf'), '2024-11-05')).rejects.toThrow(
      ResultsFormatError,
    );
  });
});
