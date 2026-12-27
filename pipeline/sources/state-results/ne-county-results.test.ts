import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../filings/types.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { resultsDue } from '../../stages/s07-results-plan.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { InventoryResolveContext } from './contest.ts';
import { dueElectionDates } from './due.ts';
import { STATE_RESULTS_SOURCES, runStateResults } from './index.ts';
import {
  NE_COUNTY_GENERAL_DATES,
  NE_COUNTY_INDEX_COUNTIES,
  NE_COUNTY_INDEX_URL,
  buildNeHistoricalPdfLinks,
  cleanNeCanvassLines,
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
    expect(expected2026.length).toBe(42);
    expect(expected2026.some((u) => u.includes('Garden') || u.includes('Kimball'))).toBe(false);
    expect(expected2026.some((u) => u.includes('Antelope') || u.includes('York'))).toBe(false);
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
      jurisdictions,
      offices,
      elections: [],
    };
    const inventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'census:31001',
          kind: 'county',
          name: 'Adams County',
          active: true,
          countyGeoids: ['31001'],
        },
        {
          key: 'census:31001v',
          kind: 'city',
          name: 'Ayr village',
          active: true,
          countyGeoids: ['31001'],
        },
        {
          key: 'census:31185',
          kind: 'county',
          name: 'York County',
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

  it('daily canvass ends on 2 January while a weekly run keeps asking for 3 November until 3 March when no file is stored', async () => {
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

    // 2 January 2027 (60 days past 3 Nov 2026): daily canvass run fires at 06:37 local (12:37 UTC).
    expect(planInput('2027-01-02T12:37:00.000Z')).toEqual([{ state: 'NE', mode: 'canvass' }]);
    // 3 January 2027 (61 days past 3 Nov 2026, Sunday): daily canvass run has ended.
    expect(planInput('2027-01-03T12:37:00.000Z')).toEqual([]);
    // 4 January 2027 (Monday 11:37 UTC): weekly run fires.
    expect(planInput('2027-01-04T11:37:00.000Z')).toEqual([{ state: 'NE', mode: 'weekly' }]);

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
      fetch(req) {
        fetchedUrls.push(req.url);
        if (req.url === NE_COUNTY_INDEX_URL) {
          return Promise.resolve({
            kind: 'ok',
            status: 200,
            bytes: new TextEncoder().encode(indexHtml),
            contentType: 'text/html',
            etag: null,
            lastModified: null,
          });
        }
        return Promise.resolve({ kind: 'error', status: 404, reason: 'not found' });
      },
      async download(req, key) {
        fetchedUrls.push(req.url);
        if (req.url.includes('/Adams/2026_General_official_results.pdf')) {
          await bucket.putBytes(key, adamsPdf, 'application/pdf');
          return {
            kind: 'ok',
            status: 200,
            bytes: adamsPdf.byteLength,
            sha256: 'b'.repeat(64),
            etag: '"adams-2026"',
            lastModified: null,
          };
        }
        return { kind: 'error', status: 404, reason: 'not found' };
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
});
