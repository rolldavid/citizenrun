import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import {
  SOURCE,
  SOURCE_IDS,
  kyPrimaryDay,
  kyYearPageUrl,
  parseKyPdf,
  parseKyYearPageLinks,
} from './ky.ts';
import { ResultsFormatError } from './types.ts';

type DrawCell = { readonly x: number; readonly y: number; readonly text: string };

async function syntheticKyPdf(pages: readonly (readonly DrawCell[])[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const cells of pages) {
    const page = doc.addPage([792, 612]);
    for (const cell of cells) {
      page.drawText(cell.text, { x: cell.x, y: cell.y, size: 9, font });
    }
  }
  return new Uint8Array(await doc.save());
}

const SYNTHETIC_2024_HTML = `<!doctype html>
<html><body>
  <a href="/results/2020-2029/Documents/2024%20General%20Election%20Certification.pdf">2024 General Election Certification</a>
  <a href="/results/2020-2029/Documents/2024%20Primary%20Results.pdf">2024 Primary Results - Official Certification</a>
  <a href="/results/2020-2029/Documents/2024%20RLA%20Audit%20Report.pdf">RLA Final Report</a>
  <a href="/results/2020-2029/Pages/2024General-Recap-Sheets.aspx">2024 General Recap Sheets</a>
</body></html>`;

describe('ky-sbe-results', () => {
  it('registers as an active export source backed by data/sources.yaml', async () => {
    expect(SOURCE_IDS).toEqual(['ky-sbe-results']);
    expect(SOURCE).toMatchObject({
      id: 'ky-sbe-results',
      state: 'KY',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: 'Official',
    });
    const entry = (await loadSources()).find((s) => s.id === 'ky-sbe-results');
    expect(entry).toMatchObject({ state: 'KY', results_host: true });
    expect(entry?.hosts).toContain('elect.ky.gov');
  });

  it('computes KY primary dates and extracts official General and Primary certification PDFs', () => {
    expect(kyPrimaryDay(2020)).toBe('2020-06-23');
    expect(kyPrimaryDay(2024)).toBe('2024-05-21');
    expect(kyPrimaryDay(2026)).toBe('2026-05-19');

    const files = parseKyYearPageLinks(SYNTHETIC_2024_HTML, kyYearPageUrl(2024), 2024);
    expect([...files.entries()]).toEqual([
      [
        '2024-11-05',
        'https://elect.ky.gov/results/2020-2029/Documents/2024%20General%20Election%20Certification.pdf',
      ],
      [
        '2024-05-21',
        'https://elect.ky.gov/results/2020-2029/Documents/2024%20Primary%20Results.pdf',
      ],
    ]);
  });

  it('parses multi-page contests, stacked single-page contests, and named write-ins', async () => {
    const pdf = await syntheticKyPdf([
      // Cover page 1: US Senator
      [
        { x: 300, y: 383, text: 'Commonwealth of Kentucky' },
        { x: 268, y: 301, text: 'Official 2026 General Election Results' },
        { x: 342, y: 251, text: 'For the office of' },
        { x: 320, y: 235, text: 'United States Senator' },
      ],
      // Data page 2: US Senator (page 1 of 2)
      [
        { x: 36, y: 547, text: 'Commonwealth of Kentucky' },
        { x: 584, y: 547, text: '2026 General Election Results' },
        { x: 330, y: 489, text: 'United States Senator' },
        { x: 290, y: 453, text: 'Republican Party' },
        { x: 410, y: 453, text: 'Democratic Party' },
        { x: 540, y: 453, text: 'Write-In' },
        { x: 310, y: 426, text: 'Fixture' },
        { x: 310, y: 415, text: 'ALPHA' },
        { x: 430, y: 426, text: 'Fixture' },
        { x: 430, y: 415, text: 'BETA' },
        { x: 540, y: 426, text: 'Fixture' },
        { x: 540, y: 415, text: 'WRITEIN' },
        { x: 166, y: 390, text: 'County One' },
        { x: 315, y: 390, text: '1,200' },
        { x: 435, y: 390, text: '900' },
        { x: 550, y: 390, text: '12' },
      ],
      // Data page 3: US Senator continuation + Total Votes
      [
        { x: 36, y: 547, text: 'Commonwealth of Kentucky' },
        { x: 584, y: 547, text: '2026 General Election Results' },
        { x: 166, y: 450, text: 'County Two' },
        { x: 315, y: 450, text: '2,300' },
        { x: 435, y: 450, text: '2,100' },
        { x: 550, y: 450, text: '8' },
        { x: 166, y: 430, text: 'Total Votes' },
        { x: 315, y: 430, text: '3,500' },
        { x: 435, y: 430, text: '3,000' },
        { x: 550, y: 430, text: '20' },
      ],
      // Data page 4: two State Representative districts stacked on one page
      [
        { x: 36, y: 547, text: 'Commonwealth of Kentucky' },
        { x: 584, y: 547, text: '2026 General Election Results' },
        { x: 337, y: 489, text: 'State Representative' },
        { x: 317, y: 475, text: '21st Representative District' },
        { x: 365, y: 453, text: 'Republican Party' },
        { x: 473, y: 453, text: 'Democratic Party' },
        { x: 390, y: 426, text: 'Fixture' },
        { x: 390, y: 415, text: 'GAMMA' },
        { x: 500, y: 426, text: 'Fixture' },
        { x: 500, y: 415, text: 'DELTA' },
        { x: 245, y: 395, text: 'County One' },
        { x: 395, y: 395, text: '5,000' },
        { x: 505, y: 395, text: '2,500' },
        { x: 245, y: 375, text: 'Total Votes' },
        { x: 395, y: 375, text: '5,000' },
        { x: 505, y: 375, text: '2,500' },
        // Second contest on same page (unopposed)
        { x: 337, y: 287, text: 'State Representative' },
        { x: 315, y: 273, text: '22nd Representative District' },
        { x: 419, y: 250, text: 'Republican Party' },
        { x: 440, y: 224, text: 'Fixture' },
        { x: 440, y: 213, text: 'EPSILON' },
        { x: 299, y: 195, text: 'County Two' },
        { x: 450, y: 195, text: '8,100' },
        { x: 299, y: 175, text: 'Total Votes' },
        { x: 450, y: 175, text: '8,100' },
      ],
    ]);

    const parsed = await parseKyPdf(pdf);
    expect(parsed.official).toBe(true);
    expect(parsed.tallies).toHaveLength(3);

    expect(parsed.tallies.find((t) => t.contestName === 'United States Senator')).toEqual({
      contestName: 'United States Senator',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: null,
      candidates: [
        { name: 'Fixture ALPHA', partyText: 'Republican Party', votes: 3500, writeIn: false },
        { name: 'Fixture BETA', partyText: 'Democratic Party', votes: 3000, writeIn: false },
        { name: 'Fixture WRITEIN', partyText: null, votes: 20, writeIn: true },
      ],
      writeInTotal: 0,
    });

    expect(parsed.tallies.find((t) => t.districtText === '21st Representative District')).toEqual({
      contestName: 'State Representative',
      jurisdictionText: 'County One',
      districtText: '21st Representative District',
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: null,
      candidates: [
        { name: 'Fixture DELTA', partyText: 'Democratic Party', votes: 2500, writeIn: false },
        { name: 'Fixture GAMMA', partyText: 'Republican Party', votes: 5000, writeIn: false },
      ],
      writeInTotal: 0,
    });

    expect(parsed.tallies.find((t) => t.districtText === '22nd Representative District')).toEqual({
      contestName: 'State Representative',
      jurisdictionText: 'County Two',
      districtText: '22nd Representative District',
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: null,
      candidates: [
        { name: 'Fixture EPSILON', partyText: 'Republican Party', votes: 8100, writeIn: false },
      ],
      writeInTotal: 0,
    });
  });

  it('fetches and stores the certification PDF for a date', async () => {
    const pdf = await syntheticKyPdf([
      [
        { x: 300, y: 383, text: 'Commonwealth of Kentucky' },
        { x: 268, y: 301, text: 'Official 2024 General Election Results' },
        { x: 342, y: 251, text: 'For the office of' },
        { x: 320, y: 235, text: 'United States Senator' },
      ],
      [
        { x: 36, y: 547, text: 'Commonwealth of Kentucky' },
        { x: 584, y: 547, text: '2024 General Election Results' },
        { x: 365, y: 453, text: 'Republican Party' },
        { x: 390, y: 426, text: 'Fixture' },
        { x: 390, y: 415, text: 'CAND' },
        { x: 245, y: 395, text: 'County One' },
        { x: 395, y: 395, text: '1,000' },
        { x: 245, y: 375, text: 'Total Votes' },
        { x: 395, y: 375, text: '1,000' },
      ],
    ]);
    const { ctx } = tableContext({
      [kyYearPageUrl(2024)]: new TextEncoder().encode(SYNTHETIC_2024_HTML),
      'https://elect.ky.gov/results/2020-2029/Documents/2024%20General%20Election%20Certification.pdf':
        pdf,
    });
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored).toMatchObject({
      date: '2024-11-05',
      url: 'https://elect.ky.gov/results/2020-2029/Documents/2024%20General%20Election%20Certification.pdf',
    });
    if (stored === null) throw new Error('expected stored export');
    await expect(SOURCE.certifiedStored?.(stored, pdf)).resolves.toBe(true);
  });

  it('skips constitutional amendment prose headers without emitting oversized candidate names', async () => {
    const longProse =
      'Are you in favor of amending Sections 145 and 155 of the Constitution of Kentucky to prohibit persons who are not citizens of the United States from being allowed to vote in the Commonwealth of Kentucky?';
    const pdf = await syntheticKyPdf([
      [
        { x: 300, y: 383, text: 'Commonwealth of Kentucky' },
        { x: 268, y: 301, text: 'Official 2024 General Election Results' },
        { x: 342, y: 251, text: 'For the office of' },
        { x: 320, y: 235, text: 'Constitutional Amendment 1' },
      ],
      [
        { x: 36, y: 547, text: 'Commonwealth of Kentucky' },
        { x: 584, y: 547, text: '2024 General Election Results' },
        { x: 100, y: 490, text: longProse },
        { x: 100, y: 475, text: longProse },
        { x: 310, y: 430, text: 'YES' },
        { x: 420, y: 430, text: 'NO' },
        { x: 180, y: 400, text: 'County One' },
        { x: 315, y: 400, text: '12,000' },
        { x: 425, y: 400, text: '8,000' },
        { x: 180, y: 380, text: 'Total Votes' },
        { x: 315, y: 380, text: '12,000' },
        { x: 425, y: 380, text: '8,000' },
      ],
      [
        { x: 300, y: 383, text: 'Commonwealth of Kentucky' },
        { x: 342, y: 251, text: 'For the office of' },
        { x: 320, y: 235, text: 'United States Senator' },
      ],
      [
        { x: 36, y: 547, text: 'Commonwealth of Kentucky' },
        { x: 584, y: 547, text: '2024 General Election Results' },
        { x: 365, y: 453, text: 'Republican Party' },
        { x: 390, y: 426, text: 'Fixture' },
        { x: 390, y: 415, text: 'CAND' },
        { x: 245, y: 395, text: 'County One' },
        { x: 395, y: 395, text: '5,000' },
        { x: 245, y: 375, text: 'Total Votes' },
        { x: 395, y: 375, text: '5,000' },
      ],
    ]);
    const parsed = await parseKyPdf(pdf);
    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.contestName).toBe('United States Senator');
    expect(parsed.tallies.every((t) => t.candidates.every((c) => c.name.length <= 240))).toBe(true);
  });

  it('rejects non-PDF bytes', async () => {
    await expect(SOURCE.parse(new Uint8Array(), '2024-11-05')).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new TextEncoder().encode('not a pdf'), '2024-11-05')).rejects.toThrow(
      ResultsFormatError,
    );
  });
});
