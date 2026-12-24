import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  NE_COUNTY_INDEX_URL,
  buildNeHistoricalPdfLinks,
  neCountySlug,
  neElectionDate,
  nePrimaryDay,
  normalizeNeCountyName,
  parseNeCountyHtmlSummary,
  parseNeCountyIndexHtml,
  parseNeCountyPdfSummary,
  parseNeCountyResultFile,
} from './ne-county-results.ts';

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

  it('discovers 2022-2026 official HTML and PDF links while skipping unofficial, blank, pre-2022, and off-host links', () => {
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
    ]);
  });

  it('builds canonical 2022-2026 historical PDF URLs for discovered counties', () => {
    const links = buildNeHistoricalPdfLinks('Scotts Bluff', { includePrimary: true });
    expect(links).toHaveLength(6);
    expect(links[0]).toEqual({
      county: 'Scotts Bluff County',
      countySlug: 'ScottsBluff',
      year: 2022,
      electionKind: 'general',
      electionDate: '2022-11-08',
      format: 'pdf',
      url: 'https://countyelectionresults.nebraska.gov/election_files/ScottsBluff/2022_General_official_results.pdf',
      status: 'official',
      updatedAt: null,
    });
    expect(links[5]?.url).toBe(
      'https://countyelectionresults.nebraska.gov/election_files/ScottsBluff/2026_Primary_official_results.pdf',
    );
    expect(links[5]?.electionDate).toBe('2026-05-12');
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
  });
});
