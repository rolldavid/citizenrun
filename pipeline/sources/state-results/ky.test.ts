import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { ParseContext } from '../../filings/types.ts';
import { loadSources } from '../../lib/data-files.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { runStateResults } from './index.ts';
import {
  KY_WKYT_RESULTS_URL,
  SOURCE,
  SOURCE_IDS,
  UNOFFICIAL_SOURCE,
  aggregateKyDateExports,
  annotateKyNoCandidateSeats,
  extractKyRecapDate,
  joinKyAtLargeSchoolBoardTallies,
  kyNoCandidateAnnotation,
  kyPrimaryDay,
  kyYearPageUrl,
  mergeMultiCountyKyCityTallies,
  parseKyPdf,
  parseKyRecapIndexLinks,
  parseKyRecapLines,
  parseKyRecapPdf,
  parseKyRecapPdfLinks,
  parseKyWkytHtml,
  parseKyYearPageLinks,
  selectKyCityWinners,
  shouldHoldUnofficialKyContest,
} from './ky.ts';
import { ExportSidecarSchema, exportKey, listStoredExports } from './store.ts';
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
    expect(SOURCE_IDS).toEqual(['ky-sbe-results', 'ky-wkyt-results']);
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

    // Wrong-year certification PDFs in sidebar/nav on the 2026 page are refused, while
    // January-of-next-year general certification PDFs (such as 2022's 1.17.2023 file) stay valid.
    const mixed2026Html = `<!doctype html>
<html><body>
  <nav>
    <a href="/results/2020-2029/Documents/2022%20General%20Election%20Results.pdf">2022 General Election Results</a>
    <a href="/results/2020-2029/Documents/2024%20General%20Election%20Certification.pdf">2024 General Election Certification</a>
  </nav>
  <main>
    <a href="/results/2020-2029/Documents/2026%20General%20Certification%20of%20Vote%20Totals%20Final.pdf">2026 General Results - Official Certification</a>
    <a href="/Documents/2026%20Primary%20Certification%20of%20Vote%20Totals%20Final.pdf">2026 Primary Results - Official Certification</a>
  </main>
</body></html>`;
    expect([...parseKyYearPageLinks(mixed2026Html, kyYearPageUrl(2026), 2026).entries()]).toEqual([
      [
        '2026-11-03',
        'https://elect.ky.gov/results/2020-2029/Documents/2026%20General%20Certification%20of%20Vote%20Totals%20Final.pdf',
      ],
      [
        '2026-05-19',
        'https://elect.ky.gov/Documents/2026%20Primary%20Certification%20of%20Vote%20Totals%20Final.pdf',
      ],
    ]);
    const only2022Html = `<html><body><a href="/results/2020-2029/Documents/2022%20General%20Election%20Results.pdf">2022 General Election Results</a></body></html>`;
    expect([...parseKyYearPageLinks(only2022Html, kyYearPageUrl(2026), 2026).entries()]).toEqual(
      [],
    );
    const certNextYear2022Html = `<html><body><a href="/results/2020-2029/Documents/1.17.2023%20Certified%20General%20Election%20Results.pdf">Certified General Election Results</a></body></html>`;
    expect([
      ...parseKyYearPageLinks(certNextYear2022Html, kyYearPageUrl(2022), 2022).entries(),
    ]).toEqual([
      [
        '2022-11-08',
        'https://elect.ky.gov/results/2020-2029/Documents/1.17.2023%20Certified%20General%20Election%20Results.pdf',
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
      countyVotes: [
        {
          county: 'County One',
          candidates: [
            { name: 'Fixture ALPHA', votes: 1200 },
            { name: 'Fixture BETA', votes: 900 },
          ],
        },
        {
          county: 'County Two',
          candidates: [
            { name: 'Fixture ALPHA', votes: 2300 },
            { name: 'Fixture BETA', votes: 2100 },
          ],
        },
      ],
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

  it('follows the second recap index page and stores multiple county recap PDFs for one election date', async () => {
    const year2026Html = `<!doctype html>
<html><body>
  <a href="/results/2020-2029/Documents/2026%20General%20Election%20Certification.pdf">2026 General Election Certification</a>
  <a href="/results/2020-2029/Pages/2026General-Recap-Sheets.aspx">2026 General Recap Sheets</a>
</body></html>`;
    const recapIndexHtml = `<!doctype html>
<html><body>
  <a href="/results/2020-2029/2026ElectionReports/GeneralRecaps/Adair.pdf">Adair</a>
  <a href="/results/2020-2029/2026ElectionReports/GeneralRecaps/Powell.pdf">Powell County</a>
  <a href="/results/2020-2029/2026ElectionReports/GeneralRecaps/AuditReport.pdf">Audit Report</a>
</body></html>`;

    const recapIndex = parseKyRecapIndexLinks(year2026Html, kyYearPageUrl(2026), 2026);
    expect([...recapIndex.entries()]).toEqual([
      ['2026-11-03', 'https://elect.ky.gov/results/2020-2029/Pages/2026General-Recap-Sheets.aspx'],
    ]);
    const countyLinks = parseKyRecapPdfLinks(
      recapIndexHtml,
      'https://elect.ky.gov/results/2020-2029/Pages/2026General-Recap-Sheets.aspx',
    );
    expect(countyLinks).toEqual([
      {
        county: 'Adair',
        url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Adair.pdf',
      },
      {
        county: 'Powell',
        url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Powell.pdf',
      },
    ]);

    const statewidePdf = await syntheticKyPdf([
      [
        { x: 300, y: 383, text: 'Commonwealth of Kentucky' },
        { x: 268, y: 301, text: 'Official 2026 General Election Results' },
        { x: 342, y: 251, text: 'For the office of' },
        { x: 320, y: 235, text: 'United States Senator' },
      ],
      [
        { x: 36, y: 547, text: 'Commonwealth of Kentucky' },
        { x: 584, y: 547, text: '2026 General Election Results' },
        { x: 365, y: 453, text: 'Republican Party' },
        { x: 390, y: 426, text: 'Fixture SEN' },
        { x: 245, y: 395, text: 'Adair' },
        { x: 395, y: 395, text: '1,000' },
        { x: 245, y: 375, text: 'Total Votes' },
        { x: 395, y: 375, text: '1,000' },
      ],
    ]);
    const adairRecapPdf = await syntheticKyPdf([
      [
        { x: 36, y: 560, text: 'OFFICIAL RECAPITULATION - ADAIR COUNTY, KENTUCKY' },
        { x: 36, y: 544, text: 'GENERAL ELECTION HELD ON NOVEMBER 3, 2026' },
        { x: 36, y: 510, text: 'COUNTY JUDGE/EXECUTIVE (Vote for One)' },
        { x: 36, y: 492, text: 'Larry Russell Bryant REP 1,200 800 3,450 5,450' },
        { x: 36, y: 478, text: 'Pat Opponent DEM 400 250 1,100 1,750' },
        { x: 36, y: 450, text: 'CITY COUNCIL City of Columbia (Vote for 6)' },
        { x: 36, y: 432, text: 'Alice Council 400 200 600' },
        { x: 36, y: 418, text: 'Bob Council 350 150 500' },
        { x: 36, y: 404, text: 'Write-In: Cara Writein 45' },
      ],
    ]);
    const powellRecapPdf = await syntheticKyPdf([
      [
        { x: 36, y: 560, text: 'POWELL COUNTY, KENTUCKY - PRECINCT RESULTS REPORT' },
        { x: 36, y: 544, text: 'GENERAL ELECTION HELD ON NOVEMBER 3, 2026' },
        { x: 36, y: 510, text: 'SHERIFF (Vote for 1)' },
        { x: 36, y: 492, text: 'REP Danny Rogers 300 450 750' },
        { x: 36, y: 478, text: 'DEM Sam Challenger 200 300 500' },
      ],
      [
        { x: 36, y: 560, text: 'Precinct 2' },
        { x: 36, y: 510, text: 'SHERIFF (Vote for 1)' },
        { x: 36, y: 492, text: 'REP Danny Rogers 150 250 400' },
        { x: 36, y: 478, text: 'DEM Sam Challenger 100 200 300' },
      ],
    ]);

    const { ctx } = tableContext({
      [kyYearPageUrl(2026)]: new TextEncoder().encode(year2026Html),
      'https://elect.ky.gov/results/2020-2029/Pages/2026General-Recap-Sheets.aspx':
        new TextEncoder().encode(recapIndexHtml),
      'https://elect.ky.gov/results/2020-2029/Documents/2026%20General%20Election%20Certification.pdf':
        statewidePdf,
      'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Adair.pdf':
        adairRecapPdf,
      'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Powell.pdf':
        powellRecapPdf,
    });

    expect(SOURCE.severalPerDate).toBe(true);
    const stored = await SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(stored).not.toBeNull();
    const allStored = await listStoredExports(ctx, SOURCE);
    expect(allStored).toHaveLength(3);

    const adairParsed = await parseKyPdf(adairRecapPdf, { date: '2026-11-03', county: 'Adair' });
    expect(adairParsed.official).toBe(true);
    expect(adairParsed.tallies.find((t) => t.contestName === 'COUNTY JUDGE/EXECUTIVE')).toEqual({
      contestName: 'COUNTY JUDGE/EXECUTIVE',
      jurisdictionText: 'Adair',
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [
        { name: 'Larry Russell Bryant', partyText: 'REP', votes: 5450, writeIn: false },
        { name: 'Pat Opponent', partyText: 'DEM', votes: 1750, writeIn: false },
      ],
      writeInTotal: 0,
    });
    expect(
      adairParsed.tallies.find((t) => t.contestName === 'CITY COUNCIL City of Columbia'),
    ).toEqual({
      contestName: 'CITY COUNCIL City of Columbia',
      jurisdictionText: 'Adair',
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 6,
      candidates: [
        { name: 'Alice Council', partyText: null, votes: 600, writeIn: false },
        { name: 'Bob Council', partyText: null, votes: 500, writeIn: false },
        { name: 'Cara Writein', partyText: null, votes: 45, writeIn: true },
      ],
      writeInTotal: 0,
    });

    // Leading party codes (Powell/Lee layout) and precinct summing across pages
    const powellParsed = await parseKyRecapPdf(powellRecapPdf, {
      date: '2026-11-03',
      county: 'Powell',
    });
    expect(powellParsed.official).toBe(true);
    expect(powellParsed.tallies).toEqual([
      {
        contestName: 'SHERIFF',
        jurisdictionText: 'Powell',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Danny Rogers', partyText: 'REP', votes: 1150, writeIn: false },
          { name: 'Sam Challenger', partyText: 'DEM', votes: 800, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('supports Electionware two-line headers, skips Nov 2024 city contests, and rejects misfiled primary recaps', async () => {
    const kenton2024Recap = await syntheticKyPdf([
      [
        { x: 36, y: 560, text: 'KENTON COUNTY, KENTUCKY' },
        { x: 36, y: 544, text: 'GENERAL ELECTION HELD ON NOVEMBER 5, 2024' },
        { x: 36, y: 510, text: 'MAYOR City of Covington' },
        { x: 36, y: 496, text: 'Vote For 1' },
        { x: 36, y: 480, text: '4,200 61.5% Outgoing Mayor' },
        { x: 36, y: 466, text: '2,630 38.5% Runner Up' },
        { x: 36, y: 430, text: 'CITY COMMISSIONERS City of Covington' },
        { x: 36, y: 416, text: 'Vote For 4' },
        { x: 36, y: 400, text: '3,100 25.0% Outgoing Comm' },
        { x: 36, y: 360, text: 'MEMBER BOARD of EDUCATION 2nd Educational District' },
        { x: 36, y: 346, text: 'Vote For 1' },
        { x: 36, y: 330, text: '5,120 100.0% Sitting School Member' },
        { x: 36, y: 290, text: 'CIRCUIT COURT CLERK' },
        { x: 36, y: 276, text: 'Vote For 1' },
        { x: 36, y: 260, text: '18,400 64.0% Sitting Clerk (REP)' },
      ],
    ]);

    const parsed2024 = await parseKyRecapPdf(kenton2024Recap, { date: '2024-11-05' });
    expect(parsed2024.official).toBe(true);
    // City contests from Nov 2024 (terms ending Dec 31, 2026) are skipped; school board and clerk stay.
    expect(parsed2024.tallies.map((t) => t.contestName)).toEqual([
      'CIRCUIT COURT CLERK',
      'MEMBER BOARD of EDUCATION 2nd Educational District',
    ]);
    expect(parsed2024.tallies[0]).toMatchObject({
      jurisdictionText: 'Kenton',
      magnitude: 1,
      candidates: [{ name: 'Sitting Clerk', partyText: 'REP', votes: 18400, writeIn: false }],
    });
    expect(parsed2024.tallies[1]).toMatchObject({
      jurisdictionText: 'Kenton',
      magnitude: 1,
      candidates: [{ name: 'Sitting School Member', partyText: null, votes: 5120, writeIn: false }],
    });

    // Misfiled May primary uploaded under a November filename lacks `GENERAL ELECTION HELD ON`.
    const misfiledPrimary = await syntheticKyPdf([
      [
        { x: 36, y: 560, text: 'ROBERTSON COUNTY, KENTUCKY - RECAPITULATION' },
        { x: 36, y: 544, text: 'PRIMARY ELECTION HELD ON MAY 19, 2026' },
        { x: 36, y: 510, text: 'SHERIFF (Vote for 1)' },
        { x: 36, y: 492, text: 'Primary Candidate REP 300' },
      ],
    ]);
    const rejected = await parseKyPdf(misfiledPrimary, { date: '2026-11-03', county: 'Robertson' });
    expect(rejected).toEqual({ official: false, tallies: [] });
  });

  it('streams Jefferson County city recaps, sums precincts, counts named write-ins, and ranks winners without mutating seat counts', () => {
    const parsed = parseKyRecapLines(
      [
        [
          'OFFICIAL RECAPITULATION - JEFFERSON COUNTY, KENTUCKY',
          'GENERAL ELECTION HELD ON NOVEMBER 3, 2026',
          'Precinct A101',
          'HERITAGE CREEK COUNCILMEMBER HERITAGE CREEK (Vote for 6)',
          'Alice Creek 40 60 100',
          'Bob Creek 35 55 90',
          'Cara Creek 30 50 80',
          'Dan Creek 25 45 70',
          'Eve Creek 20 40 60',
          'Frank Creek 15 35 50',
          'Grace Runnerup 10 15 25',
          'SAINT MATTHEWS MAYOR SAINT MATTHEWS (Vote for 1)',
          'Mayor One 500 600 1,100',
          'Mayor Two 300 200 500',
        ],
        [
          'Precinct A102',
          'HERITAGE CREEK COUNCILMEMBER HERITAGE CREEK (Vote for 6)',
          'Alice Creek 10 20 30',
          'Bob Creek 15 25 40',
          'Grace Runnerup 10 10 20',
          'Write-In: Hal Writein 12',
          'Write-In: 99',
          'SAINT MATTHEWS MAYOR SAINT MATTHEWS (Vote for 1)',
          'Mayor One 200 100 300',
          'Mayor Two 150 150 300',
        ],
      ],
      { date: '2026-11-03', county: 'Jefferson' },
    );

    expect(parsed.official).toBe(true);
    const heritage = parsed.tallies.find(
      (t) => t.contestName === 'HERITAGE CREEK COUNCILMEMBER HERITAGE CREEK',
    );
    expect(heritage).toMatchObject({
      jurisdictionText: 'Jefferson',
      magnitude: 6,
      writeInTotal: 99,
    });
    expect(heritage?.candidates.find((c) => c.name === 'Alice Creek')?.votes).toBe(130);
    expect(heritage?.candidates.find((c) => c.name === 'Bob Creek')?.votes).toBe(130);
    expect(heritage?.candidates.find((c) => c.name === 'Hal Writein')).toEqual({
      name: 'Hal Writein',
      partyText: null,
      votes: 12,
      writeIn: true,
    });

    const selections = selectKyCityWinners(parsed.tallies);
    const heritageSel = selections.find(
      (s) => s.contestName === 'HERITAGE CREEK COUNCILMEMBER HERITAGE CREEK',
    );
    expect(heritageSel?.voteFor).toBe(6);
    expect(heritageSel?.tiedAtCutoff).toBe(false);
    expect(heritageSel?.winners.map((w) => w.name)).toEqual([
      'Alice Creek',
      'Bob Creek',
      'Cara Creek',
      'Dan Creek',
      'Eve Creek',
      'Frank Creek',
    ]);

    const mayorSel = selections.find(
      (s) => s.contestName === 'SAINT MATTHEWS MAYOR SAINT MATTHEWS',
    );
    expect(mayorSel).toEqual({
      contestName: 'SAINT MATTHEWS MAYOR SAINT MATTHEWS',
      jurisdictionText: 'Jefferson',
      voteFor: 1,
      winners: [{ name: 'Mayor One', votes: 1400, writeIn: false }],
      tiedAtCutoff: false,
    });
  });

  it('counts named write-ins toward Vote For, holds ties at cutoff, and merges multi-county cities before ranking', () => {
    // Named write-in wins the 7th council seat (e.g. Edgewood Vote for 7 with 6 ballot candidates + 1 named write-in)
    const edgewood = parseKyRecapLines(
      [
        [
          'OFFICIAL RECAPITULATION - KENTON COUNTY, KENTUCKY',
          'GENERAL ELECTION HELD ON NOVEMBER 3, 2026',
          'CITY COUNCIL City of Edgewood (Vote for 7)',
          'Cand One 1,000',
          'Cand Two 950',
          'Cand Three 900',
          'Cand Four 850',
          'Cand Five 800',
          'Cand Six 750',
          'Write-In: Named Seventh 42',
          'Write-In: 500',
        ],
      ],
      { date: '2026-11-03', county: 'Kenton' },
    );
    const edgewoodSel = selectKyCityWinners(edgewood.tallies)[0];
    expect(edgewoodSel?.winners).toHaveLength(7);
    expect(edgewoodSel?.winners[6]).toEqual({
      name: 'Named Seventh',
      votes: 42,
      writeIn: true,
    });

    // Multi-county city summed before ranking and tie held at cutoff
    const partA = parseKyRecapLines(
      [
        [
          'COUNTY ONE, KENTUCKY',
          'GENERAL ELECTION HELD ON NOVEMBER 3, 2026',
          'CITY COUNCIL City of Corbin (Vote for 2)',
          'Alpha 300',
          'Beta 200',
          'Gamma 250',
        ],
      ],
      { date: '2026-11-03', county: 'Whitley' },
    );
    const partB = parseKyRecapLines(
      [
        [
          'COUNTY TWO, KENTUCKY',
          'GENERAL ELECTION HELD ON NOVEMBER 3, 2026',
          'CITY COUNCIL City of Corbin (Vote for 2)',
          'Alpha 100',
          'Beta 150',
          'Gamma 100',
        ],
      ],
      { date: '2026-11-03', county: 'Knox' },
    );

    const merged = mergeMultiCountyKyCityTallies([...partA.tallies, ...partB.tallies]);
    expect(merged).toHaveLength(1);
    // Alpha=400, Beta=350, Gamma=350 -> tie at 2nd seat held; only clear leader Alpha wins.
    const corbinSel = selectKyCityWinners(merged)[0];
    expect(corbinSel).toEqual({
      contestName: 'CITY COUNCIL City of Corbin',
      jurisdictionText: 'Whitley',
      voteFor: 2,
      winners: [{ name: 'Alpha', votes: 400, writeIn: false }],
      tiedAtCutoff: true,
    });
  });

  it('wires multi-county city tally merging and winner selection into runStateResults and holds incomplete multi-county cities', async () => {
    const whitleyRecapPdf = await syntheticKyPdf([
      [
        { x: 36, y: 560, text: 'OFFICIAL RECAPITULATION - WHITLEY COUNTY, KENTUCKY' },
        { x: 36, y: 544, text: 'GENERAL ELECTION HELD ON NOVEMBER 3, 2026' },
        { x: 36, y: 510, text: 'COUNTY JUDGE/EXECUTIVE (Vote for One)' },
        { x: 36, y: 492, text: 'Pat Judge REP 4,100' },
        { x: 36, y: 478, text: 'Sam Challenger DEM 2,000' },
        { x: 36, y: 450, text: 'CITY COUNCIL City of Corbin (Vote for 2)' },
        { x: 36, y: 432, text: 'Alpha Candidate 300' },
        { x: 36, y: 418, text: 'Gamma Candidate 250' },
        { x: 36, y: 404, text: 'Beta Candidate 200' },
      ],
    ]);
    const knoxRecapPdf = await syntheticKyPdf([
      [
        { x: 36, y: 560, text: 'OFFICIAL RECAPITULATION - KNOX COUNTY, KENTUCKY' },
        { x: 36, y: 544, text: 'GENERAL ELECTION HELD ON NOVEMBER 3, 2026' },
        { x: 36, y: 450, text: 'CITY COUNCIL City of Corbin (Vote for 2)' },
        { x: 36, y: 432, text: 'Alpha Candidate 100' },
        { x: 36, y: 418, text: 'Beta Candidate 160' },
        { x: 36, y: 404, text: 'Gamma Candidate 100' },
      ],
    ]);

    const electionDate = '2026-11-03';
    const bucket = createMemoryBucket();
    const storeRecap = async (county: string, bytes: Uint8Array) => {
      const slug = `recap-${county.toLowerCase()}.pdf`;
      const key = exportKey(SOURCE, electionDate, '2026-11-25', slug);
      const written = await bucket.putBytes(key, bytes, 'application/pdf');
      await bucket.putJson(
        `${key}.json`,
        {
          url: `https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/${county}.pdf`,
          fetched_at: '2026-11-25T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    const env: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'error',
      PIPELINE_RUN_ID: 'fixture-run',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const parseContext: ParseContext = {
      state: 'KY',
      today: '2026-12-10',
      checkedAt: '2026-12-10T00:00:00Z',
      jurisdictions: [
        { key: 'census:21235', kind: 'county', name: 'Whitley County', parentKey: 'state:KY' },
        { key: 'census:21121', kind: 'county', name: 'Knox County', parentKey: 'state:KY' },
        { key: 'census:21125', kind: 'county', name: 'Laurel County', parentKey: 'state:KY' },
        { key: 'census:2117362', kind: 'city', name: 'Corbin city', parentKey: 'state:KY' },
      ],
      districts: [],
      offices: [
        {
          slug: 'ky-whitley-county-judge-executive',
          title: 'Whitley County Judge/Executive',
          officeTypeId: 'county-executive',
          jurisdictionKey: 'census:21235',
          districtKey: 'census:21235',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ky-corbin-city-council',
          title: 'Corbin City Council',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:2117362',
          districtKey: 'census:2117362',
          seats: 4,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: `ky-whitley-county-judge-executive|${electionDate}|general|`,
          officeSlug: 'ky-whitley-county-judge-executive',
          date: electionDate,
          kind: 'general',
          party: null,
        },
        {
          key: `ky-corbin-city-council|${electionDate}|general|`,
          officeSlug: 'ky-corbin-city-council',
          date: electionDate,
          kind: 'general',
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const inventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'census:21235',
          kind: 'county',
          name: 'Whitley County',
          folded: 'whitley county',
          active: true,
          countyGeoids: ['21235'],
        },
        {
          key: 'census:21121',
          kind: 'county',
          name: 'Knox County',
          folded: 'knox county',
          active: true,
          countyGeoids: ['21121'],
        },
        {
          key: 'census:21125',
          kind: 'county',
          name: 'Laurel County',
          folded: 'laurel county',
          active: true,
          countyGeoids: ['21125'],
        },
        {
          key: 'census:2117362',
          kind: 'city',
          name: 'Corbin city',
          folded: 'corbin city',
          active: true,
          countyGeoids: ['21121', '21125', '21235'],
        },
      ],
      offices: [],
    };
    const laurelRecapPdf = await syntheticKyPdf([
      [
        { x: 36, y: 560, text: 'Summary Results Report OFFICIAL RESULTS' },
        { x: 36, y: 544, text: '2026 General Election' },
        { x: 36, y: 528, text: 'November 3, 2026 Laurel County, Kentucky' },
        { x: 36, y: 512, text: 'Run Date 11/10/2026' },
        { x: 36, y: 484, text: 'MAYOR City of London' },
        { x: 36, y: 470, text: 'Vote For 1' },
        { x: 36, y: 454, text: 'TOTAL VOTE % Election Day Early Voting Absentee' },
        { x: 36, y: 438, text: 'London Winner 2,400 60.00% 1,500 700 200' },
        { x: 36, y: 424, text: 'London Runnerup 1,600 40.00% 1,000 450 150' },
        { x: 36, y: 410, text: 'Total Votes Cast 4,000 100.00% 2,500 1,150 350' },
        { x: 36, y: 396, text: 'Contest Totals 4,050 2,530 1,165 355' },
      ],
    ]);
    const certificationByElectionKey = new Map<string, string>([
      [`ky-whitley-county-judge-executive|${electionDate}|general|`, '2026-11-20'],
      [`ky-corbin-city-council|${electionDate}|general|`, '2026-11-20'],
    ]);
    const makeCtx = () =>
      createRunContext({
        env,
        now: new Date('2026-12-10T12:00:00.000Z'),
        bucket,
        fetcher: NO_FETCHER,
        log: captureLogger().log,
      });

    // 1. Only Whitley County sheet present (Knox & Laurel missing): Corbin MUST be held rather than
    //    emitting a partial-county winner, while Whitley's county judge/executive still publishes.
    await storeRecap('Whitley', whitleyRecapPdf);
    const partialRun = await runStateResults(makeCtx(), 'KY', {
      parseContext,
      inventory,
      certificationByElectionKey,
    });
    expect(partialRun.rows.map((r) => r.office_key)).toEqual(['ky-whitley-county-judge-executive']);

    // 2. Knox arrives, but Laurel (also in Corbin's Census county list) is still missing: still held.
    await storeRecap('Knox', knoxRecapPdf);
    const missingLaurelRun = await runStateResults(makeCtx(), 'KY', {
      parseContext,
      inventory,
      certificationByElectionKey,
    });
    expect(missingLaurelRun.rows.map((r) => r.office_key)).toEqual([
      'ky-whitley-county-judge-executive',
    ]);

    // 3. Laurel County sheet arrives (second layout, never mentions Corbin): Laurel counts as done
    //    because its sheet was read, so Corbin publishes from Whitley + Knox totals
    //    (Alpha=400, Beta=360, Gamma=350 -> Beta flips Gamma for the 2nd seat!).
    await storeRecap('Laurel', laurelRecapPdf);
    const completeRun = await runStateResults(makeCtx(), 'KY', {
      parseContext,
      inventory,
      certificationByElectionKey,
    });
    expect(completeRun.rows.map((r) => r.office_key).sort()).toEqual([
      'ky-corbin-city-council',
      'ky-whitley-county-judge-executive',
    ]);
    const corbin = completeRun.rows.find((r) => r.office_key === 'ky-corbin-city-council');
    expect(corbin).toMatchObject({
      total_votes: 1110,
      winner_votes: 360,
      margin_votes: 10,
      certified: true,
    });
    expect(corbin?.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Alpha Candidate',
      'Beta Candidate',
    ]);

    // Verify aggregateKyDateExports directly annotates merged winners without altering magnitude.
    const whitleyTallies = (
      await parseKyPdf(whitleyRecapPdf, { date: electionDate, county: 'Whitley' })
    ).tallies;
    const knoxTallies = (await parseKyPdf(knoxRecapPdf, { date: electionDate, county: 'Knox' }))
      .tallies;
    const aggregated = aggregateKyDateExports(
      [
        {
          stored: {
            date: electionDate,
            objectKey: 'datasets/ky-sbe-results-20261103/2026-11-25/recap-whitley.pdf',
            url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Whitley.pdf',
            sha256: 'a'.repeat(64),
            etag: null,
            lastModified: null,
            fetchedAt: '2026-11-25T12:00:00.000Z',
          },
          tallies: whitleyTallies,
          certifiedStated: true,
        },
        {
          stored: {
            date: electionDate,
            objectKey: 'datasets/ky-sbe-results-20261103/2026-11-25/recap-knox.pdf',
            url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Knox.pdf',
            sha256: 'b'.repeat(64),
            etag: null,
            lastModified: null,
            fetchedAt: '2026-11-25T12:00:00.000Z',
          },
          tallies: knoxTallies,
          certifiedStated: true,
        },
      ],
      { expectedCountiesByCity: new Map([['corbin', ['Knox', 'Whitley']]]) },
    );
    const mergedCorbin = aggregated
      .flatMap((e) => e.tallies)
      .find((t) => t.contestName === 'CITY COUNCIL City of Corbin');
    expect(mergedCorbin?.magnitude).toBe(2);
    expect(mergedCorbin?.candidates.filter((c) => c.isWinner).map((c) => c.name)).toEqual([
      'Alpha Candidate',
      'Beta Candidate',
    ]);
  });

  it('rejects non-PDF bytes', async () => {
    await expect(SOURCE.parse(new Uint8Array(), '2024-11-05')).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new TextEncoder().encode('not a pdf'), '2024-11-05')).rejects.toThrow(
      ResultsFormatError,
    );
  });

  it('matches only the requested year in recap menus, refuses wrong-date recap sheets, and strips trailing dashes from titles', async () => {
    expect(SOURCE.parserVersion).toBe(6);

    const fullMenuWithout2026 = `<!doctype html>
<html><body>
  <nav>
    <a href="/results/2020-2029/Pages/2022-General-Recap-Sheets.aspx">2022 General Recap Sheets</a>
    <a href="/results/2020-2029/Pages/2023-General-Recap-Sheets.aspx">2023 General Recap Sheets</a>
    <a href="/results/2020-2029/Pages/2024General-Recap-Sheets.aspx">2024 General Recap Sheets</a>
  </nav>
</body></html>`;
    expect([...parseKyRecapIndexLinks(fullMenuWithout2026, kyYearPageUrl(2026), 2026)]).toEqual([]);
    // Decade folder `/2020-2029/` must not falsely satisfy a request for 2020.
    expect([...parseKyRecapIndexLinks(fullMenuWithout2026, kyYearPageUrl(2020), 2020)]).toEqual([]);

    const fullMenuWith2026 = `<!doctype html>
<html><body>
  <nav>
    <a href="/results/2020-2029/Pages/2022-General-Recap-Sheets.aspx">2022 General Recap Sheets</a>
    <a href="/results/2020-2029/Pages/2023-General-Recap-Sheets.aspx">2023 General Recap Sheets</a>
    <a href="/results/2020-2029/Pages/2024General-Recap-Sheets.aspx">2024 General Recap Sheets</a>
    <a href="/results/2020-2029/Pages/2026General-Recap-Sheets.aspx">General Recap Sheets</a>
  </nav>
</body></html>`;
    expect([...parseKyRecapIndexLinks(fullMenuWith2026, kyYearPageUrl(2026), 2026)]).toEqual([
      ['2026-11-03', 'https://elect.ky.gov/results/2020-2029/Pages/2026General-Recap-Sheets.aspx'],
    ]);
    expect([...parseKyRecapIndexLinks(fullMenuWith2026, kyYearPageUrl(2022), 2022)]).toEqual([
      ['2022-11-08', 'https://elect.ky.gov/results/2020-2029/Pages/2022-General-Recap-Sheets.aspx'],
    ]);

    expect(extractKyRecapDate('GENERAL ELECTION HELD ON NOVEMBER 8, 2022')).toBe('2022-11-08');
    expect(extractKyRecapDate('GENERAL ELECTION HELD ON TUESDAY, NOVEMBER 3, 2026')).toBe(
      '2026-11-03',
    );
    expect(extractKyRecapDate('GENERAL ELECTION HELD ON')).toBeNull();

    // A 2022 Whitley sheet must be refused when parsed under 2026-11-03.
    const whitley2022Lines = [
      [
        'OFFICIAL RECAPITULATION - WHITLEY COUNTY, KENTUCKY',
        'GENERAL ELECTION HELD ON NOVEMBER 8, 2022',
        'COUNTY JUDGE/EXECUTIVE - (Vote for 1)',
        'Past Judge REP 8,100',
        'MAYOR City of Williamsburg - (Vote for 1)',
        'Past Mayor 1,200',
      ],
    ];
    expect(parseKyRecapLines(whitley2022Lines, { date: '2026-11-03', county: 'Whitley' })).toEqual({
      official: false,
      tallies: [],
    });

    const whitley2022Pdf = await syntheticKyPdf([
      [
        { x: 36, y: 560, text: 'OFFICIAL RECAPITULATION - WHITLEY COUNTY, KENTUCKY' },
        { x: 36, y: 544, text: 'GENERAL ELECTION HELD ON NOVEMBER 8, 2022' },
        { x: 36, y: 510, text: 'COUNTY JUDGE/EXECUTIVE - (Vote for 1)' },
        { x: 36, y: 492, text: 'Past Judge REP 8,100' },
        { x: 36, y: 460, text: 'MAYOR City of Williamsburg - (Vote for 1)' },
        { x: 36, y: 442, text: 'Past Mayor 1,200' },
      ],
    ]);
    expect(await parseKyPdf(whitley2022Pdf, { date: '2026-11-03', county: 'Whitley' })).toEqual({
      official: false,
      tallies: [],
    });

    // A recap sheet with no printed election date is also refused when a date is requested.
    expect(
      parseKyRecapLines(
        [
          [
            'OFFICIAL RECAPITULATION - WHITLEY COUNTY, KENTUCKY',
            'GENERAL ELECTION HELD ON',
            'SHERIFF - (Vote for 1)',
            'Pat Sheriff REP 5,000',
          ],
        ],
        { date: '2026-11-03', county: 'Whitley' },
      ),
    ).toEqual({ official: false, tallies: [] });

    // A 2026 Whitley sheet with trailing ASCII `-` and en-dash `–` strips the trailing dashes cleanly.
    const whitley2026 = parseKyRecapLines(
      [
        [
          'OFFICIAL RECAPITULATION - WHITLEY COUNTY, KENTUCKY',
          'GENERAL ELECTION HELD ON NOVEMBER 3, 2026',
          'COUNTY JUDGE/EXECUTIVE - (Vote for 1)',
          'Pat White REP 9,400',
          'SHERIFF – (Vote for 1)',
          'Bill Elliotte REP 9,200',
          'MAYOR City of Williamsburg - (Vote for 1)',
          'Roddy Harrison 1,450',
          'CITY COUNCIL City of Williamsburg – (Vote for 6)',
          'Alice Member 900',
          'Bob Member 850',
        ],
      ],
      { date: '2026-11-03', county: 'Whitley' },
    );
    expect(whitley2026.official).toBe(true);
    expect(whitley2026.tallies.map((t) => [t.contestName, t.magnitude])).toEqual([
      ['CITY COUNCIL City of Williamsburg', 6],
      ['COUNTY JUDGE/EXECUTIVE', 1],
      ['MAYOR City of Williamsburg', 1],
      ['SHERIFF', 1],
    ]);
  });

  it('parses the second county-sheet summary layout (Madison, Knox, Laurel), routes every county file to the sheet parser, and publishes Berea and Corbin from the unit inventory', async () => {
    const electionDate = '2026-11-03';

    // Madison County Electionware Summary Results Report (no `GENERAL ELECTION HELD ON`, includes
    // `Run Date`, multi-line contest title, total-first columns with and without `%`, `Write-In
    // Totals`, and `Contest Totals`).
    const madisonPdf = await syntheticKyPdf([
      [
        { x: 36, y: 570, text: 'Summary Results Report OFFICIAL RESULTS' },
        { x: 36, y: 554, text: '2026 General Election' },
        { x: 36, y: 538, text: 'November 3, 2026' },
        { x: 36, y: 522, text: 'Madison County, Kentucky' },
        { x: 36, y: 506, text: 'Run Time 2:15 PM' },
        { x: 36, y: 492, text: 'Run Date 11/10/2026' },
        { x: 36, y: 470, text: 'STATISTICS' },
        { x: 36, y: 456, text: 'Registered Voters - Total 65,432' },
        { x: 36, y: 442, text: 'Ballots Cast - Total 38,120' },
        { x: 36, y: 416, text: 'MAYOR' },
        { x: 36, y: 402, text: 'City of Berea' },
        { x: 36, y: 388, text: 'Vote For 1' },
        { x: 36, y: 374, text: 'TOTAL VOTE % Election Day Early Voting Absentee' },
        { x: 36, y: 360, text: 'Bruce Fraley 3,420 62.18% 2,100 1,020 300' },
        { x: 36, y: 346, text: 'Berea Challenger 2,060 37.45% 1,300 560 200' },
        { x: 36, y: 332, text: 'Write-In Totals 20 0.36% 15 5 0' },
        { x: 36, y: 318, text: 'Total Votes Cast 5,500 100.00% 3,415 1,585 500' },
        { x: 36, y: 304, text: 'Contest Totals 5,612 3,486 1,616 510' },
        { x: 36, y: 276, text: 'COUNTY SHERIFF' },
        { x: 36, y: 262, text: 'Vote For 1' },
        { x: 36, y: 248, text: 'TOTAL Election Day Early Voting Absentee' },
        { x: 36, y: 234, text: 'Sheriff Winner (REP) 21,500 12,000 7,000 2,500' },
        { x: 36, y: 220, text: 'Sheriff Opponent (DEM) 15,200 8,500 5,000 1,700' },
        { x: 36, y: 206, text: 'Contest Totals 36,700 20,500 12,000 4,200' },
      ],
    ]);

    const madisonStored = {
      date: electionDate,
      objectKey: 'datasets/ky-sbe-results-20261103/2026-11-25/recap-madison.pdf',
      url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Madison.pdf',
      sha256: 'c'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-11-25T12:00:00.000Z',
    };

    // Route through SOURCE.certifiedStored and SOURCE.parseStored directly (no statewide fallback).
    expect(await SOURCE.certifiedStored?.(madisonStored, madisonPdf)).toBe(true);
    const madisonTallies = (await SOURCE.parseStored?.(madisonStored, madisonPdf)) ?? [];
    expect(madisonTallies).toEqual([
      {
        contestName: 'COUNTY SHERIFF',
        jurisdictionText: 'Madison',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Sheriff Opponent', partyText: 'DEM', votes: 15200, writeIn: false },
          { name: 'Sheriff Winner', partyText: 'REP', votes: 21500, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'MAYOR City of Berea',
        jurisdictionText: 'Madison',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Berea Challenger', partyText: null, votes: 2060, writeIn: false },
          { name: 'Bruce Fraley', partyText: null, votes: 3420, writeIn: false },
        ],
        writeInTotal: 20,
      },
    ]);

    // Because Berea is single-county in the Census unit inventory (not in expectedCountiesByCity),
    // it publishes directly from Madison County without waiting for Rockcastle County.
    const aggregatedBerea = aggregateKyDateExports(
      [{ stored: madisonStored, tallies: madisonTallies, certifiedStated: true }],
      { expectedCountiesByCity: new Map([['corbin', ['Knox', 'Laurel', 'Whitley']]]) },
    );
    const bereaMayor = aggregatedBerea
      .flatMap((e) => e.tallies)
      .find((t) => t.contestName === 'MAYOR City of Berea');
    expect(bereaMayor?.candidates.filter((c) => c.isWinner).map((c) => c.name)).toEqual([
      'Bruce Fraley',
    ]);

    // Second-layout Knox County recap for Corbin + Whitley + Laurel (Laurel never names Corbin):
    // Corbin publishes as soon as Laurel's sheet is read, summing Knox + Whitley.
    const knoxSecondLayoutPdf = await syntheticKyPdf([
      [
        { x: 36, y: 560, text: 'Election Summary Report' },
        { x: 36, y: 544, text: 'Official Results - 2026 General Election' },
        { x: 36, y: 528, text: '11/03/2026 Knox County, KY' },
        { x: 36, y: 496, text: 'MAYOR City of Corbin' },
        { x: 36, y: 482, text: 'Vote For 1' },
        { x: 36, y: 468, text: 'TOTAL VOTE % Election Day Absentee' },
        { x: 36, y: 454, text: 'Corbin Winner 410 68.33% 310 100' },
        { x: 36, y: 440, text: 'Corbin Runnerup 190 31.67% 140 50' },
        { x: 36, y: 426, text: 'Total Votes Cast 600 100.00% 450 150' },
      ],
    ]);
    const knoxStored = {
      date: electionDate,
      objectKey: 'datasets/ky-sbe-results-20261103/2026-11-25/recap-knox.pdf',
      url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Knox.pdf',
      sha256: 'd'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-11-25T12:00:00.000Z',
    };
    const knoxSecondTallies = (await SOURCE.parseStored?.(knoxStored, knoxSecondLayoutPdf)) ?? [];
    expect(knoxSecondTallies).toHaveLength(1);
    expect(knoxSecondTallies[0]?.contestName).toBe('MAYOR City of Corbin');

    const whitleyCorbinTallies = parseKyRecapLines(
      [
        [
          'OFFICIAL RECAPITULATION - WHITLEY COUNTY, KENTUCKY',
          'GENERAL ELECTION HELD ON NOVEMBER 3, 2026',
          'MAYOR City of Corbin (Vote for 1)',
          'Corbin Winner 900',
          'Corbin Runnerup 1,000',
        ],
      ],
      { date: electionDate, county: 'Whitley' },
    ).tallies;
    const laurelOnlyLondonTallies = parseKyRecapLines(
      [
        [
          'Summary Results Report OFFICIAL RESULTS',
          '2026 General Election',
          'November 3, 2026',
          'Laurel County, Kentucky',
          'MAYOR City of London',
          'Vote For 1',
          'London Mayor 1,500 100.00%',
          'Total Votes Cast 1,500 100.00%',
        ],
      ],
      { date: electionDate, county: 'Laurel' },
    ).tallies;
    const whitleyStored = {
      date: electionDate,
      objectKey: 'datasets/ky-sbe-results-20261103/2026-11-25/recap-whitley.pdf',
      url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Whitley.pdf',
      sha256: 'e'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-11-25T12:00:00.000Z',
    };
    const laurelStored = {
      date: electionDate,
      objectKey: 'datasets/ky-sbe-results-20261103/2026-11-25/recap-laurel.pdf',
      url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Laurel.pdf',
      sha256: 'f'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-11-25T12:00:00.000Z',
    };

    const expectedCorbin = new Map([['corbin', ['Knox', 'Laurel', 'Whitley']]]);
    const withoutLaurel = aggregateKyDateExports(
      [
        { stored: whitleyStored, tallies: whitleyCorbinTallies, certifiedStated: true },
        { stored: knoxStored, tallies: knoxSecondTallies, certifiedStated: true },
      ],
      { expectedCountiesByCity: expectedCorbin },
    );
    expect(
      withoutLaurel.flatMap((e) => e.tallies).some((t) => t.contestName === 'MAYOR City of Corbin'),
    ).toBe(false);

    const withLaurel = aggregateKyDateExports(
      [
        { stored: whitleyStored, tallies: whitleyCorbinTallies, certifiedStated: true },
        { stored: knoxStored, tallies: knoxSecondTallies, certifiedStated: true },
        { stored: laurelStored, tallies: laurelOnlyLondonTallies, certifiedStated: true },
      ],
      { expectedCountiesByCity: expectedCorbin },
    );
    const mergedCorbinMayor = withLaurel
      .flatMap((e) => e.tallies)
      .find((t) => t.contestName === 'MAYOR City of Corbin');
    // Whitley (900 vs 1,000) + Knox (410 vs 190) = 1,310 vs 1,190 -> Corbin Winner wins!
    expect(mergedCorbinMayor?.candidates.filter((c) => c.isWinner).map((c) => c.name)).toEqual([
      'Corbin Winner',
    ]);
    expect(mergedCorbinMayor?.candidates.find((c) => c.name === 'Corbin Winner')?.votes).toBe(1310);

    // Second-layout sheets that are wrong-date, unofficial, or primary must still be refused.
    expect(
      parseKyRecapLines(
        [
          [
            'Summary Results Report OFFICIAL RESULTS',
            '2022 General Election',
            'November 8, 2022',
            'Madison County, Kentucky',
            'MAYOR City of Berea',
            'Vote For 1',
            'Old Mayor 3,000 100.00%',
          ],
        ],
        { date: electionDate, county: 'Madison' },
      ),
    ).toEqual({ official: false, tallies: [] });
    expect(
      parseKyRecapLines(
        [
          [
            'Summary Results Report UNOFFICIAL RESULTS',
            '2026 General Election',
            'November 3, 2026',
            'Madison County, Kentucky',
            'MAYOR City of Berea',
            'Vote For 1',
            'Early Leader 1,000 100.00%',
          ],
        ],
        { date: electionDate, county: 'Madison' },
      ),
    ).toEqual({ official: false, tallies: [] });
    expect(
      parseKyRecapLines(
        [
          [
            'Summary Results Report OFFICIAL RESULTS',
            '2026 Primary Election',
            'May 19, 2026',
            'Madison County, Kentucky',
            'COUNTY SHERIFF',
            'Vote For 1',
            'Primary Candidate 1,000 100.00%',
          ],
        ],
        { date: electionDate, county: 'Madison' },
      ),
    ).toEqual({ official: false, tallies: [] });
  });

  it('parses an Adair County official recap sheet with multi-line date, per-mode percentages, and turnout lines into 14 county winners', async () => {
    const electionDate = '2026-11-03';
    const adairSheetLines: readonly (readonly string[])[] = [
      [
        'COMMONWEALTH OF KENTUCKY',
        'OFFICIAL RECAPITULATION SHEET',
        'GENERAL ELECTION HELD ON',
        'ADAIR COUNTY, KENTUCKY',
        'TUESDAY, NOVEMBER 3, 2026',
        '6,420 of 13,210 registered voters = 48.60%',
        '12 of 12 = 100.00%',
        '6,420 ballots cast',
        'COUNTY JUDGE/EXECUTIVE (Vote for 1)',
        'Absentee % Early % Election Day % Total %',
        'Judge Runnerup DEM 320 58.18% 640 41.03% 1,190 28.00% 2,150 33.81%',
        'Judge Winner REP 230 41.82% 920 58.97% 3,060 72.00% 4,210 66.19%',
        'Total Votes Cast 550 100.00% 1,560 100.00% 4,250 100.00% 6,360 100.00%',
        'Adair County 6,420 ballots cast',
        'COUNTY CLERK (Vote for 1)',
        'Clerk Runnerup DEM 310 55.36% 620 40.00% 1,270 30.24% 2,200 34.87%',
        'Clerk Winner REP 250 44.64% 930 60.00% 2,930 69.76% 4,110 65.13%',
        'Total Votes Cast 560 100.00% 1,550 100.00% 4,200 100.00% 6,310 100.00%',
        'COUNTY ATTORNEY (Vote for 1)',
        'Attorney Winner REP 480 100.00% 1,410 100.00% 3,890 100.00% 5,780 100.00%',
        'SHERIFF (Vote for 1)',
        '12 of 12 = 100.00%',
        'Sheriff Runnerup DEM 290 52.73% 580 38.67% 1,230 28.94% 2,100 33.33%',
        'Sheriff Winner REP 260 47.27% 920 61.33% 3,020 71.06% 4,200 66.67%',
        'JAILER (Vote for 1)',
        'Jailer Winner REP 470 100.00% 1,390 100.00% 3,820 100.00% 5,680 100.00%',
        'CORONER (Vote for 1)',
        'Coroner Winner REP 460 100.00% 1,380 100.00% 3,790 100.00% 5,630 100.00%',
        'PROPERTY VALUATION ADMINISTRATOR (Vote for 1)',
        'PVA Runnerup DEM 305 55.45% 600 39.47% 1,245 29.71% 2,150 34.35%',
        'PVA Winner REP 245 44.55% 920 60.53% 2,945 70.29% 4,110 65.65%',
      ],
      [
        'MAGISTRATE DISTRICT 1 (Vote for 1)',
        '752 of 1,580 registered voters = 47.59%',
        '752 ballots cast',
        'Magistrate One Runnerup DEM 55 55.00% 95 38.00% 110 27.50% 260 34.67%',
        'Magistrate One Winner REP 45 45.00% 155 62.00% 290 72.50% 490 65.33%',
        'MAGISTRATE DISTRICT 2 (Vote for 1)',
        'Magistrate Two Winner REP 90 100.00% 210 100.00% 480 100.00% 780 100.00%',
        'MAGISTRATE DISTRICT 3 (Vote for 1)',
        'Magistrate Three Runnerup DEM 62 56.36% 110 40.74% 128 29.09% 300 36.59%',
        'Magistrate Three Winner REP 48 43.64% 160 59.26% 312 70.91% 520 63.41%',
        'MAGISTRATE DISTRICT 4 (Vote for 1)',
        'Magistrate Four Winner REP 85 100.00% 205 100.00% 495 100.00% 785 100.00%',
        'MAGISTRATE DISTRICT 5 (Vote for 1)',
        'Magistrate Five Winner REP 88 100.00% 198 100.00% 474 100.00% 760 100.00%',
        'MAGISTRATE DISTRICT 6 (Vote for 1)',
        'Magistrate Six Runnerup DEM 58 53.70% 102 38.93% 140 31.11% 300 36.59%',
        'Magistrate Six Winner REP 50 46.30% 160 61.07% 310 68.89% 520 63.41%',
        'MAGISTRATE DISTRICT 7 (Vote for 1)',
        'Magistrate Seven Winner REP 92 100.00% 215 100.00% 513 100.00% 820 100.00%',
      ],
    ];

    expect(extractKyRecapDate(adairSheetLines[0]?.join('\n') ?? '')).toBe(electionDate);

    const parsed = parseKyRecapLines(adairSheetLines, { date: electionDate, county: 'Adair' });
    expect(parsed.official).toBe(true);
    expect(parsed.tallies).toHaveLength(14);
    expect(
      parsed.tallies.every((t) =>
        t.candidates.every((c) => !/ballots cast|registered voters|of \d+ =/iu.test(c.name)),
      ),
    ).toBe(true);

    const adairPdf = await syntheticKyPdf(
      adairSheetLines.map((page) => page.map((text, idx) => ({ x: 36, y: 580 - idx * 14, text }))),
    );
    const bucket = createMemoryBucket();
    const key = exportKey(SOURCE, electionDate, '2026-11-25', 'recap-adair.pdf');
    const written = await bucket.putBytes(key, adairPdf, 'application/pdf');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Adair.pdf',
        fetched_at: '2026-11-25T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const adairOffices = [
      {
        slug: 'ky-adair-county-judge-executive',
        title: 'Adair County Judge/Executive',
        officeTypeId: 'county-executive',
        jurisdictionKey: 'census:21001',
        districtKey: 'census:21001',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-adair-county-clerk',
        title: 'Adair County Clerk',
        officeTypeId: 'county-clerk',
        jurisdictionKey: 'census:21001',
        districtKey: 'census:21001',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-adair-county-attorney',
        title: 'Adair County Attorney',
        officeTypeId: 'district-attorney',
        jurisdictionKey: 'census:21001',
        districtKey: 'census:21001',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-adair-county-sheriff',
        title: 'Adair County Sheriff',
        officeTypeId: 'sheriff',
        jurisdictionKey: 'census:21001',
        districtKey: 'census:21001',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-adair-county-jailer',
        title: 'Adair County Jailer',
        officeTypeId: 'county-row-other',
        jurisdictionKey: 'census:21001',
        districtKey: 'census:21001',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-adair-county-coroner',
        title: 'Adair County Coroner',
        officeTypeId: 'county-row-other',
        jurisdictionKey: 'census:21001',
        districtKey: 'census:21001',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-adair-county-pva',
        title: 'Adair County Property Valuation Administrator',
        officeTypeId: 'county-assessor',
        jurisdictionKey: 'census:21001',
        districtKey: 'census:21001',
        seats: 1,
        placeholder: false,
      },
      ...[1, 2, 3, 4, 5, 6, 7].map((d) => ({
        slug: `ky-adair-county-magistrate-${String(d)}`,
        title: `Adair County Magistrate, District ${String(d)}`,
        officeTypeId: 'county-commission',
        jurisdictionKey: 'census:21001',
        districtKey: `parent_fallback:census:21001:district-${String(d)}`,
        seats: 1,
        placeholder: false,
      })),
    ] as const;

    const parseContext: ParseContext = {
      state: 'KY',
      today: '2026-12-10',
      checkedAt: '2026-12-10T00:00:00Z',
      jurisdictions: [
        { key: 'census:21001', kind: 'county', name: 'Adair County', parentKey: 'state:KY' },
      ],
      districts: [],
      offices: adairOffices,
      elections: adairOffices.map((o) => ({
        key: `${o.slug}|${electionDate}|general|`,
        officeSlug: o.slug,
        date: electionDate,
        kind: 'general' as const,
        party: null,
      })),
      tracks: [],
      officeholders: [],
    };
    const certificationByElectionKey = new Map(
      parseContext.elections.map((e) => [e.key, '2026-11-20'] as const),
    );
    const env: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'error',
      PIPELINE_RUN_ID: 'fixture-run',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const ctx = createRunContext({
      env,
      now: new Date('2026-12-10T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captureLogger().log,
    });

    const result = await runStateResults(ctx, 'KY', {
      parseContext,
      inventory: {
        rules: [],
        units: [
          {
            key: 'census:21001',
            kind: 'county',
            name: 'Adair County',
            folded: 'adair county',
            active: true,
            countyGeoids: ['21001'],
          },
        ],
        offices: [],
      },
      certificationByElectionKey,
    });

    expect(result.rows).toHaveLength(14);
    const winnersByOffice = new Map(
      result.rows.map((r) => [
        r.office_key,
        {
          winner: r.candidates?.find((c) => c.winner)?.name ?? null,
          votes: r.winner_votes,
        },
      ]),
    );
    expect([...winnersByOffice.entries()].sort(([a], [b]) => a.localeCompare(b))).toEqual([
      ['ky-adair-county-attorney', { winner: 'Attorney Winner', votes: 5780 }],
      ['ky-adair-county-clerk', { winner: 'Clerk Winner', votes: 4110 }],
      ['ky-adair-county-coroner', { winner: 'Coroner Winner', votes: 5630 }],
      ['ky-adair-county-jailer', { winner: 'Jailer Winner', votes: 5680 }],
      ['ky-adair-county-judge-executive', { winner: 'Judge Winner', votes: 4210 }],
      ['ky-adair-county-magistrate-1', { winner: 'Magistrate One Winner', votes: 490 }],
      ['ky-adair-county-magistrate-2', { winner: 'Magistrate Two Winner', votes: 780 }],
      ['ky-adair-county-magistrate-3', { winner: 'Magistrate Three Winner', votes: 520 }],
      ['ky-adair-county-magistrate-4', { winner: 'Magistrate Four Winner', votes: 785 }],
      ['ky-adair-county-magistrate-5', { winner: 'Magistrate Five Winner', votes: 760 }],
      ['ky-adair-county-magistrate-6', { winner: 'Magistrate Six Winner', votes: 520 }],
      ['ky-adair-county-magistrate-7', { winner: 'Magistrate Seven Winner', votes: 820 }],
      ['ky-adair-county-pva', { winner: 'PVA Winner', votes: 4110 }],
      ['ky-adair-county-sheriff', { winner: 'Sheriff Winner', votes: 4200 }],
    ]);
  });

  it('ignores filtered-search no-results banners so Campbell County produces no winner for coroner', async () => {
    const electionDate = '2026-11-03';
    const campbellLines: readonly (readonly string[])[] = [
      [
        'COMMONWEALTH OF KENTUCKY',
        'OFFICIAL RECAPITULATION SHEET',
        'GENERAL ELECTION HELD ON',
        'CAMPBELL COUNTY, KENTUCKY',
        'TUESDAY, NOVEMBER 3, 2026',
        '41250 of 72100 registered voters = 57.21%',
        '41250 ballots cast',
        'COUNTY CLERK (Vote for 1)',
        'Absentee % Early % Election Day % Total %',
        'Campbell Clerk Runnerup DEM 2,100 56.76% 4,900 44.55% 9,800 37.69% 16,800 41.28%',
        'Campbell Clerk Winner REP 1,600 43.24% 6,100 55.45% 16,200 62.31% 23,900 58.72%',
        'Total Votes Cast 3,700 100.00% 11,000 100.00% 26,000 100.00% 40,700 100.00%',
        'CORONER (Vote for 1)',
        'Your filtered search found no results. 1',
        'Your filtered search found no results.',
        'Total Votes Cast 0 0.00%',
        'SHERIFF (Vote for 1)',
        'Campbell Sheriff Winner REP 2,800 100.00% 8,900 100.00% 21,400 100.00% 33,100 100.00%',
      ],
    ];

    const parsed = parseKyRecapLines(campbellLines, { date: electionDate, county: 'Campbell' });
    expect(parsed.official).toBe(true);
    expect(parsed.tallies.find((t) => /coroner/iu.test(t.contestName))).toBeUndefined();
    expect(
      parsed.tallies.every((t) =>
        t.candidates.every((c) => !/filtered search found no results/iu.test(c.name)),
      ),
    ).toBe(true);

    const campbellPdf = await syntheticKyPdf(
      campbellLines.map((page) => page.map((text, idx) => ({ x: 36, y: 580 - idx * 14, text }))),
    );
    const bucket = createMemoryBucket();
    const key = exportKey(SOURCE, electionDate, '2026-11-25', 'recap-campbell.pdf');
    const written = await bucket.putBytes(key, campbellPdf, 'application/pdf');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Campbell.pdf',
        fetched_at: '2026-11-25T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const campbellOffices = [
      {
        slug: 'ky-campbell-county-clerk',
        title: 'Campbell County Clerk',
        officeTypeId: 'county-clerk',
        jurisdictionKey: 'census:21037',
        districtKey: 'census:21037',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-campbell-county-coroner',
        title: 'Campbell County Coroner',
        officeTypeId: 'county-row-other',
        jurisdictionKey: 'census:21037',
        districtKey: 'census:21037',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-campbell-county-sheriff',
        title: 'Campbell County Sheriff',
        officeTypeId: 'sheriff',
        jurisdictionKey: 'census:21037',
        districtKey: 'census:21037',
        seats: 1,
        placeholder: false,
      },
    ] as const;

    const parseContext: ParseContext = {
      state: 'KY',
      today: '2026-12-10',
      checkedAt: '2026-12-10T00:00:00Z',
      jurisdictions: [
        { key: 'census:21037', kind: 'county', name: 'Campbell County', parentKey: 'state:KY' },
      ],
      districts: [],
      offices: campbellOffices,
      elections: campbellOffices.map((o) => ({
        key: `${o.slug}|${electionDate}|general|`,
        officeSlug: o.slug,
        date: electionDate,
        kind: 'general' as const,
        party: null,
      })),
      tracks: [],
      officeholders: [],
    };
    const certificationByElectionKey = new Map(
      parseContext.elections.map((e) => [e.key, '2026-11-20'] as const),
    );
    const env: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'error',
      PIPELINE_RUN_ID: 'fixture-run',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const ctx = createRunContext({
      env,
      now: new Date('2026-12-10T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captureLogger().log,
    });

    const result = await runStateResults(ctx, 'KY', {
      parseContext,
      inventory: {
        rules: [],
        units: [
          {
            key: 'census:21037',
            kind: 'county',
            name: 'Campbell County',
            folded: 'campbell county',
            active: true,
            countyGeoids: ['21037'],
          },
        ],
        offices: [],
      },
      certificationByElectionKey,
    });

    expect(result.rows.find((r) => r.office_key === 'ky-campbell-county-coroner')).toBeUndefined();
    expect(
      result.rows.map((r) => [r.office_key, r.candidates?.find((c) => c.winner)?.name]).sort(),
    ).toEqual([
      ['ky-campbell-county-clerk', 'Campbell Clerk Winner'],
      ['ky-campbell-county-sheriff', 'Campbell Sheriff Winner'],
    ]);
  });

  it('aggregates precinct-by-precinct school board sheets across 2024 and 2026 for Allen, Mercer, Harlan, Carter, Metcalfe, and Ohio counties and preserves unexpired-term boundaries', () => {
    expect(SOURCE.backfillListedDates).toBe(true);

    // Multi-precinct sheet (simulating 62-226 page precinct reports) for Carter, Metcalfe, and Ohio
    // plus Allen, Mercer (+ Burgin Independent), and Harlan (+ Harlan Independent).
    const makePrecinctSheet = (
      county: string,
      dateLine: string,
      contestsByPrecinct: readonly (readonly {
        readonly precinct: string;
        readonly heading: string;
        readonly voteFor: number;
        readonly rows: readonly string[];
      }[])[],
    ) => {
      const pages: string[][] = [];
      for (const pageItems of contestsByPrecinct) {
        const lines = [
          'COMMONWEALTH OF KENTUCKY',
          `OFFICIAL RECAPITULATION - ${county.toUpperCase()} COUNTY, KENTUCKY`,
          `GENERAL ELECTION HELD ON ${dateLine}`,
        ];
        for (const item of pageItems) {
          lines.push(item.precinct);
          lines.push(item.heading);
          lines.push(`Vote For ${String(item.voteFor)}`);
          lines.push(...item.rows);
          lines.push('Total Votes Cast 100');
        }
        pages.push(lines);
      }
      return pages;
    };

    // Carter County 2024 (Divisions 1, 2, 3) repeated across two precincts with precinct code headers
    const carter2024 = parseKyRecapLines(
      makePrecinctSheet('Carter', 'TUESDAY, NOVEMBER 5, 2024', [
        [
          {
            precinct: 'A101 - GRAYSON NORTH',
            heading: 'MEMBER BOARD of EDUCATION 1st Educational District',
            voteFor: 1,
            rows: ['Carter One Winner 120 80 200', 'Carter One Runnerup 90 60 150'],
          },
          {
            precinct: 'A102 - GRAYSON SOUTH',
            heading: 'MEMBER BOARD of EDUCATION 2nd Educational District',
            voteFor: 1,
            rows: ['Carter Two Winner 140 60 200'],
          },
          {
            precinct: 'A103 - OLIVE HILL',
            heading: 'MEMBER BOARD of EDUCATION 3rd Educational District',
            voteFor: 1,
            rows: ['Carter Three Winner 180 70 250'],
          },
        ],
        [
          {
            precinct: 'B101 - EAST CARTER',
            heading: 'MEMBER BOARD OF EDUCATION - 1st Educational District',
            voteFor: 1,
            rows: ['Carter One Winner 110 40 150', 'Carter One Runnerup 100 30 130'],
          },
        ],
      ]),
      { date: '2024-11-05', county: 'Carter' },
    );
    expect(carter2024.official).toBe(true);
    const carterDiv1 = carter2024.tallies.find((t) =>
      /1st Educational District/iu.test(t.contestName),
    );
    expect(carterDiv1?.candidates).toEqual([
      { name: 'Carter One Runnerup', partyText: null, votes: 280, writeIn: false },
      { name: 'Carter One Winner', partyText: null, votes: 350, writeIn: false },
    ]);

    // Carter County 2026 (Divisions 4 & 5) completes all 5 seats across 2024 + 2026.
    const carter2026 = parseKyRecapLines(
      makePrecinctSheet('Carter', 'TUESDAY, NOVEMBER 3, 2026', [
        [
          {
            precinct: 'PCT 201',
            heading: 'MEMBER BOARD of EDUCATION 4th Educational District',
            voteFor: 1,
            rows: ['Carter Four Winner 210 90 300'],
          },
          {
            precinct: 'PCT 202',
            heading: 'MEMBER BOARD of EDUCATION 5th Educational District',
            voteFor: 1,
            rows: ['Carter Five Winner 190 110 300'],
          },
        ],
      ]),
      { date: '2026-11-03', county: 'Carter' },
    );
    expect(carter2024.tallies.length + carter2026.tallies.length).toBe(5);

    // Metcalfe and Ohio Counties: 2024 + 2026 sheets together cover all 5 divisions each.
    const metcalfe2024 = parseKyRecapLines(
      makePrecinctSheet('Metcalfe', 'TUESDAY, NOVEMBER 5, 2024', [
        [
          {
            precinct: 'A101 - EDMONTON',
            heading: 'MEMBER BOARD of EDUCATION 1st Educational District',
            voteFor: 1,
            rows: ['Metcalfe One 300'],
          },
          {
            precinct: 'A102 - SUMMER SHADE',
            heading: 'MEMBER BOARD of EDUCATION 3rd Educational District',
            voteFor: 1,
            rows: ['Metcalfe Three 280'],
          },
        ],
      ]),
      { date: '2024-11-05', county: 'Metcalfe' },
    );
    const metcalfe2026 = parseKyRecapLines(
      makePrecinctSheet('Metcalfe', 'TUESDAY, NOVEMBER 3, 2026', [
        [
          {
            precinct: 'A101 - EDMONTON',
            heading: 'MEMBER BOARD of EDUCATION 2nd Educational District',
            voteFor: 1,
            rows: ['Metcalfe Two 310'],
          },
          {
            precinct: 'A103 - SULPHUR WELL',
            heading: 'MEMBER BOARD of EDUCATION 4th Educational District',
            voteFor: 1,
            rows: ['Metcalfe Four 275'],
          },
          {
            precinct: 'A104 - WISDOM',
            heading: 'MEMBER BOARD of EDUCATION 5th Educational District',
            voteFor: 1,
            rows: ['Metcalfe Five 260'],
          },
        ],
      ]),
      { date: '2026-11-03', county: 'Metcalfe' },
    );
    expect(metcalfe2024.tallies.length + metcalfe2026.tallies.length).toBe(5);

    const ohio2024 = parseKyRecapLines(
      makePrecinctSheet('Ohio', 'TUESDAY, NOVEMBER 5, 2024', [
        [
          {
            precinct: 'B101 - HARTFORD',
            heading: 'MEMBER BOARD of EDUCATION 1st Educational District',
            voteFor: 1,
            rows: ['Ohio One 410'],
          },
          {
            precinct: 'B102 - BEAVER DAM',
            heading: 'MEMBER BOARD of EDUCATION 4th Educational District',
            voteFor: 1,
            rows: ['Ohio Four 390'],
          },
        ],
      ]),
      { date: '2024-11-05', county: 'Ohio' },
    );
    const ohio2026 = parseKyRecapLines(
      makePrecinctSheet('Ohio', 'TUESDAY, NOVEMBER 3, 2026', [
        [
          {
            precinct: 'B101 - HARTFORD',
            heading: 'MEMBER BOARD of EDUCATION 2nd Educational District',
            voteFor: 1,
            rows: ['Ohio Two 420'],
          },
          {
            precinct: 'B103 - FORDSVILLE',
            heading: 'MEMBER BOARD of EDUCATION 3rd Educational District',
            voteFor: 1,
            rows: ['Ohio Three 380'],
          },
          {
            precinct: 'B104 - CENTERTON',
            heading: 'MEMBER BOARD of EDUCATION 5th Educational District',
            voteFor: 1,
            rows: ['Ohio Five 360'],
          },
        ],
      ]),
      { date: '2026-11-03', county: 'Ohio' },
    );
    expect(ohio2024.tallies.length + ohio2026.tallies.length).toBe(5);

    // Allen, Mercer (+ Burgin Independent), Harlan (+ Harlan Independent): 25 school seats total.
    const allen2024 = parseKyRecapLines(
      makePrecinctSheet('Allen', 'TUESDAY, NOVEMBER 5, 2024', [
        [
          {
            precinct: 'A101 - SCOTTSVILLE',
            heading: 'MEMBER BOARD of EDUCATION 1st Educational District',
            voteFor: 1,
            rows: ['Allen One 510'],
          },
          {
            precinct: 'A102 - HALFWAY',
            heading: 'MEMBER BOARD of EDUCATION 2nd Educational District',
            voteFor: 1,
            rows: ['Allen Two 490'],
          },
          {
            precinct: 'A103 - ADOLPHUS',
            heading: 'MEMBER BOARD of EDUCATION 3rd Educational District',
            voteFor: 1,
            rows: ['Allen Three 470'],
          },
        ],
      ]),
      { date: '2024-11-05', county: 'Allen' },
    );
    const allen2026 = parseKyRecapLines(
      makePrecinctSheet('Allen', 'TUESDAY, NOVEMBER 3, 2026', [
        [
          {
            precinct: 'A104 - HOLLAND',
            heading: 'MEMBER BOARD of EDUCATION 4th Educational District',
            voteFor: 1,
            rows: ['Allen Four 530'],
          },
          {
            precinct: 'A105 - GAINESVILLE',
            heading: 'MEMBER BOARD of EDUCATION 5th Educational District',
            voteFor: 1,
            rows: ['Allen Five 520'],
          },
        ],
      ]),
      { date: '2026-11-03', county: 'Allen' },
    );

    const mercer2024 = parseKyRecapLines(
      makePrecinctSheet('Mercer', 'TUESDAY, NOVEMBER 5, 2024', [
        [
          {
            precinct: 'A101 - HARRODSBURG',
            heading: 'MEMBER BOARD of EDUCATION 1st Educational District',
            voteFor: 1,
            rows: ['Mercer One 410'],
          },
          {
            precinct: 'A102 - SALVISA',
            heading: 'MEMBER BOARD of EDUCATION 2nd Educational District',
            voteFor: 1,
            rows: ['Mercer Two 390'],
          },
          {
            precinct: 'A103 - BURGIN',
            heading: 'MEMBER BOARD OF EDUCATION BURGIN INDEPENDENT',
            voteFor: 2,
            rows: ['Burgin A 310', 'Burgin B 290', 'Burgin Runner 120'],
          },
        ],
      ]),
      { date: '2024-11-05', county: 'Mercer' },
    );
    const mercer2026 = parseKyRecapLines(
      makePrecinctSheet('Mercer', 'TUESDAY, NOVEMBER 3, 2026', [
        [
          {
            precinct: 'A104 - CORNISHVILLE',
            heading: 'MEMBER BOARD of EDUCATION 3rd Educational District',
            voteFor: 1,
            rows: ['Mercer Three 405'],
          },
          {
            precinct: 'A105 - MCLEAN',
            heading: 'MEMBER BOARD of EDUCATION 4th Educational District',
            voteFor: 1,
            rows: ['Mercer Four 395'],
          },
          {
            precinct: 'A106 - ROSE HILL',
            heading: 'MEMBER BOARD of EDUCATION 5th Educational District',
            voteFor: 1,
            rows: ['Mercer Five 385'],
          },
          {
            precinct: 'A103 - BURGIN',
            heading: 'MEMBER BOARD OF EDUCATION BURGIN INDEPENDENT',
            voteFor: 3,
            rows: ['Burgin C 340', 'Burgin D 320', 'Burgin E 300', 'Burgin RunnerTwo 95'],
          },
        ],
      ]),
      { date: '2026-11-03', county: 'Mercer' },
    );

    const harlan2024 = parseKyRecapLines(
      makePrecinctSheet('Harlan', 'TUESDAY, NOVEMBER 5, 2024', [
        [
          {
            precinct: 'C101 - HARLAN',
            heading: 'MEMBER BOARD of EDUCATION 1st Educational District',
            voteFor: 1,
            rows: ['Harlan One 420'],
          },
          {
            precinct: 'C102 - EVARTS',
            heading: 'MEMBER BOARD of EDUCATION 2nd Educational District',
            voteFor: 1,
            rows: ['Harlan Two 410'],
          },
          {
            precinct: 'C101 - HARLAN',
            heading: 'MEMBER BOARD OF EDUCATION HARLAN INDEPENDENT',
            voteFor: 2,
            rows: ['Harlan Ind A 350', 'Harlan Ind B 330'],
          },
        ],
      ]),
      { date: '2024-11-05', county: 'Harlan' },
    );
    const harlan2026 = parseKyRecapLines(
      makePrecinctSheet('Harlan', 'TUESDAY, NOVEMBER 3, 2026', [
        [
          {
            precinct: 'C103 - CUMBERLAND',
            heading: 'MEMBER BOARD of EDUCATION 3rd Educational District',
            voteFor: 1,
            rows: ['Harlan Three 430'],
          },
          {
            precinct: 'C104 - LOYALL',
            heading: 'MEMBER BOARD of EDUCATION 4th Educational District',
            voteFor: 1,
            rows: ['Harlan Four 415'],
          },
          {
            precinct: 'C105 - BENHAM',
            heading: 'MEMBER BOARD of EDUCATION 5th Educational District',
            voteFor: 1,
            rows: ['Harlan Five 400'],
          },
          {
            precinct: 'C101 - HARLAN',
            heading: 'MEMBER BOARD OF EDUCATION HARLAN INDEPENDENT',
            voteFor: 3,
            rows: ['Harlan Ind C 370', 'Harlan Ind D 360', 'Harlan Ind E 340'],
          },
          {
            precinct: 'C101 - HARLAN',
            heading: 'MEMBER BOARD OF EDUCATION HARLAN INDEPENDENT (UNEXPIRED TERM)',
            voteFor: 1,
            rows: ['Harlan Ind Unexpired 325', 'Harlan Ind Runner 110'],
          },
        ],
      ]),
      { date: '2026-11-03', county: 'Harlan' },
    );

    // Join 2024 + 2026 at-large boards: Burgin Independent (3 + 2 = 5) and Harlan Independent (with unexpired boundary).
    const burgin2024Tally = mercer2024.tallies.find((t) => /BURGIN/iu.test(t.contestName));
    const burgin2026Tally = mercer2026.tallies.find((t) => /BURGIN/iu.test(t.contestName));
    if (burgin2024Tally === undefined || burgin2026Tally === undefined) {
      throw new Error('expected Burgin Independent tallies');
    }
    const burginJoined = joinKyAtLargeSchoolBoardTallies([
      { electionDate: '2024-11-05', tally: burgin2024Tally },
      { electionDate: '2026-11-03', tally: burgin2026Tally },
    ]);
    expect(burginJoined).toHaveLength(5);
    expect(burginJoined.map((m) => [m.name, m.termStart, m.termEnd, m.unexpired])).toEqual([
      ['Burgin C', '2027-01-04', '2031-01-05', false],
      ['Burgin D', '2027-01-04', '2031-01-05', false],
      ['Burgin E', '2027-01-04', '2031-01-05', false],
      ['Burgin A', '2025-01-06', '2028-12-31', false],
      ['Burgin B', '2025-01-06', '2028-12-31', false],
    ]);

    // Unexpired term on Harlan Independent ends with the old 2024 term (`2028-12-31`), NOT 2031!
    const harlanInd2024 = harlan2024.tallies.find((t) =>
      /HARLAN INDEPENDENT/iu.test(t.contestName),
    );
    const harlanInd2026Reg = harlan2026.tallies.find(
      (t) => /HARLAN INDEPENDENT/iu.test(t.contestName) && !/UNEXPIRED/iu.test(t.contestName),
    );
    const harlanInd2026Unexp = harlan2026.tallies.find((t) => /UNEXPIRED/iu.test(t.contestName));
    if (
      harlanInd2024 === undefined ||
      harlanInd2026Reg === undefined ||
      harlanInd2026Unexp === undefined
    ) {
      throw new Error('expected Harlan Independent tallies');
    }

    const harlanJoined = joinKyAtLargeSchoolBoardTallies([
      { electionDate: '2026-11-03', tally: harlanInd2026Reg },
      { electionDate: '2026-11-03', tally: harlanInd2026Unexp },
      { electionDate: '2024-11-05', tally: harlanInd2024 },
    ]);
    expect(harlanJoined).toHaveLength(5);
    const unexpiredMember = harlanJoined.find((m) => m.name === 'Harlan Ind Unexpired');
    expect(unexpiredMember).toEqual({
      name: 'Harlan Ind Unexpired',
      votes: 325,
      writeIn: false,
      electionDate: '2026-11-03',
      unexpired: true,
      termStart: '2027-01-04',
      termEnd: '2028-12-31',
    });

    // Verify Allen (5) + Mercer (5 + 5) + Harlan (5 + 5) = 25 school seats placed across 2024 + 2026,
    // and unexpired contest resolves as `special` rather than colliding with `general`.
    const parseContext: ParseContext = {
      state: 'KY',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00Z',
      jurisdictions: [
        {
          key: 'census:210201',
          kind: 'school_district',
          name: 'Allen County School District',
          parentKey: null,
        },
        {
          key: 'census:210202',
          kind: 'school_district',
          name: 'Mercer County School District',
          parentKey: null,
        },
        {
          key: 'census:210203',
          kind: 'school_district',
          name: 'Burgin Independent School District',
          parentKey: null,
        },
        {
          key: 'census:210204',
          kind: 'school_district',
          name: 'Harlan County School District',
          parentKey: null,
        },
        {
          key: 'census:210205',
          kind: 'school_district',
          name: 'Harlan Independent School District',
          parentKey: null,
        },
      ],
      districts: [],
      offices: [
        ...(
          [
            ['allen', 'Allen County School District', 'census:210201'],
            ['mercer', 'Mercer County School District', 'census:210202'],
            ['harlan', 'Harlan County School District', 'census:210204'],
          ] as const
        ).flatMap(([prefix, name, key]) =>
          [1, 2, 3, 4, 5].map((div) => ({
            slug: `ky-${prefix}-sb-${String(div)}`,
            title: `${name} Board of Education Member, Division ${String(div)}`,
            jurisdictionKey: key,
            districtKey: `parent_fallback:${key}:division-${String(div)}`,
            officeTypeId: 'school-board',
            seats: 1,
            placeholder: false,
          })),
        ),
        {
          slug: 'ky-burgin-ind-sb',
          title: 'Burgin Independent School District Board of Education',
          jurisdictionKey: 'census:210203',
          districtKey: 'census:210203',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ky-harlan-ind-sb',
          title: 'Harlan Independent School District Board of Education',
          jurisdictionKey: 'census:210205',
          districtKey: 'census:210205',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: 'ky-harlan-ind-sb|2026-11-03|general|',
          officeSlug: 'ky-harlan-ind-sb',
          date: '2026-11-03',
          kind: 'general',
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };

    const resolvedReg = resolveResultContest(
      'KY',
      harlanInd2026Reg,
      '2026-11-03',
      'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Harlan.pdf',
      parseContext,
      SOURCE,
    );
    const resolvedUnexp = resolveResultContest(
      'KY',
      harlanInd2026Unexp,
      '2026-11-03',
      'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Harlan.pdf',
      parseContext,
      SOURCE,
    );
    expect(resolvedReg).toEqual({
      officeSlug: 'ky-harlan-ind-sb',
      kind: 'general',
      party: null,
      electionKey: 'ky-harlan-ind-sb|2026-11-03|general|',
    });
    expect(resolvedUnexp).toEqual({
      officeSlug: 'ky-harlan-ind-sb',
      kind: 'special',
      party: null,
      electionKey: null,
      seatKey: 'short-term',
    });

    // Count placed seats across Allen (5) + Mercer (5 + 5) + Harlan (5 + 5) = 25 seats.
    const allTallies: readonly {
      readonly date: string;
      readonly tally: (typeof allen2024.tallies)[number];
    }[] = [
      ...allen2024.tallies.map((tally) => ({ date: '2024-11-05', tally })),
      ...allen2026.tallies.map((tally) => ({ date: '2026-11-03', tally })),
      ...mercer2024.tallies.map((tally) => ({ date: '2024-11-05', tally })),
      ...mercer2026.tallies.map((tally) => ({ date: '2026-11-03', tally })),
      ...harlan2024.tallies.map((tally) => ({ date: '2024-11-05', tally })),
      ...harlan2026.tallies
        .filter((t) => !/UNEXPIRED/iu.test(t.contestName))
        .map((tally) => ({ date: '2026-11-03', tally })),
    ];
    let placedSeats = 0;
    for (const { date, tally } of allTallies) {
      const resolved = resolveResultContest(
        'KY',
        tally,
        date,
        `https://elect.ky.gov/results/2020-2029/${date.slice(0, 4)}ElectionReports/GeneralRecaps/${tally.jurisdictionText ?? 'County'}.pdf`,
        parseContext,
        SOURCE,
      );
      expect(resolved, tally.contestName).not.toBeNull();
      placedSeats += tally.magnitude ?? 1;
    }
    expect(placedSeats).toBe(25);
  });
});

describe('ky-wkyt-results', () => {
  const FIXTURE_HTML = readFileSync(
    join(import.meta.dirname, '../__fixtures__/state-results-1/ky/wkyt-election-results.html'),
    'utf8',
  );

  it('registers as an unofficial export source backed by data/sources.yaml', async () => {
    expect(UNOFFICIAL_SOURCE).toMatchObject({
      id: 'ky-wkyt-results',
      state: 'KY',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      unofficial: true,
    });
    const entry = (await loadSources()).find((s) => s.id === 'ky-wkyt-results');
    expect(entry).toMatchObject({ state: 'KY', results_host: true });
    expect(entry?.hosts).toContain('www.wkyt.com');
  });

  it('parses the downloaded WKYT 2026 fixture for Breathitt, Rowan, and Magoffin, omits Morehead council size, and holds close recounts', () => {
    const parsed = parseKyWkytHtml(FIXTURE_HTML, { date: '2026-11-03' });
    expect(parsed.electionDate).toBe('2026-11-03');
    expect(parsed.electionLabel).toBe('2026 General Election');
    // Excludes statewide U.S. Senate and Jackson County; keeps all 14 Breathitt/Rowan/Magoffin contests.
    expect(parsed.tallies).toHaveLength(14);
    expect(parsed.tallies.some((t) => /U\.S\. Senate/iu.test(t.contestName))).toBe(false);
    expect(parsed.tallies.some((t) => /Jackson County/iu.test(t.contestName))).toBe(false);

    const byName = new Map(parsed.tallies.map((t) => [t.contestName, t]));

    // Jackson City Council prints `Open Seats: 6`
    expect(byName.get('City Council - Jackson')).toMatchObject({
      jurisdictionText: 'Breathitt',
      magnitude: 6,
    });
    expect(byName.get('City Council - Jackson')?.holdWinner).toBeUndefined();
    expect(byName.get('City Council - Jackson')?.candidates).toHaveLength(9);

    // Morehead City Council does NOT print Open Seats on the page -> magnitude stays null (never guessed)
    expect(byName.get('City Council - Morehead')).toMatchObject({
      jurisdictionText: 'Rowan',
      magnitude: null,
    });
    expect(byName.get('City Council - Morehead')?.holdWinner).toBeUndefined();
    expect(byName.get('City Council - Morehead')?.candidates).toHaveLength(7);

    // Razor-thin recount races MUST be held until certified
    expect(byName.get('Mayor - Morehead')).toMatchObject({
      jurisdictionText: 'Rowan',
      magnitude: 1,
      holdWinner: true,
    });
    expect(byName.get('Magoffin County Coroner')).toMatchObject({
      jurisdictionText: 'Magoffin',
      magnitude: 1,
      holdWinner: true,
    });

    // Clear races remain unheld with normalized party labels
    expect(byName.get('Breathitt County Judge-Executive')).toMatchObject({
      jurisdictionText: 'Breathitt',
      magnitude: 1,
      candidates: [
        { name: 'Hargis Epperson', partyText: 'DEM', votes: 2356, writeIn: false },
        { name: 'Tim Spencer', partyText: 'REP', votes: 1287, writeIn: false },
      ],
    });
    expect(byName.get('Breathitt County Judge-Executive')?.holdWinner).toBeUndefined();
    expect(byName.get('Rowan County Clerk')).toMatchObject({
      jurisdictionText: 'Rowan',
      magnitude: 1,
      candidates: [
        { name: 'Brian Mason', partyText: 'DEM', votes: 3998, writeIn: false },
        { name: 'Kristi Smith Bailey', partyText: 'REP', votes: 2555, writeIn: false },
      ],
    });
    expect(byName.get('Rowan County Clerk')?.holdWinner).toBeUndefined();

    // Wrong election date returns no tallies; incomplete reporting holds winners
    expect(parseKyWkytHtml(FIXTURE_HTML, { date: '2024-11-05' }).tallies).toEqual([]);
    expect(
      shouldHoldUnofficialKyContest({
        candidates: [
          { votes: 500, writeIn: false },
          { votes: 100, writeIn: false },
        ],
        magnitude: 1,
        reportingPct: 85,
      }),
    ).toBe(true);
  });

  it('fetches, stores, marks rows uncertified, uses verified council size for Morehead, holds recounts, and lets official state recaps replace unofficial rows', async () => {
    const electionDate = '2026-11-03';
    const fixtureBytes = new TextEncoder().encode(FIXTURE_HTML);

    // Verify listDates and fetchDate against mocked tableContext
    const { ctx: fetchCtx } = tableContext({
      [KY_WKYT_RESULTS_URL]: fixtureBytes,
    });
    expect(await UNOFFICIAL_SOURCE.listDates(fetchCtx)).toEqual([electionDate]);
    const fetched = await UNOFFICIAL_SOURCE.fetchDate(fetchCtx, electionDate, null);
    expect(fetched).toMatchObject({ date: electionDate, url: KY_WKYT_RESULTS_URL });
    expect(await UNOFFICIAL_SOURCE.fetchDate(fetchCtx, '2024-11-05', null)).toBeNull();
    if (fetched === null) throw new Error('expected stored WKYT export');
    await expect(UNOFFICIAL_SOURCE.certifiedStored?.(fetched, fixtureBytes)).resolves.toBe(false);
    await expect(
      UNOFFICIAL_SOURCE.parse(new TextEncoder().encode('not html'), electionDate),
    ).rejects.toThrow(ResultsFormatError);

    // End-to-end runStateResults with both KY sources
    const bucket = createMemoryBucket();
    const wkytKey = exportKey(
      UNOFFICIAL_SOURCE,
      electionDate,
      '2026-12-27',
      `wkyt-${electionDate}.html`,
    );
    const writtenWkyt = await bucket.putBytes(wkytKey, fixtureBytes, 'text/html');
    await bucket.putJson(
      `${wkytKey}.json`,
      {
        url: KY_WKYT_RESULTS_URL,
        fetched_at: '2026-12-27T06:50:43.000Z',
        sha256: writtenWkyt.sha256,
        etag: null,
        last_modified: null,
        bytes: writtenWkyt.bytes,
      },
      ExportSidecarSchema,
    );

    const offices = [
      {
        slug: 'ky-breathitt-county-judge-executive',
        title: 'Breathitt County Judge/Executive',
        officeTypeId: 'county-executive',
        jurisdictionKey: 'census:21025',
        districtKey: 'census:21025',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-breathitt-county-coroner',
        title: 'Breathitt County Coroner',
        officeTypeId: 'county-row-other',
        jurisdictionKey: 'census:21025',
        districtKey: 'census:21025',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-jackson-city-mayor',
        title: 'Jackson city Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'census:165805',
        districtKey: 'census:165805',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-jackson-city-city-legislative-body',
        title: 'Jackson city City Legislative Body',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:165805',
        districtKey: 'census:165805',
        seats: 6,
        placeholder: false,
      },
      {
        slug: 'ky-rowan-county-clerk',
        title: 'Rowan County Clerk',
        officeTypeId: 'county-clerk',
        jurisdictionKey: 'census:21205',
        districtKey: 'census:21205',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-morehead-city-mayor',
        title: 'Morehead city Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'census:208179',
        districtKey: 'census:208179',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-morehead-city-city-legislative-body',
        title: 'Morehead city City Legislative Body',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:208179',
        districtKey: 'census:208179',
        seats: 6,
        placeholder: false,
      },
      {
        slug: 'ky-magoffin-county-judge-executive',
        title: 'Magoffin County Judge/Executive',
        officeTypeId: 'county-executive',
        jurisdictionKey: 'census:21153',
        districtKey: 'census:21153',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-magoffin-county-clerk',
        title: 'Magoffin County Clerk',
        officeTypeId: 'county-clerk',
        jurisdictionKey: 'census:21153',
        districtKey: 'census:21153',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-magoffin-county-sheriff',
        title: 'Magoffin County Sheriff',
        officeTypeId: 'sheriff',
        jurisdictionKey: 'census:21153',
        districtKey: 'census:21153',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-magoffin-county-jailer',
        title: 'Magoffin County Jailer',
        officeTypeId: 'county-row-other',
        jurisdictionKey: 'census:21153',
        districtKey: 'census:21153',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-magoffin-county-coroner',
        title: 'Magoffin County Coroner',
        officeTypeId: 'county-row-other',
        jurisdictionKey: 'census:21153',
        districtKey: 'census:21153',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-salyersville-city-mayor',
        title: 'Salyersville city Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'census:165938',
        districtKey: 'census:165938',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-salyersville-city-city-legislative-body',
        title: 'Salyersville city City Legislative Body',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:165938',
        districtKey: 'census:165938',
        seats: 6,
        placeholder: false,
      },
    ] as const;

    const parseContext: ParseContext = {
      state: 'KY',
      today: '2026-12-27',
      checkedAt: '2026-12-27T00:00:00Z',
      jurisdictions: [
        { key: 'census:21025', kind: 'county', name: 'Breathitt County', parentKey: 'state:KY' },
        { key: 'census:21205', kind: 'county', name: 'Rowan County', parentKey: 'state:KY' },
        { key: 'census:21153', kind: 'county', name: 'Magoffin County', parentKey: 'state:KY' },
        { key: 'census:165805', kind: 'city', name: 'Jackson city', parentKey: 'state:KY' },
        { key: 'census:208179', kind: 'city', name: 'Morehead city', parentKey: 'state:KY' },
        { key: 'census:165938', kind: 'city', name: 'Salyersville city', parentKey: 'state:KY' },
      ],
      districts: [],
      offices,
      elections: offices.map((o) => ({
        key: `${o.slug}|${electionDate}|general|`,
        officeSlug: o.slug,
        date: electionDate,
        kind: 'general' as const,
        party: null,
      })),
      tracks: [],
      officeholders: [],
    };
    const certificationByElectionKey = new Map(
      parseContext.elections.map((e) => [e.key, '2026-11-20'] as const),
    );
    const inventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'census:21025',
          kind: 'county',
          name: 'Breathitt County',
          folded: 'breathitt county',
          active: true,
          countyGeoids: ['21025'],
        },
        {
          key: 'census:21205',
          kind: 'county',
          name: 'Rowan County',
          folded: 'rowan county',
          active: true,
          countyGeoids: ['21205'],
        },
        {
          key: 'census:21153',
          kind: 'county',
          name: 'Magoffin County',
          folded: 'magoffin county',
          active: true,
          countyGeoids: ['21153'],
        },
        {
          key: 'census:165805',
          kind: 'city',
          name: 'Jackson city',
          folded: 'jackson city',
          active: true,
          countyGeoids: ['21025'],
        },
        {
          key: 'census:208179',
          kind: 'city',
          name: 'Morehead city',
          folded: 'morehead city',
          active: true,
          countyGeoids: ['21205'],
        },
        {
          key: 'census:165938',
          kind: 'city',
          name: 'Salyersville city',
          folded: 'salyersville city',
          active: true,
          countyGeoids: ['21153'],
        },
      ],
      offices: [],
    };
    const env: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'error',
      PIPELINE_RUN_ID: 'fixture-run',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const makeCtx = () =>
      createRunContext({
        env,
        now: new Date('2026-12-27T12:00:00.000Z'),
        bucket,
        fetcher: NO_FETCHER,
        log: captureLogger().log,
      });

    // 1. Before official county recaps arrive: all 14 rows emit with certified: false,
    //    27 winners seated, and Morehead Mayor + Magoffin Coroner held (no winners).
    const unofficialRun = await runStateResults(makeCtx(), 'KY', {
      parseContext,
      inventory,
      certificationByElectionKey,
    });
    expect(unofficialRun.rows).toHaveLength(14);
    expect(unofficialRun.rows.every((r) => !r.certified)).toBe(true);

    const byOffice = new Map(unofficialRun.rows.map((r) => [r.office_key, r]));
    const totalWinners = unofficialRun.rows.reduce(
      (sum, row) => sum + (row.candidates?.filter((c) => c.winner).length ?? 0),
      0,
    );
    expect(totalWinners).toBe(27);

    // Held recount races: zero winners, winner_votes null
    for (const heldSlug of ['ky-morehead-city-mayor', 'ky-magoffin-county-coroner']) {
      const held = byOffice.get(heldSlug);
      expect(held?.certified).toBe(false);
      expect(held?.winner_votes).toBeNull();
      expect(held?.candidates?.some((c) => c.winner)).toBe(false);
    }

    // Jackson Mayor & Council (6 winners)
    expect(
      byOffice
        .get('ky-jackson-city-mayor')
        ?.candidates?.filter((c) => c.winner)
        .map((c) => c.name),
    ).toEqual(['Ken Spicer']);
    expect(
      byOffice
        .get('ky-jackson-city-city-legislative-body')
        ?.candidates?.filter((c) => c.winner)
        .map((c) => c.name),
    ).toEqual([
      'Debra Henson Miller',
      'Tommy Noble',
      'Jarrod Morgan',
      'Steve McIntosh',
      'Kenneth Patrick',
      'Jeff Clair',
    ]);

    // Morehead City Council (6 winners via verified office seat count fallback)
    expect(
      byOffice
        .get('ky-morehead-city-city-legislative-body')
        ?.candidates?.filter((c) => c.winner)
        .map((c) => c.name),
    ).toEqual([
      'Michael Kash',
      'Dean Hardin',
      'Mickey Reffitt',
      'Rodney Hitch',
      'Darrell Littleton',
      'Billy "BG" Poe',
    ]);

    // 2. When the official certified Rowan County recap arrives in ky-sbe-results, its certified
    //    rows automatically replace the unofficial rows (including certifying Morehead Mayor)
    //    while Breathitt and Magoffin remain unofficial until their state recaps publish.
    const rowanRecapPdf = await syntheticKyPdf([
      [
        { x: 36, y: 560, text: 'OFFICIAL RECAPITULATION - ROWAN COUNTY, KENTUCKY' },
        { x: 36, y: 544, text: 'GENERAL ELECTION HELD ON NOVEMBER 3, 2026' },
        { x: 36, y: 510, text: 'COUNTY CLERK (Vote for 1)' },
        { x: 36, y: 492, text: 'Brian Mason DEM 3,998' },
        { x: 36, y: 478, text: 'Kristi Smith Bailey REP 2,555' },
        { x: 36, y: 450, text: 'MAYOR City of Morehead (Vote for 1)' },
        { x: 36, y: 432, text: 'Jim Tom Trent 571' },
        { x: 36, y: 418, text: 'Write-In: Edna Schack 570' },
        { x: 36, y: 404, text: 'Tony Netherly 25' },
      ],
    ]);
    const rowanKey = exportKey(SOURCE, electionDate, '2026-12-27', 'recap-rowan.pdf');
    const writtenRowan = await bucket.putBytes(rowanKey, rowanRecapPdf, 'application/pdf');
    await bucket.putJson(
      `${rowanKey}.json`,
      {
        url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Rowan.pdf',
        fetched_at: '2026-12-27T11:00:00.000Z',
        sha256: writtenRowan.sha256,
        etag: null,
        last_modified: null,
        bytes: writtenRowan.bytes,
      },
      ExportSidecarSchema,
    );

    const replacedRun = await runStateResults(makeCtx(), 'KY', {
      parseContext,
      inventory,
      certificationByElectionKey,
    });
    const replacedByOffice = new Map(replacedRun.rows.map((r) => [r.office_key, r]));

    // Certified Rowan County recap replaced unofficial Rowan Clerk and certified Morehead Mayor
    const moreheadMayor = replacedByOffice.get('ky-morehead-city-mayor');
    expect(moreheadMayor?.certified).toBe(true);
    expect(moreheadMayor?.source_url).toContain('elect.ky.gov');
    expect(moreheadMayor?.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Jim Tom Trent',
    ]);
    expect(replacedByOffice.get('ky-rowan-county-clerk')?.certified).toBe(true);

    // Uncertified Breathitt & Magoffin rows remain unofficial (and Magoffin Coroner stays held)
    expect(replacedByOffice.get('ky-jackson-city-mayor')?.certified).toBe(false);
    expect(replacedByOffice.get('ky-magoffin-county-coroner')?.winner_votes).toBeNull();
  });

  it('annotates no-candidate Kentucky seats with statutory appointing authority without inventing holders', () => {
    expect(kyNoCandidateAnnotation('CONSTABLE 2ND DISTRICT', 1)).toEqual({
      status: 'not_known_yet',
      vacantSeats: 1,
      appointingAuthority: 'County Judge/Executive',
      citation: 'KRS 63.220',
      note: 'not known yet; appointed by the county judge/executive under KRS 63.220',
    });
    expect(kyNoCandidateAnnotation('COUNTY SURVEYOR', 1)).toMatchObject({
      status: 'not_known_yet',
      vacantSeats: 1,
      appointingAuthority: 'County Judge/Executive',
      citation: 'KRS 63.220',
    });
    expect(kyNoCandidateAnnotation('MAGISTRATE DISTRICT 4', 1)).toMatchObject({
      status: 'not_known_yet',
      vacantSeats: 1,
      appointingAuthority: 'Governor',
      citation: 'KRS 63.220',
    });
    expect(kyNoCandidateAnnotation('CITY COUNCIL - CAVE CITY', 3)).toMatchObject({
      status: 'not_known_yet',
      vacantSeats: 3,
      appointingAuthority: 'City Legislative Body (or Governor after 30 days)',
      citation: 'KRS 83A.040',
    });

    const parsed = parseKyRecapLines([
      [
        'LEE COUNTY, KENTUCKY',
        'OFFICIAL RESULTS',
        'GENERAL ELECTION HELD ON NOVEMBER 3, 2026',
        'COUNTY SURVEYOR',
        'Vote For 1',
        'NO CANDIDATES FILED',
        'Total Votes 0',
        'CONSTABLE DISTRICT 3',
        'Vote For 1',
        'Total Votes 0',
        'CITY COUNCIL - BEATTYVILLE',
        'Vote For 6',
        'Alex Holloway 240 200 40',
        'Casey Mercer 215 180 35',
        'Jordan Alder 190 160 30',
        'Total Votes 645',
      ],
    ]);
    expect(parsed.official).toBe(true);

    const surveyor = parsed.tallies.find((t) => t.contestName === 'COUNTY SURVEYOR');
    expect(surveyor?.candidates).toEqual([]);
    expect(surveyor?.holdWinner).toBe(true);
    expect(surveyor?.vacancyAnnotation).toMatchObject({
      status: 'not_known_yet',
      vacantSeats: 1,
      appointingAuthority: 'County Judge/Executive',
      citation: 'KRS 63.220',
    });

    const constable = parsed.tallies.find((t) => t.contestName === 'CONSTABLE DISTRICT 3');
    expect(constable?.candidates).toEqual([]);
    expect(constable?.holdWinner).toBe(true);
    expect(constable?.vacancyAnnotation?.citation).toBe('KRS 63.220');

    // Partially filled 6-seat council keeps its 3 real candidates, and annotateKyNoCandidateSeats
    // annotates the 3 open seats with statutory KRS 83A.040 authority without inventing holders.
    const annotatedParsed = annotateKyNoCandidateSeats(parsed.tallies);
    const council = annotatedParsed.find((t) => t.contestName === 'CITY COUNCIL - BEATTYVILLE');
    expect(council?.candidates).toHaveLength(3);
    expect(council?.holdWinner).toBeUndefined();
    expect(council?.vacancyAnnotation).toMatchObject({
      status: 'not_known_yet',
      vacantSeats: 3,
      citation: 'KRS 83A.040',
    });

    // Standalone helper annotates empty magistrate tallies without adding synthetic candidates.
    const annotated = annotateKyNoCandidateSeats([
      {
        contestName: 'MAGISTRATE DISTRICT 2',
        jurisdictionText: 'Lee',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [],
        writeInTotal: 0,
      },
    ]);
    expect(annotated[0]?.candidates).toEqual([]);
    expect(annotated[0]?.holdWinner).toBe(true);
    expect(annotated[0]?.vacancyAnnotation).toMatchObject({
      status: 'not_known_yet',
      vacantSeats: 1,
      appointingAuthority: 'Governor',
      citation: 'KRS 63.220',
    });
  });
});
