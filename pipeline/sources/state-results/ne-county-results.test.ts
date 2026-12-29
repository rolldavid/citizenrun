import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../filings/types.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { resultsDue } from '../../stages/s07-results-plan.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { tallyToResult } from './aggregate.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { dueElectionDates } from './due.ts';
import { STATE_RESULTS_SOURCES, runStateResults } from './index.ts';
import { parseNeText } from './ne.ts';
import {
  NE_COUNTY_GENERAL_DATES,
  NE_COUNTY_INDEX_COUNTIES,
  NE_COUNTY_INDEX_URL,
  NE_PRIMARY_SCAN_SLUGS,
  NE_SCAN_QUEUE_FILE,
  NE_SMALL_COUNTY_SCAN_SLUGS,
  buildNeHistoricalPdfLinks,
  classifyNeContestBallotStatus,
  cleanNeCanvassLines,
  isNeScannedCounty2026,
  loadNeScanQueue,
  neCountyOfficialPdfUrl,
  neCountyResults,
  neCountySlug,
  neCountyStoredFileName,
  neElectionDate,
  nePrimaryDay,
  normalizeNeCountyName,
  parseNeCountyHtmlSummary,
  parseNeCountyIndexHtml,
  parseNeCountyPdfSummary,
  parseNeCountyResultFile,
  resolveNeCounty,
} from './ne-county-results.ts';
import type { StoredExport } from './types.ts';

async function syntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 9, font });
    y -= 14;
  }
  return new Uint8Array(await doc.save());
}

const SYNTHETIC_INDEX_HTML = `<!doctype html>
<html>
<head><title>Nebraska County Election Results - 2026 General</title></head>
<body>
  <h1>2026 General Election County Results</h1>
  <table>
    <thead>
      <tr><th>County</th><th>Status</th><th>Results File</th><th>Updated</th></tr>
    </thead>
    <tbody>
      <tr>
        <td>Adams</td>
        <td>Official</td>
        <td><a href="/election_files/Adams/2026_General_official_results.pdf">2026 General Official PDF</a></td>
        <td>11/12/2026 3:45 PM</td>
      </tr>
      <tr>
        <td>Scotts Bluff</td>
        <td>Official</td>
        <td><a href="/election_files/ScottsBluff/2024_General_official_results.pdf">2024 General Official PDF</a></td>
        <td>11/18/2024 10:15 AM</td>
      </tr>
      <tr>
        <td>Knox</td>
        <td>Official</td>
        <td><a href="/election_files/Knox/2022_General_official_results.pdf">2022 General Official PDF</a></td>
        <td>11/21/2022 2:00 PM</td>
      </tr>
      <tr>
        <td>Hall</td>
        <td>Official</td>
        <td><a href="https://elections.hallcountyne.gov/results/GN26-Hall-Local%20Results.html">2026 General Official HTML</a></td>
        <td>11/14/2026 4:00 PM</td>
      </tr>
      <tr>
        <td>Garden</td>
        <td>Unofficial</td>
        <td><a href="/election_files/Garden/2026_General_unofficial_results.pdf">2026 Unofficial PDF</a></td>
        <td>11/04/2026 1:10 AM</td>
      </tr>
      <tr>
        <td>Kimball</td>
        <td>Preliminary</td>
        <td><a href="/election_files/Kimball/2026_General_results.pdf">Preliminary Results</a></td>
        <td>11/04/2026 12:30 AM</td>
      </tr>
      <tr>
        <td>Arthur</td>
        <td>Official</td>
        <td><a href="#">No file posted</a></td>
        <td></td>
      </tr>
      <tr>
        <td>Boone</td>
        <td>Official</td>
        <td><a href="/election_files/Boone/2020_General_official_results.pdf">2020 General Archive</a></td>
        <td>11/18/2020</td>
      </tr>
      <tr>
        <td>Boone</td>
        <td>Official</td>
        <td><a href="/election_files/Boone/2018_General_official_results.pdf">2018 General Archive</a></td>
        <td>11/18/2018</td>
      </tr>
      <tr>
        <td>External</td>
        <td>Official</td>
        <td><a href="https://untrusted.example.com/2026_General_official_results.pdf">External PDF</a></td>
        <td>11/12/2026</td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;

const SYNTHETIC_HALL_HTML = `<!doctype html>
<html>
<body>
  <h1>Hall County - Official Results - 2026 General Election</h1>

  <h3>County Commissioner District 1</h3>
  <p>Vote For 1</p>
  <table>
    <thead>
      <tr><th>Candidate</th><th>Party</th><th>Total Votes</th><th>Vote %</th></tr>
    </thead>
    <tbody>
      <tr><td>Jane Miller</td><td>REP</td><td>4,210</td><td>58.31%</td></tr>
      <tr><td>Carlos Diaz</td><td>DEM</td><td>2,980</td><td>41.27%</td></tr>
      <tr><td>Write-In Totals</td><td></td><td>30</td><td>0.42%</td></tr>
      <tr><td>Total Votes Cast</td><td></td><td>7,220</td><td>100.00%</td></tr>
      <tr><td>Overvotes</td><td></td><td>3</td><td></td></tr>
      <tr><td>Undervotes</td><td></td><td>110</td><td></td></tr>
      <tr><td>Contest Totals</td><td></td><td>7,333</td><td></td></tr>
    </tbody>
  </table>

  <h3>Village of Doniphan Board of Trustees (Vote for Three)</h3>
  <table>
    <thead>
      <tr><th>Candidate</th><th>Votes</th></tr>
    </thead>
    <tbody>
      <tr><td>Hannah Park</td><td>310</td></tr>
      <tr><td>Samuel Cruz</td><td>295</td></tr>
      <tr><td>Write-In: Nora Shaw</td><td>45</td></tr>
      <tr><td>Total Votes Cast</td><td>650</td></tr>
    </tbody>
  </table>

  <h3>County Assessor (Vote for 1)</h3>
  <table>
    <thead>
      <tr><th>Candidate</th><th>Total</th></tr>
    </thead>
    <tbody>
      <tr><td>REP Bad Total Row</td><td>1,000</td></tr>
      <tr><td>Total Votes Cast</td><td>1,500</td></tr>
    </tbody>
  </table>

  <h3>Dissolve Hall County Weed Control Board</h3>
  <table>
    <tbody>
      <tr><td>YES</td><td>5,200</td></tr>
      <tr><td>NO</td><td>9,400</td></tr>
      <tr><td>Total Votes Cast</td><td>14,600</td></tr>
    </tbody>
  </table>
</body>
</html>`;

describe('ne-county-results', () => {
  it('computes statutory NE election dates and normalizes county slugs', () => {
    expect(nePrimaryDay(2022)).toBe('2022-05-10');
    expect(nePrimaryDay(2024)).toBe('2024-05-14');
    expect(nePrimaryDay(2026)).toBe('2026-05-12');
    expect(neElectionDate(2026, 'general')).toBe('2026-11-03');
    expect(neElectionDate(2024, 'general')).toBe('2024-11-05');
    expect(neElectionDate(2022, 'general')).toBe('2022-11-08');
    expect(normalizeNeCountyName('Scotts Bluff')).toBe('Scotts Bluff County');
    expect(neCountySlug('Scotts Bluff County')).toBe('ScottsBluff');
  });

  it('discovers 2020-2026 official HTML and PDF links while skipping unofficial, blank, pre-2020, and off-host links', () => {
    const links = parseNeCountyIndexHtml(SYNTHETIC_INDEX_HTML, NE_COUNTY_INDEX_URL);
    expect(links).toEqual([
      {
        county: 'Adams County',
        countySlug: 'Adams',
        year: 2026,
        electionKind: 'general',
        electionDate: '2026-11-03',
        format: 'pdf',
        url: 'https://countyelectionresults.nebraska.gov/election_files/Adams/2026_General_official_results.pdf',
        status: 'official',
        updatedAt: '11/12/2026 3:45 PM',
      },
      {
        county: 'Hall County',
        countySlug: 'Hall',
        year: 2026,
        electionKind: 'general',
        electionDate: '2026-11-03',
        format: 'html',
        url: 'https://elections.hallcountyne.gov/results/GN26-Hall-Local%20Results.html',
        status: 'official',
        updatedAt: '11/14/2026 4:00 PM',
      },
      {
        county: 'Scotts Bluff County',
        countySlug: 'ScottsBluff',
        year: 2024,
        electionKind: 'general',
        electionDate: '2024-11-05',
        format: 'pdf',
        url: 'https://countyelectionresults.nebraska.gov/election_files/ScottsBluff/2024_General_official_results.pdf',
        status: 'official',
        updatedAt: '11/18/2024 10:15 AM',
      },
      {
        county: 'Knox County',
        countySlug: 'Knox',
        year: 2022,
        electionKind: 'general',
        electionDate: '2022-11-08',
        format: 'pdf',
        url: 'https://countyelectionresults.nebraska.gov/election_files/Knox/2022_General_official_results.pdf',
        status: 'official',
        updatedAt: '11/21/2022 2:00 PM',
      },
      {
        county: 'Boone County',
        countySlug: 'Boone',
        year: 2020,
        electionKind: 'general',
        electionDate: '2020-11-03',
        format: 'pdf',
        url: 'https://countyelectionresults.nebraska.gov/election_files/Boone/2020_General_official_results.pdf',
        status: 'official',
        updatedAt: '11/18/2020',
      },
    ]);
  });

  it('builds canonical 2020-2026 historical PDF URLs for discovered counties', () => {
    const links = buildNeHistoricalPdfLinks('Scotts Bluff', { includePrimary: true });
    expect(links).toHaveLength(8);
    expect(links[0]).toEqual({
      county: 'Scotts Bluff County',
      countySlug: 'ScottsBluff',
      year: 2020,
      electionKind: 'general',
      electionDate: '2020-11-03',
      format: 'pdf',
      url: 'https://countyelectionresults.nebraska.gov/election_files/ScottsBluff/2020_General_official_results.pdf',
      status: 'official',
      updatedAt: null,
    });
    expect(links[7]?.url).toBe(
      'https://countyelectionresults.nebraska.gov/election_files/ScottsBluff/2026_Primary_official_results.pdf',
    );
    expect(links[7]?.electionDate).toBe('2026-05-12');
  });

  it('parses Nebraska HTML summary tables, preserves REP/DEM party marks, skips ballot measures, and withholds arithmetic mismatches', () => {
    const parsed = parseNeCountyHtmlSummary(SYNTHETIC_HALL_HTML, { county: 'Hall' });
    expect(parsed.status).toBe('ok');
    expect(parsed.county).toBe('Hall County');
    expect(parsed.skippedBallotQuestions).toBe(1);
    expect(parsed.tallies).toHaveLength(2);
    expect(parsed.withheld).toHaveLength(1);
    expect(parsed.withheld[0]).toMatchObject({
      contestName: 'County Assessor',
      verification: 'withheld_arithmetic_mismatch',
      printedTotalVotes: 1500,
      computedTotalVotes: 1000,
      delta: -500,
    });

    const commissioner = parsed.tallies.find(
      (t) => t.contestName === 'County Commissioner District 1',
    );
    expect(commissioner).toEqual({
      contestName: 'County Commissioner District 1',
      jurisdictionText: 'Hall County',
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [
        { name: 'Carlos Diaz', partyText: 'DEM', votes: 2980, writeIn: false },
        { name: 'Jane Miller', partyText: 'REP', votes: 4210, writeIn: false },
      ],
      writeInTotal: 30,
    });

    const village = parsed.tallies.find((t) => t.contestName.includes('Village of Doniphan'));
    expect(village).toEqual({
      contestName: 'Village of Doniphan Board of Trustees',
      jurisdictionText: 'Hall County',
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 3,
      candidates: [
        { name: 'Hannah Park', partyText: null, votes: 310, writeIn: false },
        { name: 'Nora Shaw', partyText: null, votes: 45, writeIn: true },
        { name: 'Samuel Cruz', partyText: null, votes: 295, writeIn: false },
      ],
      writeInTotal: 0,
    });
  });

  it('skips unofficial and blank HTML pages cleanly', () => {
    const unofficial = parseNeCountyHtmlSummary(
      '<html><body><h1>UNOFFICIAL RESULTS</h1><table><tr><td>Jane Doe</td><td>100</td></tr></table></body></html>',
      { county: 'Garden' },
    );
    expect(unofficial.status).toBe('skipped_unofficial');
    expect(unofficial.tallies).toEqual([]);

    const blank = parseNeCountyHtmlSummary('   <html><body>   </body></html> ', {
      county: 'Arthur',
    });
    expect(blank.status).toBe('skipped_blank_file');
    expect(blank.tallies).toEqual([]);
  });

  it('hands PDF bytes off to county-canvass-pdf while skipping blank, scan-only, and unofficial PDFs', async () => {
    const officialPdf = await syntheticPdf([
      'Summary Results Report',
      'OFFICIAL RESULTS',
      '2026 General Election',
      'County Clerk',
      'Vote For 1',
      'TOTAL VOTE %',
      'REP Morgan Reed 2,300 62.16%',
      'DEM Jordan Bell 1,380 37.30%',
      'Write-In Totals 20 0.54%',
      'Total Votes Cast 3,700 100.00%',
    ]);
    const parsed = await parseNeCountyResultFile(officialPdf, 'pdf', { county: 'Lincoln' });
    expect(parsed.status).toBe('ok');
    expect(parsed.tallies).toEqual([
      {
        contestName: 'County Clerk',
        jurisdictionText: 'Lincoln County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Jordan Bell', partyText: 'DEM', votes: 1380, writeIn: false },
          { name: 'Morgan Reed', partyText: 'REP', votes: 2300, writeIn: false },
        ],
        writeInTotal: 20,
      },
    ]);

    const blankRes = await parseNeCountyPdfSummary(new Uint8Array(0), { county: 'Arthur' });
    expect(blankRes.status).toBe('skipped_blank_file');

    const scanOnlyPdf = await syntheticPdf([]);
    const scanRes = await parseNeCountyPdfSummary(scanOnlyPdf, { county: 'York' });
    expect(scanRes.status).toBe('skipped_scan_no_text');

    const unofficialPdf = await syntheticPdf([
      'UNOFFICIAL RESULTS',
      'County Sheriff',
      'Vote For 1',
      'REP Pat Lane 500 100.00%',
      'Total Votes Cast 500 100.00%',
    ]);
    const unofficialRes = await parseNeCountyPdfSummary(unofficialPdf, { county: 'Garden' });
    expect(unofficialRes.status).toBe('skipped_unofficial');
    expect(unofficialRes.tallies).toEqual([]);

    const corruptRes = await parseNeCountyPdfSummary(new TextEncoder().encode('not-a-pdf'), {
      county: 'Morrill',
    });
    expect(corruptRes.status).toBe('skipped_corrupt_pdf');
    expect(corruptRes.tallies).toEqual([]);
  });

  it('cleans Electionware headers, wrapped column headers, appended precinct reports, and Precinct Summary subheaders', async () => {
    const electionwarePdf = await syntheticPdf([
      'Summary Results Report Official Results',
      'NE Adams 261103 General Election_6110',
      'November 3, 2026 Adams County, Nebraska',
      'Commissioner District 1',
      'Vote For 1',
      'TOTAL Election Early Provision',
      'Day Voting al',
      'REP Morgan Reed 912 700 200 12',
      'Write-In Totals 34 30 4 0',
      'Not Assigned 34 30 4 0',
      'Total Votes Cast 946 730 204 12',
      'Election Summary - 11/17/2026 11:55 AM 2 of 20',
      'Report generated with Electionware Copyright (c) 2007-2020',
      'Summary Results Report Official Results',
      'NE Adams 261103 General Election_6110',
      'November 3, 2026 Adams County, Nebraska',
      'Ayr Village Board',
      'Vote For 3',
      'TOTAL Election Early Provision',
      'Day Voting al',
      'Casey Brooks 24 20 4 0',
      'Taylor Price 22 18 4 0',
      'Jordan Lane 17 15 2 0',
      'Write-In Totals 2 2 0 0',
      'Not Assigned 2 2 0 0',
      'Total Votes Cast 65 55 10 0',
      'Election Summary - 11/17/2026 11:55 AM 20 of 20',
      // Appended precinct-by-precinct report must be truncated so county totals are not doubled.
      'Summary Results Report Official Results',
      'NE Adams 261103 General Election_6110',
      'November 3, 2026 Adams County, Nebraska',
      'Commissioner District 1',
      'Vote For 1',
      'REP Morgan Reed 912 700 200 12',
      'Total Votes Cast 912 700 200 12',
      'Precinct Summary - 11/17/2026 11:58 AM 1 of 120',
    ]);

    const parsed = await parseNeCountyPdfSummary(electionwarePdf, { county: 'Adams' });
    expect(parsed.status).toBe('ok');
    expect(parsed.withheld).toEqual([]);
    expect(parsed.tallies.map((t) => t.contestName)).toEqual([
      'Ayr Village Board',
      'Commissioner District 1',
    ]);
    const comm = parsed.tallies.find((t) => t.contestName === 'Commissioner District 1');
    expect(comm?.candidates).toEqual([
      { name: 'Morgan Reed', partyText: 'REP', votes: 912, writeIn: false },
    ]);
    expect(comm?.writeInTotal).toBe(34);

    // Precinct Summary-only files strip the per-page precinct subheader line cleanly.
    const cleanedPrecinct = cleanNeCanvassLines([
      'Summary Results Report OFFICIAL RESULTS',
      'NE Saunders 261103 General Election_6110',
      'November 3, 2026 Saunders County, Nebraska',
      'Valparaiso',
      '669 574 95 0 67.17%',
      'Ashland Mayor',
      'Vote For 1',
      'Precinct Summary - 11/16/2026 11:56 AM Page 1 of 320',
    ]);
    expect(cleanedPrecinct).toEqual([
      'Summary Results Report OFFICIAL RESULTS',
      'Ashland Mayor',
      'Vote For 1',
      'Precinct Summary - 11/16/2026 11:56 AM Page 1 of 320',
    ]);
  });

  it('registers all 87 Nebraska index counties with valid FIPS, preserves spaces in URLs, and skips scans and unofficial counties cleanly', () => {
    expect(NE_COUNTY_INDEX_COUNTIES).toHaveLength(87);
    const fipsSet = new Set(NE_COUNTY_INDEX_COUNTIES.map((c) => c.countyFips));
    expect(fipsSet.size).toBe(87);
    for (const entry of NE_COUNTY_INDEX_COUNTIES) {
      expect(entry.countyFips).toMatch(/^31\d{3}$/u);
    }

    const boxButte = NE_COUNTY_INDEX_COUNTIES.find((c) => c.county === 'Box Butte County');
    expect(boxButte?.form2026).toBe('pdf_scan');
    if (boxButte === undefined) throw new Error('missing Box Butte entry');
    expect(neCountyOfficialPdfUrl(boxButte, 2024)).toBe(
      'https://countyelectionresults.nebraska.gov/election_files/Box%20Butte/2024_General_official_results.pdf',
    );

    const expected2026 = neCountyResults.expectedExportUrls?.('2026-11-03') ?? [];
    expect(expected2026.length).toBe(41);
    expect(expected2026.some((u) => u.includes('Garden') || u.includes('Kimball'))).toBe(false);
    expect(expected2026.some((u) => u.includes('Antelope') || u.includes('York'))).toBe(false);
    expect(expected2026.some((u) => u.includes('Grant') || u.includes('Banner'))).toBe(false);
    expect(expected2026.some((u) => u.includes('Red%20Willow'))).toBe(true);
    // Historical dates (2020-2024) return empty expectedExportUrls so normal 404s do not trigger
    // infinite weekly re-fetches, while NE_COUNTY_GENERAL_DATES lists all four general dates.
    expect(neCountyResults.expectedExportUrls?.('2020-11-03')).toEqual([]);
    expect(neCountyResults.expectedExportUrls?.('2022-11-08')).toEqual([]);
    expect(neCountyResults.expectedExportUrls?.('2024-11-05')).toEqual([]);
    expect(NE_COUNTY_GENERAL_DATES).toEqual([
      '2020-11-03',
      '2022-11-08',
      '2024-11-05',
      '2026-11-03',
    ]);
    expect(STATE_RESULTS_SOURCES.NE?.map((s) => s.id)).toEqual([
      'ne-sos-results',
      'ne-canvass-book',
      'ne-county-results',
      'county-archive-official',
    ]);
  });

  it('parses live table rows with adjacent <td> tags without losing Updated On timestamps', () => {
    const compactHtml = `<!doctype html><html><head><title>2026 General Election</title></head><body>
      <table><tr><td>County</td><td>Results</td><td>Updated On</td></tr>
      <tr><td>Adams</td><td><a href='election_files/Adams/2026_General_official_results.pdf'>Official Results</a></td><td>11/17/2026 11:13 AM</td></tr>
      <tr><td>Garden</td><td><a href='election_files/Garden/2026_General_unofficial_results.pdf'>Unofficial Results</a></td><td>11/3/2026 8:54 PM</td></tr>
      </table></body></html>`;
    const links = parseNeCountyIndexHtml(compactHtml, NE_COUNTY_INDEX_URL);
    expect(links).toEqual([
      {
        county: 'Adams County',
        countySlug: 'Adams',
        year: 2026,
        electionKind: 'general',
        electionDate: '2026-11-03',
        format: 'pdf',
        url: 'https://countyelectionresults.nebraska.gov/election_files/Adams/2026_General_official_results.pdf',
        status: 'official',
        updatedAt: '11/17/2026 11:13 AM',
      },
    ]);
  });

  it('never certifies unofficial, scan-only, or corrupt county files and resolves local contests strictly inside the reporting county', async () => {
    const adamsEntry = NE_COUNTY_INDEX_COUNTIES.find((c) => c.county === 'Adams County');
    const yorkEntry = NE_COUNTY_INDEX_COUNTIES.find((c) => c.county === 'York County');
    const gardenEntry = NE_COUNTY_INDEX_COUNTIES.find((c) => c.county === 'Garden County');
    if (adamsEntry === undefined || yorkEntry === undefined || gardenEntry === undefined) {
      throw new Error('missing expected county entries');
    }

    const adamsPdf = await syntheticPdf([
      'Summary Results Report Official Results',
      'NE Adams 261103 General Election_6110',
      'November 3, 2026 Adams County, Nebraska',
      'Governor/Lt. Governor',
      'Vote For 1',
      'TOTAL',
      'REP Pillen/Kelly 7,500',
      'DEM Walz/Steffen 3,200',
      'Total Votes Cast 10,700',
      'County Assessor',
      'Vote For 1',
      'TOTAL',
      'REP Avery Cole 8,414',
      'Write-In Totals 165',
      'Total Votes Cast 8,579',
      'Ayr Village Board',
      'Vote For 3',
      'TOTAL',
      'Morgan Reed 24',
      'Casey Brooks 22',
      'Jordan Lane 17',
      'Total Votes Cast 63',
    ]);
    const scanPdf = await syntheticPdf([]);
    const unofficialPdf = await syntheticPdf([
      'Summary Results Report UNOFFICIAL RESULTS',
      'County Sheriff',
      'Vote For 1',
      'TOTAL',
      'REP Pat Lane 500',
      'Total Votes Cast 500',
    ]);

    const mkStored = (
      entry: (typeof NE_COUNTY_INDEX_COUNTIES)[number],
      url = neCountyOfficialPdfUrl(entry, 2026),
    ): StoredExport => ({
      date: '2026-11-03',
      objectKey: `datasets/ne-county-results-20261103/2026-12-27/${neCountyStoredFileName(entry, '2026-11-03', 'pdf')}`,
      url,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-27T09:00:00.000Z',
    });

    const adamsStored = mkStored(adamsEntry);
    expect(await neCountyResults.certifiedStored?.(adamsStored, adamsPdf)).toBe(true);
    expect(await neCountyResults.certifiedStored?.(mkStored(yorkEntry), scanPdf)).toBe(false);
    expect(await neCountyResults.parseStored?.(mkStored(yorkEntry), scanPdf)).toEqual([]);
    expect(
      await neCountyResults.certifiedStored?.(
        mkStored(
          gardenEntry,
          'https://countyelectionresults.nebraska.gov/election_files/Garden/2026_General_unofficial_results.pdf',
        ),
        unofficialPdf,
      ),
    ).toBe(false);
    expect(await neCountyResults.certifiedStored?.(adamsStored, unofficialPdf)).toBe(false);

    const tallies = (await neCountyResults.parseStored?.(adamsStored, adamsPdf)) ?? [];
    const jurisdictions: ContestJurisdiction[] = [
      { key: 'state:NE', kind: 'state', name: 'Nebraska', parentKey: null },
      { key: 'census:31001', kind: 'county', name: 'Adams County', parentKey: null },
      { key: 'census:31001v', kind: 'city', name: 'Ayr village', parentKey: null },
      { key: 'census:31185', kind: 'county', name: 'York County', parentKey: null },
    ];
    const offices: ContestOffice[] = [
      {
        slug: 'ne-gov',
        title: 'Governor of Nebraska',
        jurisdictionKey: 'state:NE',
        districtKey: 'tiger:state:31',
        officeTypeId: 'governor',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ne-adams-assessor',
        title: 'Adams County Assessor',
        jurisdictionKey: 'census:31001',
        districtKey: 'census:31001',
        officeTypeId: 'county-assessor',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ne-ayr-village-board',
        title: 'Ayr Village Board of Trustees',
        jurisdictionKey: 'census:31001v',
        districtKey: 'census:31001v',
        officeTypeId: 'city-council',
        seats: 5,
        placeholder: false,
      },
      {
        slug: 'ne-york-assessor',
        title: 'York County Assessor',
        jurisdictionKey: 'census:31185',
        districtKey: 'census:31185',
        officeTypeId: 'county-assessor',
        seats: 1,
        placeholder: false,
      },
    ];
    const parse: ParseContext = {
      state: 'NE',
      today: '2026-12-27',
      checkedAt: '2026-12-27T00:00:00.000Z',
      jurisdictions,
      offices,
      districts: [],
      tracks: [],
      officeholders: [],
      elections: [],
    };
    const inventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'census:31001',
          kind: 'county',
          name: 'Adams County',
          folded: 'adams county',
          active: true,
          countyGeoids: ['31001'],
        },
        {
          key: 'census:31001v',
          kind: 'city',
          name: 'Ayr village',
          folded: 'ayr village',
          active: true,
          countyGeoids: ['31001'],
        },
        {
          key: 'census:31185',
          kind: 'county',
          name: 'York County',
          folded: 'york county',
          active: true,
          countyGeoids: ['31185'],
        },
      ],
      offices: [],
    };

    const placed = tallies
      .map((tally) =>
        resolveNeCounty(tally, '2026-11-03', adamsStored.url, parse, neCountyResults, inventory),
      )
      .filter((r) => r !== null);
    expect(placed.map((r) => r.officeSlug)).toEqual(['ne-ayr-village-board', 'ne-adams-assessor']);
  });

  it('daily canvass runs through the 120-day uncertified window (3 March) while a Monday weekly run takes over after 3 March when no file is stored', async () => {
    const planInput = (nowIso: string) =>
      resultsDue({
        now: new Date(nowIso),
        states: [
          {
            state: 'NE',
            zone: 'America/Chicago',
            electionDates: ['2026-11-03'],
            pollsCloseLocal: null,
            electionNightReads: false,
            certifiedSeen: new Map(),
          },
        ],
      });

    // 2 January 2027 (60 days past 3 Nov 2026) and 3 March 2027 (120 days): daily canvass fires.
    expect(planInput('2027-01-02T12:37:00.000Z')).toEqual([{ state: 'NE', mode: 'canvass' }]);
    expect(planInput('2027-03-03T12:37:00.000Z')).toEqual([{ state: 'NE', mode: 'canvass' }]);
    // 4 March 2027 (121 days past 3 Nov 2026, Thursday): daily canvass run has ended.
    expect(planInput('2027-03-04T12:37:00.000Z')).toEqual([]);
    // 8 March 2027 (Monday 11:37 UTC): weekly run fires.
    expect(planInput('2027-03-08T11:37:00.000Z')).toEqual([{ state: 'NE', mode: 'weekly' }]);

    // Uncertified window keeps 2026-11-03 due through 2027-03-03 (120 days) while no file is stored,
    // and drops it on 2027-03-04 (121 days).
    const uncertified = new Set(['2026-11-03']);
    expect(
      dueElectionDates({
        electionDates: ['2026-11-03'],
        now: new Date('2027-01-04T11:37:00.000Z'),
        zone: 'America/Chicago',
        uncertifiedDates: uncertified,
      }),
    ).toEqual(['2026-11-03']);
    expect(
      dueElectionDates({
        electionDates: ['2026-11-03'],
        now: new Date('2027-03-03T18:00:00.000Z'),
        zone: 'America/Chicago',
        uncertifiedDates: uncertified,
      }),
    ).toEqual(['2026-11-03']);
    expect(
      dueElectionDates({
        electionDates: ['2026-11-03'],
        now: new Date('2027-03-04T18:00:00.000Z'),
        zone: 'America/Chicago',
        uncertifiedDates: uncertified,
      }),
    ).toEqual([]);

    // End-to-end weekly run on 1 February 2027 with no stored file still fetches 2026-11-03 and
    // places Adams County contests cleanly via runStateResults.
    const adamsPdf = await syntheticPdf([
      'Summary Results Report Official Results',
      'NE Adams 261103 General Election_6110',
      'November 3, 2026 Adams County, Nebraska',
      'County Assessor',
      'Vote For 1',
      'TOTAL',
      'REP Avery Cole 8,414',
      'Write-In Totals 165',
      'Total Votes Cast 8,579',
    ]);
    const indexHtml = `<!doctype html><html><head><title>2026 General Election</title></head><body><table>
      <tr><td>Adams</td><td><a href='election_files/Adams/2026_General_official_results.pdf'>Official Results</a></td><td>11/17/2026 11:13 AM</td></tr>
      <tr><td>York</td><td><a href='election_files/York/2026_General_official_results.pdf'>Official Results</a></td><td>11/16/2026 11:19 AM</td></tr>
      <tr><td>Garden</td><td><a href='election_files/Garden/2026_General_unofficial_results.pdf'>Unofficial Results</a></td><td>11/3/2026 8:54 PM</td></tr>
      </table></body></html>`;

    const fetchedUrls: string[] = [];
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      async fetch(req) {
        fetchedUrls.push(req.url);
        if (req.url === NE_COUNTY_INDEX_URL) {
          const bytes = new TextEncoder().encode(indexHtml);
          const cacheKey = 'cache/raw/ne-county-index.html';
          await bucket.putBytes(cacheKey, bytes, 'text/html');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            bytes: bytes.byteLength,
            sha256: 'a'.repeat(64),
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            cacheKey,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      async download(req, key) {
        fetchedUrls.push(req.url);
        if (req.url.includes('/Adams/2026_General_official_results.pdf')) {
          await bucket.putBytes(key, adamsPdf, 'application/pdf');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/pdf',
            bytes: adamsPdf.byteLength,
            sha256: 'b'.repeat(64),
            etag: '"adams-2026"',
            lastModified: null,
            cacheKey: key,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      stream() {
        return Promise.reject(new Error('unexpected stream'));
      },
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
    const ctx = createRunContext({
      env,
      now: new Date('2027-02-01T11:37:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });
    const parseContext: ParseContext = {
      state: 'NE',
      today: '2027-02-01',
      checkedAt: '2027-02-01T00:00:00.000Z',
      jurisdictions: [
        { key: 'census:31001', kind: 'county', name: 'Adams County', parentKey: null },
      ],
      offices: [
        {
          slug: 'ne-adams-assessor',
          title: 'Adams County Assessor',
          jurisdictionKey: 'census:31001',
          districtKey: 'census:31001',
          officeTypeId: 'county-assessor',
          seats: 1,
          placeholder: false,
        },
      ],
      districts: [],
      tracks: [],
      officeholders: [],
      elections: [
        {
          key: 'ne-adams-assessor|2026-11-03|general|',
          officeSlug: 'ne-adams-assessor',
          date: '2026-11-03',
          kind: 'general',
          party: null,
        },
      ],
    };
    const outcome = await runStateResults(ctx, 'NE', {
      parseContext,
      certificationByElectionKey: new Map([
        ['ne-adams-assessor|2026-11-03|general|', '2026-12-01'],
      ]),
      inventory: {
        rules: [],
        units: [
          {
            key: 'census:31001',
            kind: 'county',
            name: 'Adams County',
            folded: 'adams county',
            active: true,
            countyGeoids: ['31001'],
          },
        ],
        offices: [],
      },
      sources: [neCountyResults],
    });

    expect(NE_COUNTY_GENERAL_DATES).toContain('2026-11-03');
    // Adams official PDF fetched; York scan and Garden unofficial never requested.
    expect(fetchedUrls.some((u) => u.includes('/Adams/2026_General_official_results.pdf'))).toBe(
      true,
    );
    expect(fetchedUrls.some((u) => u.includes('/York/2026_General_official_results.pdf'))).toBe(
      false,
    );
    expect(fetchedUrls.some((u) => u.includes('/Garden/2026_General_unofficial_results.pdf'))).toBe(
      false,
    );
    expect(outcome.rows).toHaveLength(1);
    expect(outcome.rows[0]).toMatchObject({
      office_key: 'ne-adams-assessor',
      election_date: '2026-11-03',
      kind: 'general',
      certified: true,
      total_votes: 8579,
      candidates: [{ name: 'Avery Cole', party: 'republican', votes: 8414, winner: true }],
    });
  });

  it('registers all 17 small-county scans on data/results/ne-scan-queue.yaml while excluding all 44 scans from text-only PDF fetching', async () => {
    const queue = await loadNeScanQueue();
    expect(NE_SCAN_QUEUE_FILE).toBe('results/ne-scan-queue.yaml');
    expect(queue).toHaveLength(44);
    expect(new Set(queue.map((entry) => entry.exclude_from_text_parser))).toEqual(new Set([true]));

    const primary = queue.filter((entry) => entry.batch === 'primary');
    const smallCounties = queue.filter((entry) => entry.batch === 'small_counties');
    const supplemental = queue.filter((entry) => entry.batch === 'supplemental');
    expect(primary).toHaveLength(26);
    expect(smallCounties).toHaveLength(17);
    expect(supplemental).toHaveLength(1);
    expect(smallCounties.map((entry) => entry.index_slug).sort()).toEqual(
      [...NE_SMALL_COUNTY_SCAN_SLUGS].sort(),
    );
    expect(primary.map((entry) => entry.index_slug).sort()).toEqual(
      [...NE_PRIMARY_SCAN_SLUGS].sort(),
    );

    // Grant County is a verified scan and Garden County remains unofficial on the scan queue.
    expect(smallCounties.find((entry) => entry.index_slug === 'Grant')).toMatchObject({
      county_fips: '31075',
      official_status: 'official',
    });
    expect(smallCounties.find((entry) => entry.index_slug === 'Garden')).toMatchObject({
      county_fips: '31069',
      official_status: 'unofficial',
      url: 'https://countyelectionresults.nebraska.gov/election_files/Garden/2026_General_unofficial_results.pdf',
    });

    const expected2026 = new Set(neCountyResults.expectedExportUrls?.('2026-11-03') ?? []);
    for (const entry of queue) {
      expect(isNeScannedCounty2026(entry.county_fips), entry.county).toBe(true);
      expect(expected2026.has(entry.url), entry.county).toBe(false);
    }
    expect(isNeScannedCounty2026('Adams County')).toBe(false);
  });

  it('distinguishes counted named write-in winners from unnamed write-ins and no-candidate-on-ballot contests end to end', async () => {
    const pdf = await syntheticPdf([
      'Summary Results Report Official Results',
      'NE Cedar 261103 General Election_6110',
      'November 3, 2026 Cedar County, Nebraska',
      'County Surveyor',
      'Vote For 1',
      'TOTAL',
      'Write-In Totals 47',
      'Write-In: Pat Reed 42',
      'Not Assigned 5',
      'Total Votes Cast 47',
      'Coleridge Village',
      'Vote For 2',
      'TOTAL',
      'Steve Slattery 93',
      'Write-In Totals 118',
      'Write-In: Patsy Harlan 53',
      'Write-In: Brent Hinspeter 38',
      'Write-In: Jessie Jackson 4',
      'Not Assigned 23',
      'Total Votes Cast 211',
      'St Helena Village',
      'Vote For 3',
      'TOTAL',
      'Write-In Totals 46',
      'Not Assigned 46',
      'Total Votes Cast 46',
      'Wynot Village',
      'Vote For 1',
      'TOTAL',
      'Write-In Totals 449',
      'Write-In: Josh Grummert 12',
      'Not Assigned 437',
      'Total Votes Cast 449',
      'Belden Village',
      'Vote For 2',
      'TOTAL',
      'No Candidate Filed 0',
      'Total Votes Cast 0',
    ]);

    const parsed = await parseNeCountyPdfSummary(pdf, { county: 'Cedar' });
    expect(parsed.status).toBe('ok');
    expect(parsed.withheld).toEqual([]);
    expect(parsed.tallies).toHaveLength(5);

    const byName = new Map(parsed.tallies.map((t) => [t.contestName, t] as const));
    const surveyor = byName.get('County Surveyor');
    const coleridge = byName.get('Coleridge Village');
    const stHelena = byName.get('St Helena Village');
    const wynot = byName.get('Wynot Village');
    const belden = byName.get('Belden Village');
    if (!surveyor || !coleridge || !stHelena || !wynot || !belden) {
      throw new Error('missing expected Nebraska contests');
    }

    // 1. Named write-in winner with 0 ballot candidates: Pat Reed (42) beats Not Assigned (5).
    expect(surveyor.magnitude).toBe(1);
    expect(surveyor.noBallotCandidate).toBe(true);
    expect(classifyNeContestBallotStatus(surveyor)).toEqual({
      disposition: 'named_writein_winner',
      seats: 1,
      ballotCandidateCount: 0,
      openSeatsAfterBallot: 1,
      countedWriteInWinners: [{ name: 'Pat Reed', votes: 42 }],
      unresolvedOpenSeats: 0,
      unnamedWriteInVotes: 5,
      noBallotCandidate: true,
    });

    // 2. Mixed 1 ballot candidate + 1 counted named write-in winner for 2 seats.
    expect(classifyNeContestBallotStatus(coleridge)).toEqual({
      disposition: 'named_writein_winner',
      seats: 2,
      ballotCandidateCount: 1,
      openSeatsAfterBallot: 1,
      countedWriteInWinners: [{ name: 'Patsy Harlan', votes: 53 }],
      unresolvedOpenSeats: 0,
      unnamedWriteInVotes: 23,
      noBallotCandidate: false,
    });

    // 3. Unnamed write-ins only (0 ballot candidates, magnitude preserved as 3!).
    expect(stHelena.magnitude).toBe(3);
    expect(stHelena.noBallotCandidate).toBe(true);
    expect(classifyNeContestBallotStatus(stHelena)).toEqual({
      disposition: 'unnamed_writein_only',
      seats: 3,
      ballotCandidateCount: 0,
      openSeatsAfterBallot: 3,
      countedWriteInWinners: [],
      unresolvedOpenSeats: 3,
      unnamedWriteInVotes: 46,
      noBallotCandidate: true,
    });

    // 4. Losing named write-in (12) beaten by Not Assigned (437): NEVER promoted as winner!
    expect(wynot.magnitude).toBe(1);
    expect(wynot.noBallotCandidate).toBe(true);
    expect(classifyNeContestBallotStatus(wynot)).toEqual({
      disposition: 'unnamed_writein_only',
      seats: 1,
      ballotCandidateCount: 0,
      openSeatsAfterBallot: 1,
      countedWriteInWinners: [],
      unresolvedOpenSeats: 1,
      unnamedWriteInVotes: 437,
      noBallotCandidate: true,
    });

    // 5. Explicit `No Candidate Filed`: never fabricates a candidate named "No Candidate Filed".
    expect(belden.magnitude).toBe(2);
    expect(belden.candidates).toEqual([]);
    expect(belden.noBallotCandidate).toBe(true);
    expect(classifyNeContestBallotStatus(belden)).toEqual({
      disposition: 'no_ballot_candidate',
      seats: 2,
      ballotCandidateCount: 0,
      openSeatsAfterBallot: 2,
      countedWriteInWinners: [],
      unresolvedOpenSeats: 2,
      unnamedWriteInVotes: 0,
      noBallotCandidate: true,
    });

    // Verify end-to-end resolution + tallyToResult emission through resolveResultContest.
    const parse: ParseContext = {
      state: 'NE',
      today: '2026-12-27',
      checkedAt: '2026-12-27T00:00:00.000Z',
      jurisdictions: [
        { key: 'census:31027', kind: 'county', name: 'Cedar County', parentKey: null },
        { key: 'census:31027c', kind: 'city', name: 'Coleridge village', parentKey: null },
        { key: 'census:31027s', kind: 'city', name: 'St. Helena village', parentKey: null },
        { key: 'census:31027w', kind: 'city', name: 'Wynot village', parentKey: null },
        { key: 'census:31027b', kind: 'city', name: 'Belden village', parentKey: null },
      ],
      offices: [
        {
          slug: 'ne-cedar-surveyor',
          title: 'Cedar County Surveyor',
          jurisdictionKey: 'census:31027',
          districtKey: 'census:31027',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ne-coleridge-village-board',
          title: 'Coleridge Village Board of Trustees',
          jurisdictionKey: 'census:31027c',
          districtKey: 'census:31027c',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ne-st-helena-village-board',
          title: 'St. Helena Village Board of Trustees',
          jurisdictionKey: 'census:31027s',
          districtKey: 'census:31027s',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ne-wynot-village-board',
          title: 'Wynot Village Board of Trustees',
          jurisdictionKey: 'census:31027w',
          districtKey: 'census:31027w',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ne-belden-village-board',
          title: 'Belden Village Board of Trustees',
          jurisdictionKey: 'census:31027b',
          districtKey: 'census:31027b',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
      ],
      districts: [],
      tracks: [],
      officeholders: [],
      elections: [],
    };
    const inventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'census:31027',
          kind: 'county',
          name: 'Cedar County',
          folded: 'cedar county',
          active: true,
          countyGeoids: ['31027'],
        },
        {
          key: 'census:31027c',
          kind: 'city',
          name: 'Coleridge village',
          folded: 'coleridge village',
          active: true,
          countyGeoids: ['31027'],
        },
        {
          key: 'census:31027s',
          kind: 'city',
          name: 'St. Helena village',
          folded: 'st helena village',
          active: true,
          countyGeoids: ['31027'],
        },
        {
          key: 'census:31027w',
          kind: 'city',
          name: 'Wynot village',
          folded: 'wynot village',
          active: true,
          countyGeoids: ['31027'],
        },
        {
          key: 'census:31027b',
          kind: 'city',
          name: 'Belden village',
          folded: 'belden village',
          active: true,
          countyGeoids: ['31027'],
        },
      ],
      offices: [],
    };
    const srcUrl =
      'https://countyelectionresults.nebraska.gov/election_files/Cedar/2026_General_official_results.pdf';

    const resolvedSurveyor = resolveResultContest(
      'NE',
      surveyor,
      '2026-11-03',
      srcUrl,
      parse,
      neCountyResults,
      inventory,
    );
    expect(resolvedSurveyor?.officeSlug).toBe('ne-cedar-surveyor');
    const surveyorRow = tallyToResult({
      tally: surveyor,
      officeSlug: 'ne-cedar-surveyor',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: surveyor.magnitude,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: srcUrl,
      checkedAt: '2026-12-27T09:00:00.000Z',
    });
    expect(surveyorRow).toMatchObject({
      total_votes: 47,
      winner_votes: 42,
      margin_votes: 37,
      contested: false,
      candidates: [{ name: 'Pat Reed', party: null, votes: 42, winner: true }],
    });

    const coleridgeRow = tallyToResult({
      tally: coleridge,
      officeSlug: 'ne-coleridge-village-board',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: coleridge.magnitude,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: srcUrl,
      checkedAt: '2026-12-27T09:00:00.000Z',
    });
    expect(coleridgeRow).toMatchObject({
      total_votes: 211,
      winner_votes: 53,
      candidates: [
        { name: 'Steve Slattery', party: null, votes: 93, winner: true },
        { name: 'Patsy Harlan', party: null, votes: 53, winner: true },
      ],
    });

    const resolvedWynot = resolveResultContest(
      'NE',
      wynot,
      '2026-11-03',
      srcUrl,
      parse,
      neCountyResults,
      inventory,
    );
    expect(resolvedWynot?.officeSlug).toBe('ne-wynot-village-board');
    const wynotRow = tallyToResult({
      tally: wynot,
      officeSlug: 'ne-wynot-village-board',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: wynot.magnitude,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: srcUrl,
      checkedAt: '2026-12-27T09:00:00.000Z',
    });
    expect(wynotRow).toMatchObject({
      total_votes: 449,
      winner_votes: null,
      margin_votes: null,
      contested: false,
      candidates: [],
    });

    const resolvedStHelena = resolveResultContest(
      'NE',
      stHelena,
      '2026-11-03',
      srcUrl,
      parse,
      neCountyResults,
      inventory,
    );
    expect(resolvedStHelena?.officeSlug).toBe('ne-st-helena-village-board');
    const stHelenaRow = tallyToResult({
      tally: stHelena,
      officeSlug: 'ne-st-helena-village-board',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: stHelena.magnitude,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: srcUrl,
      checkedAt: '2026-12-27T09:00:00.000Z',
    });
    expect(stHelenaRow).toMatchObject({
      total_votes: 46,
      winner_votes: null,
      margin_votes: null,
      contested: false,
      candidates: [],
    });

    const resolvedBelden = resolveResultContest(
      'NE',
      belden,
      '2026-11-03',
      srcUrl,
      parse,
      neCountyResults,
      inventory,
    );
    expect(resolvedBelden?.officeSlug).toBe('ne-belden-village-board');

    // Also verify Nebraska SOS media CSV `No Candidate Filed` handling.
    const mediaCsv = [
      'RaceID,RaceName,PartyCode,AreaType,AreaNum,OfficeSeqNo,BallotOrder,CandidateID,CandidateName,CurrentDateTime,VoteFor,CandidateVotes,CandidatePercentage,PrecinctsReporting',
      '16001,"Lower Loup NRD Subdistrict 4","NON","NRD","04",310,,6001,"No Candidate Filed",12/22/2026 2:23:15 PM,1,0,0,="12/12",',
      '16001,"Lower Loup NRD Subdistrict 4","NON","NRD","04",310,,6002,"Write-in",12/22/2026 2:23:15 PM,1,19,1,="12/12",',
    ].join('\n');
    const mediaTallies = parseNeText(mediaCsv);
    expect(mediaTallies).toHaveLength(1);
    expect(mediaTallies[0]).toMatchObject({
      contestName: 'Lower Loup NRD Subdistrict 4',
      magnitude: 1,
      candidates: [],
      writeInTotal: 19,
      noBallotCandidate: true,
    });
  });
});
