import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import type { ParseContext } from '../../filings/types.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { InventoryResolveContext } from './contest.ts';
import { runStateResults } from './index.ts';
import { ExportSidecarSchema, exportKey } from './store.ts';
import type { PipelineEnv } from '../../env.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import { resolveInventoryContest } from '../../stages/contests/resolve.ts';
import type { InventoryOfficeRef, UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  IL_ADDITIONAL_COUNTIES,
  IL_COUNTY_SOURCES,
  IL_NOV_2026_ELECTION_DATE,
  IL_POLLRESULTS_COUNTIES,
  IL_REFUSING_COUNTIES,
  evaluateIlCountyCertification,
  extractIlElectionDate,
  fetchIlCountyResultsBatch,
  ilRegionalEnrResults,
  isIlEnrOfficialStatus,
  isPclPrinterPayload,
  parseEl45aPrinterReport,
  parseGbsHtml,
  parseGbsManifest,
  parseGbsResults,
  parseIlCountyResultsExport,
  parseIlHartCumulative,
  parseLibertyEnr,
  parseLibertyHtml,
  parseLibertyJson,
  parsePlatinumSummary,
  PLATINUM_IL_COUNTIES,
  ilPlatinumResults,
  parsePlatinumSummaryExport,
  parsePlatinumSummaryIndex,
  platinumConsolidatedSummaryUrl,
  parsePollresultsElectionData,
  platinumCountySummaryUrl,
  stripPclEscapeCodes,
  stripPlatinumMarkup,
} from './il-regional-enr.ts';
import { ResultsFormatError } from './types.ts';
import type { StoredExport } from './types.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__');

const LIBERTY_HTML_FIXTURE = `<!doctype html>
<html>
  <body>
    <header>
      <h1>2025 Consolidated Election</h1>
      <div class="county-name">LaSalle County</div>
      <div class="election-date">2025-04-01</div>
      <div class="results-status">Official Final Results</div>
    </header>
    <section class="contest">
      <h3 class="contest-title">City of Ottawa Mayor (Vote For 1)</h3>
      <table>
        <thead>
          <tr><th>Candidate</th><th>Party</th><th>Votes</th><th>Percent</th></tr>
        </thead>
        <tbody>
          <tr><td>Robb Hasty</td><td>NP</td><td>2,415</td><td>58.2%</td></tr>
          <tr><td>Dan Aussem</td><td>NP</td><td>1,712</td><td>41.3%</td></tr>
          <tr><td>Write-In</td><td></td><td>20</td><td>0.5%</td></tr>
          <tr><td>Total Votes</td><td></td><td>4,147</td><td>100.0%</td></tr>
        </tbody>
      </table>
    </section>
    <section class="contest" data-vote-for="3">
      <h3 class="contest-title">Ottawa Elementary School District 141 Board</h3>
      <table>
        <thead>
          <tr><th>Candidate</th><th>Votes</th></tr>
        </thead>
        <tbody>
          <tr><td>Brendan Donahue</td><td>1,890</td></tr>
          <tr><td>Kerry Bryson</td><td>1,745</td></tr>
          <tr><td>Marissa Torres (Write-In)</td><td>215</td></tr>
          <tr><td>Undervotes</td><td>410</td></tr>
        </tbody>
      </table>
    </section>
  </body>
</html>`;

const LIBERTY_JSON_FIXTURE = JSON.stringify({
  electionName: '2026 General Election',
  electionDate: '2026-11-03',
  county: 'Peoria County',
  resultsStatus: 'Official Certified Canvass',
  isOfficial: true,
  contests: [
    {
      title: 'County Clerk',
      voteFor: 1,
      candidates: [
        { name: 'Rachael Parker', party: 'DEM', totalVotes: 42150, isWriteIn: false },
        { name: 'Steve Sonnemaker', party: 'REP', totalVotes: 38900, isWriteIn: false },
        { name: 'Write-In', totalVotes: 55, isWriteIn: true },
      ],
    },
    {
      title: 'County Board, District 4',
      numPositions: 1,
      district: 'District 4',
      candidates: [{ name: 'Brandy Bryant', party: 'DEM', votes: 8120 }],
    },
  ],
});

const GBS_MANIFEST_FIXTURE = JSON.stringify({
  jurisdictions: [
    {
      county: 'Will County',
      elections: [
        {
          id: 'will-2025-cons',
          name: '2025 Consolidated Election',
          date: '2025-04-01',
          status: 'Official Results',
          isOfficial: true,
          resultsUrl: '/will/2025-04-01/summary.json',
        },
        {
          id: 'will-2026-pri-unofficial',
          name: '2026 General Primary',
          date: '2026-03-17',
          status: 'Unofficial Election Night',
          isOfficial: false,
          resultsUrl: '/will/2026-03-17/summary.json',
        },
        {
          id: 'will-2026-test',
          name: 'Logic and Accuracy Test',
          date: '2026-03-01',
          status: 'Unofficial Test',
          isOfficial: true, // conflicting status must still be excluded!
          resultsUrl: '/will/test/summary.json',
        },
      ],
    },
    {
      county: 'Kankakee County',
      elections: [
        {
          id: 'kankakee-2024-gen',
          name: '2024 General Election',
          date: '2024-11-05',
          status: 'Certified',
          resultsUrl: 'https://results.gbsvote.com/kankakee/2024-11-05/summary.json',
        },
      ],
    },
  ],
});

const GBS_RESULTS_OFFICIAL_FIXTURE = JSON.stringify({
  election: {
    name: '2025 Consolidated Election',
    date: '2025-04-01',
    county: 'Will County',
    status: 'Official Certified',
    isOfficial: true,
  },
  contests: [
    {
      name: 'City of Joliet Council At-Large',
      voteFor: 3,
      candidates: [
        {
          name: 'Jan Hallums Quillman',
          party: 'NP',
          electionDay: 4200,
          earlyVoting: 1850,
          voteByMail: 950,
        },
        { name: 'Joe Clement', party: 'NP', totalVotes: 6810 },
        { name: 'Cesar Guerrero', party: 'NP', totalVotes: 6105 },
        { name: 'Write-In', totalVotes: 77, writeIn: true },
      ],
    },
  ],
});

const GBS_RESULTS_UNOFFICIAL_FIXTURE = JSON.stringify({
  election: {
    name: '2026 General Primary',
    date: '2026-03-17',
    county: 'Will County',
    status: 'Unofficial Partial',
    isOfficial: false,
  },
  contests: [
    {
      name: 'County Treasurer - REP',
      voteFor: 1,
      candidates: [{ name: 'Tim Brophy', party: 'REP', totalVotes: 12000 }],
    },
  ],
});

const PLATINUM_INDEX_HTML = `<!doctype html>
<html>
  <body>
    <h1>Index of /history/reports/summary/</h1>
    <ul>
      <li><a href="../">Parent Directory</a></li>
      <li><a href="2025-04-01-consolidated-official.html">2025 Consolidated Election Official Summary</a></li>
      <li><a href="2024-11-05-general-official.json">2024 General Official JSON</a></li>
      <li><a href="2026-03-17-primary-unofficial.html">2026 Primary Unofficial Summary</a></li>
      <li><a href="notes.pdf">Notes PDF</a></li>
    </ul>
  </body>
</html>`;

const PLATINUM_SUMMARY_HTML = `<!doctype html>
<html>
  <body>
    <div class="report-header">
      <h1>2025 Consolidated Election Summary Report</h1>
      <span class="county-name">Sangamon County</span>
      <span class="election-date">2025-04-01</span>
      <span class="status-banner">Official Results</span>
    </div>
    <h3>Village of Chatham President (Vote For 1)</h3>
    <table>
      <thead>
        <tr><th>Candidate</th><th>Party</th><th>Total</th><th>%</th></tr>
      </thead>
      <tbody>
        <tr><td>Dave Kimsey</td><td>NP</td><td>1,642</td><td>64.1%</td></tr>
        <tr><td>Mark Clayton</td><td>NP</td><td>910</td><td>35.5%</td></tr>
        <tr><td>Write-In</td><td></td><td>10</td><td>0.4%</td></tr>
        <tr><td>Overvotes</td><td></td><td>4</td><td>0.0%</td></tr>
      </tbody>
    </table>
    <h3>Ball-Chatham CUSD 5 Board of Education</h3>
    <p>Vote For 4</p>
    <table>
      <thead>
        <tr><th>Candidate</th><th>Votes</th></tr>
      </thead>
      <tbody>
        <tr><td>Patrick Phipps</td><td>2,201</td></tr>
        <tr><td>Ryan Murphy</td><td>2,115</td></tr>
        <tr><td>Andrea Rediger</td><td>1,988</td></tr>
        <tr><td>Laura Calderon</td><td>1,872</td></tr>
      </tbody>
    </table>
  </body>
</html>`;

describe('IL regional ENR official status guard', () => {
  it('accepts explicit official/certified flags and rejects unofficial/preliminary/empty flags', () => {
    expect(isIlEnrOfficialStatus('Official Results')).toBe(true);
    expect(isIlEnrOfficialStatus('Final Certified Canvass')).toBe(true);
    expect(isIlEnrOfficialStatus(true)).toBe(true);
    expect(isIlEnrOfficialStatus('Unofficial Results')).toBe(false);
    expect(isIlEnrOfficialStatus('Preliminary Official')).toBe(false);
    expect(isIlEnrOfficialStatus('')).toBe(false);
    expect(isIlEnrOfficialStatus(null)).toBe(false);
  });
});

describe('Liberty Systems (accessliberty.com) HTML & JSON parsers', () => {
  it('parses Liberty HTML summary with Vote For, party, named & aggregate write-ins, and non-vote filtering', () => {
    const result = parseLibertyHtml(LIBERTY_HTML_FIXTURE, { requireOfficial: true });

    expect(result.platform).toBe('liberty');
    expect(result.electionName).toBe('2025 Consolidated Election');
    expect(result.electionDate).toBe('2025-04-01');
    expect(result.jurisdiction).toBe('LaSalle County');
    expect(result.isOfficial).toBe(true);
    expect(result.tallies).toHaveLength(2);

    const mayor = result.tallies.find((t) => t.contestName === 'City of Ottawa Mayor');
    expect(mayor).toEqual({
      contestName: 'City of Ottawa Mayor',
      jurisdictionText: 'LaSalle County',
      districtText: null,
      partyText: null,
      electionLabel: '2025 Consolidated Election',
      magnitude: 1,
      candidates: [
        { name: 'Dan Aussem', partyText: 'NP', votes: 1712, writeIn: false },
        { name: 'Robb Hasty', partyText: 'NP', votes: 2415, writeIn: false },
      ],
      writeInTotal: 20,
    });

    const school = result.tallies.find(
      (t) => t.contestName === 'Ottawa Elementary School District 141 Board',
    );
    expect(school?.magnitude).toBe(3);
    expect(school?.candidates.map((c) => [c.name, c.votes, c.writeIn])).toEqual([
      ['Brendan Donahue', 1890, false],
      ['Kerry Bryson', 1745, false],
      ['Marissa Torres', 215, true],
    ]);
  });

  it('parses Liberty JSON summary via auto-detecting parseLibertyEnr', () => {
    const result = parseLibertyEnr(LIBERTY_JSON_FIXTURE, { requireOfficial: true });

    expect(result.platform).toBe('liberty');
    expect(result.jurisdiction).toBe('Peoria County');
    expect(result.isOfficial).toBe(true);
    expect(result.tallies).toHaveLength(2);

    const clerk = result.tallies.find((t) => t.contestName === 'County Clerk');
    expect(clerk?.writeInTotal).toBe(55);
    expect(clerk?.candidates).toHaveLength(2);
    expect(parseLibertyJson(LIBERTY_JSON_FIXTURE).tallies).toHaveLength(2);
  });
});

describe('GBS Vote (results.gbsvote.com/manifest.json + results)', () => {
  it('filters manifest.json to official/certified elections only by default', () => {
    const official = parseGbsManifest(GBS_MANIFEST_FIXTURE);
    expect(official).toEqual([
      {
        electionId: 'will-2025-cons',
        name: '2025 Consolidated Election',
        date: '2025-04-01',
        jurisdiction: 'Will County',
        status: 'Official Results',
        isOfficial: true,
        resultsUrl: 'https://results.gbsvote.com/will/2025-04-01/summary.json',
      },
      {
        electionId: 'kankakee-2024-gen',
        name: '2024 General Election',
        date: '2024-11-05',
        jurisdiction: 'Kankakee County',
        status: 'Certified',
        isOfficial: true,
        resultsUrl: 'https://results.gbsvote.com/kankakee/2024-11-05/summary.json',
      },
    ]);

    const all = parseGbsManifest(GBS_MANIFEST_FIXTURE, { officialOnly: false });
    expect(all).toHaveLength(4);
    expect(all.find((e) => e.electionId === 'will-2026-test')?.isOfficial).toBe(false);
  });

  it('parses official GBS results JSON and sums vote-mode breakdowns when totalVotes is absent', () => {
    const result = parseGbsResults(GBS_RESULTS_OFFICIAL_FIXTURE);

    expect(result.platform).toBe('gbs');
    expect(result.isOfficial).toBe(true);
    expect(result.jurisdiction).toBe('Will County');
    expect(result.tallies).toHaveLength(1);
    expect(result.tallies[0]).toEqual({
      contestName: 'City of Joliet Council At-Large',
      jurisdictionText: 'Will County',
      districtText: null,
      partyText: null,
      electionLabel: '2025 Consolidated Election',
      magnitude: 3,
      candidates: [
        { name: 'Cesar Guerrero', partyText: 'NP', votes: 6105, writeIn: false },
        { name: 'Jan Hallums Quillman', partyText: 'NP', votes: 7000, writeIn: false },
        { name: 'Joe Clement', partyText: 'NP', votes: 6810, writeIn: false },
      ],
      writeInTotal: 77,
    });
  });

  it('rejects unofficial GBS results JSON by default', () => {
    expect(() => parseGbsResults(GBS_RESULTS_UNOFFICIAL_FIXTURE)).toThrow(ResultsFormatError);
  });
});

describe('Platinum Technology Resource (platinumelectionresults.com/history/reports/summary/)', () => {
  it('parses summary history index links and flags unofficial hints', () => {
    const links = parsePlatinumSummaryIndex(PLATINUM_INDEX_HTML);
    expect(links).toEqual([
      {
        label: '2025 Consolidated Election Official Summary',
        href: '2025-04-01-consolidated-official.html',
        url: 'https://platinumelectionresults.com/history/reports/summary/2025-04-01-consolidated-official.html',
        format: 'html',
        isUnofficialHint: false,
      },
      {
        label: '2024 General Official JSON',
        href: '2024-11-05-general-official.json',
        url: 'https://platinumelectionresults.com/history/reports/summary/2024-11-05-general-official.json',
        format: 'json',
        isUnofficialHint: false,
      },
      {
        label: '2026 Primary Unofficial Summary',
        href: '2026-03-17-primary-unofficial.html',
        url: 'https://platinumelectionresults.com/history/reports/summary/2026-03-17-primary-unofficial.html',
        format: 'html',
        isUnofficialHint: true,
      },
    ]);
  });

  it('parses Platinum HTML summary reports into ContestTally rows', () => {
    const result = parsePlatinumSummary(PLATINUM_SUMMARY_HTML);

    expect(result.platform).toBe('platinum');
    expect(result.jurisdiction).toBe('Sangamon County');
    expect(result.electionDate).toBe('2025-04-01');
    expect(result.isOfficial).toBe(true);
    expect(result.tallies).toHaveLength(2);

    const chatham = result.tallies.find((t) => t.contestName === 'Village of Chatham President');
    expect(chatham).toEqual({
      contestName: 'Village of Chatham President',
      jurisdictionText: 'Sangamon County',
      districtText: null,
      partyText: null,
      electionLabel: '2025 Consolidated Election Summary Report',
      magnitude: 1,
      candidates: [
        { name: 'Dave Kimsey', partyText: 'NP', votes: 1642, writeIn: false },
        { name: 'Mark Clayton', partyText: 'NP', votes: 910, writeIn: false },
      ],
      writeInTotal: 10,
    });

    const board = result.tallies.find(
      (t) => t.contestName === 'Ball-Chatham CUSD 5 Board of Education',
    );
    expect(board?.magnitude).toBe(4);
    expect(board?.candidates).toHaveLength(4);
  });

  it('rejects unofficial Platinum summary HTML when requireOfficial is true', () => {
    const unofficial = PLATINUM_SUMMARY_HTML.replace('Official Results', 'Unofficial Results');
    expect(() => parsePlatinumSummary(unofficial)).toThrow(ResultsFormatError);
  });

  it('builds county summary URLs and supports post-canvass provenance and NO CANDIDATE filtering', () => {
    expect(platinumCountySummaryUrl(10, '2026_ge')).toBe(
      'https://platinumelectionresults.com/history/reports/summary/2026_ge/10',
    );
    expect(platinumCountySummaryUrl(21)).toBe(
      'https://platinumelectionresults.com/reports/summary/21',
    );

    const unmarkedPlatinum = JSON.stringify({
      electionName: 'November 3, 2026 General Election',
      county: 'Clinton County',
      races: [
        {
          raceName: 'COUNTY CLERK',
          voteFor: 1,
          candidates: [
            { name: 'Vicky Albers', party: 'REP', votes: 14210 },
            { name: 'NO CANDIDATE', party: 'DEM', votes: 0 },
          ],
        },
      ],
    });

    // Before canvass cutoff, unmarked Platinum payload is not official.
    expect(() =>
      parsePlatinumSummary(unmarkedPlatinum, {
        expectedElectionDate: '2026-11-03',
        observedDate: '2026-11-10',
        requireOfficial: true,
      }),
    ).toThrow(ResultsFormatError);

    // After 21-day Illinois canvass cutoff (2026-11-24), post-canvass provenance succeeds.
    const parsed = parsePlatinumSummary(unmarkedPlatinum, {
      expectedElectionDate: '2026-11-03',
      observedDate: '2026-12-02',
      requireOfficial: true,
    });
    expect(parsed.isOfficial).toBe(true);
    expect(parsed.certification?.reason).toBe('post_canvass_provenance');
    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.candidates.map((c) => c.name)).toEqual(['Vicky Albers']);
  });
});

// --- PollResults.net (33 IL counties) + 47 additional counties (80 total) -----------------------

const BOND_POLLRESULTS_NOV26 = JSON.stringify({
  ElectionName: 'November 3, 2026 General Election',
  Final: false,
  LastUpdated: '11/19/2026 2:45 PM',
  BallotsCount: 6842,
  PrecinctsRegisteredVoterCount: 10912,
  PrecinctsReported: 16,
  TotalPrecincts: 16,
  Races: [
    {
      RaceName: 'COUNTY CLERK',
      Stats: { VoteFor: 1 },
      Candidates: [
        { CandidateName: 'Meg Sybert', Party: 'REP', Votes: 5412 },
        { CandidateName: 'NO CANDIDATE FILED', Party: 'DEM', Votes: 0 },
      ],
    },
    {
      RaceName: 'COUNTY TREASURER',
      Stats: { VoteFor: 1 },
      Candidates: [
        { CandidateName: 'Colleen Camp', Party: 'REP', Votes: 5390 },
        { CandidateName: 'person@example.com', Party: 'IND', Votes: 1 },
      ],
    },
    {
      RaceName: 'SHERIFF',
      Stats: { VoteFor: 1 },
      Candidates: [{ CandidateName: 'Josh Hill', Party: 'REP', Votes: 5621 }],
    },
    {
      RaceName: 'COUNTY BOARD DISTRICT 1',
      Stats: { VoteFor: 1 },
      Candidates: [
        { CandidateName: 'Bernard Myers', Party: 'REP', Votes: 1120 },
        { CandidateName: 'Alex Mercer', Party: 'DEM', Votes: 845 },
      ],
    },
    {
      RaceName: 'COUNTY BOARD DISTRICT 2',
      Stats: { VoteFor: 2 },
      Candidates: [
        { CandidateName: 'Wes Pourchot', Party: 'REP', Votes: 1410 },
        { CandidateName: 'Chris Timmermann', Party: 'REP', Votes: 1295 },
        { CandidateName: 'Jamie Dalton', Party: 'DEM', Votes: 980 },
      ],
    },
    {
      RaceName: 'COUNTY BOARD DISTRICT 3',
      Stats: { VoteFor: 1 },
      Candidates: [
        { CandidateName: 'Jacob Rayl', Party: 'REP', Votes: 1304 },
        { CandidateName: 'Write-In', Votes: 12 },
      ],
    },
    {
      RaceName: 'County Sales Tax Referendum',
      Stats: { VoteFor: 1 },
      Candidates: [
        { CandidateName: 'YES', Votes: 2800 },
        { CandidateName: 'NO', Votes: 3900 },
      ],
    },
  ],
});

const BOND_POLLRESULTS_APR27 = JSON.stringify({
  ElectionName: 'April 6, 2027 Consolidated Election',
  Final: false,
  BallotsCount: 1920,
  PrecinctsRegisteredVoterCount: 10912,
  PrecinctsReported: 16,
  TotalPrecincts: 16,
  Races: [
    {
      RaceName: 'City of Greenville Mayor',
      Stats: { VoteFor: 1 },
      Candidates: [{ CandidateName: 'George Barber', Party: 'NP', Votes: 980 }],
    },
  ],
});

const IROQUOIS_HART_HTML = `<!doctype html>
<html>
  <body>
    <header>
      <h1>Iroquois County General Election - November 3, 2026</h1>
      <div class="results-status">Official Final Results</div>
    </header>
    <section class="contest">
      <h3>COUNTY CLERK</h3>
      <p>Vote for 1</p>
      <table>
        <thead>
          <tr><th>Choice</th><th>Party</th><th>Absentee</th><th>Early</th><th>Election Day</th><th>Total</th></tr>
        </thead>
        <tbody>
          <tr><td>Breein Suver</td><td>REP</td><td>812</td><td>1,405</td><td>7,210</td><td>9,427</td></tr>
          <tr><td>Write-In</td><td></td><td>2</td><td>4</td><td>11</td><td>17</td></tr>
          <tr><td>Cast Votes</td><td></td><td>814</td><td>1,409</td><td>7,221</td><td>9,444</td></tr>
          <tr><td>Undervotes</td><td></td><td>120</td><td>210</td><td>640</td><td>970</td></tr>
        </tbody>
      </table>
    </section>
    <section class="contest">
      <h3>COUNTY BOARD DISTRICT 2 (Vote for 2)</h3>
      <table>
        <thead>
          <tr><th>Choice</th><th>Party</th><th>Early</th><th>Election Day</th><th>Total</th></tr>
        </thead>
        <tbody>
          <tr><td>Paul Ducat</td><td>REP</td><td>310</td><td>1,490</td><td>1,800</td></tr>
          <tr><td>Jed Whitlow</td><td>REP</td><td>295</td><td>1,355</td><td>1,650</td></tr>
          <tr><td>Samira Patel</td><td>DEM</td><td>180</td><td>720</td><td>900</td></tr>
          <tr><td>Cast Votes</td><td></td><td>785</td><td>3,565</td><td>4,350</td></tr>
        </tbody>
      </table>
    </section>
    <section class="contest">
      <h3>COUNTY TREASURER</h3>
      <p>Vote for 1</p>
      <table>
        <thead>
          <tr><th>Choice</th><th>Party</th><th>Total</th></tr>
        </thead>
        <tbody>
          <tr><td>Kurt Albers</td><td>REP</td><td>9,100</td></tr>
          <tr><td>Cast Votes</td><td></td><td>9,999</td></tr>
        </tbody>
      </table>
    </section>
  </body>
</html>`;

const CALHOUN_PCL_EL45A =
  '\x1b%-12345X@PJL JOB NAME="EL45A"\r\n' +
  '@PJL ENTER LANGUAGE=PCL\r\n' +
  '\x1bE\x1b&l0O\x1b(s10H' +
  'RUN DATE:11/25/26 02:14 PM             CALHOUN COUNTY, ILLINOIS\r\n' +
  'REPORT-EL45A                           GENERAL ELECTION\r\n' +
  'SUMMARY REPT                           NOVEMBER 3, 2026\r\n' +
  '                                       OFFICIAL FINAL RESULTS\r\n' +
  '\r\n' +
  'COUNTY CLERK\r\n' +
  '(VOTE FOR)  1\r\n' +
  ' Rita Hagen (DEM) .  .  .  .  .  .  .  .     2,104   100.00\r\n' +
  '         WRITE-IN.  .  .  .  .  .  .  .         9      .43\r\n' +
  '         Over Votes .  .  .  .  .  .  .         0\r\n' +
  '         Under Votes.  .  .  .  .  .  .       312\r\n' +
  '\f' +
  'COUNTY TREASURER\r\n' +
  '(VOTE FOR)  1\r\n' +
  ' Laura Snyders (REP) .  .  .  .  .  .  .     2,018   100.00\r\n' +
  ' NO CANDIDATE .  .  .  .  .  .  .  .  .         0      .00\r\n' +
  ' 555-867-5309 .  .  .  .  .  .  .  .  .         1      .05\r\n' +
  '\r\n' +
  'COUNTY COMMISSIONER\r\n' +
  '(VOTE FOR)  2\r\n' +
  ' Phil Robeen (REP)  .  .  .  .  .  .  .     1,540    55.10\r\n' +
  ' Terry Woelfel (DEM).  .  .  .  .  .  .     1,255    44.90\r\n' +
  '\r\n' +
  'PROPOSITION TO INCREASE TAX\r\n' +
  '(VOTE FOR)  1\r\n' +
  ' YES .  .  .  .  .  .  .  .  .  .  .  .       910    40.00\r\n' +
  ' NO  .  .  .  .  .  .  .  .  .  .  .  .     1,365    60.00\r\n';

const TEST_ENV: PipelineEnv = Object.freeze({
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

describe('pollresults.net (Home/ElectionData JSON) & Final=false canvass guard', () => {
  it('parses Bond County clerk, treasurer, sheriff, and 3 board districts with Stats.VoteFor and zero PII', () => {
    const result = parsePollresultsElectionData(BOND_POLLRESULTS_NOV26, {
      jurisdiction: 'Bond County',
      expectedElectionDate: IL_NOV_2026_ELECTION_DATE,
      observedDate: '2026-12-26',
      requireOfficial: true,
    });

    expect(result.platform).toBe('pollresults');
    expect(result.electionDate).toBe('2026-11-03');
    expect(result.jurisdiction).toBe('Bond County');
    expect(result.isOfficial).toBe(true);
    expect(result.certification).toEqual({
      isOfficial: true,
      reason: 'post_canvass_provenance',
      electionDate: '2026-11-03',
      canvassDate: '2026-11-24',
      observedDate: '2026-12-26',
      vendorFinalFlag: false,
    });
    expect(result.turnout).toEqual({
      ballotsCount: 6842,
      registeredVoters: 10912,
      precinctsReported: 16,
      totalPrecincts: 16,
    });

    expect(result.tallies.map((t) => t.contestName)).toEqual([
      'COUNTY BOARD DISTRICT 1',
      'COUNTY BOARD DISTRICT 2',
      'COUNTY BOARD DISTRICT 3',
      'COUNTY CLERK',
      'COUNTY TREASURER',
      'SHERIFF',
    ]);

    const clerk = result.tallies.find((t) => t.contestName === 'COUNTY CLERK');
    expect(clerk?.magnitude).toBe(1);
    expect(clerk?.candidates).toEqual([
      { name: 'Meg Sybert', partyText: 'REP', votes: 5412, writeIn: false },
    ]);

    // Email PII row is stripped from County Treasurer candidates.
    const treasurer = result.tallies.find((t) => t.contestName === 'COUNTY TREASURER');
    expect(treasurer?.candidates.map((c) => c.name)).toEqual(['Colleen Camp']);

    // Multi-member District 2 preserves Stats.VoteFor = 2.
    const dist2 = result.tallies.find((t) => t.contestName === 'COUNTY BOARD DISTRICT 2');
    expect(dist2?.magnitude).toBe(2);
    expect(dist2?.candidates).toHaveLength(3);

    const dist3 = result.tallies.find((t) => t.contestName === 'COUNTY BOARD DISTRICT 3');
    expect(dist3?.magnitude).toBe(1);
    expect(dist3?.writeInTotal).toBe(12);
  });

  it('refuses to certify pre-canvass live tallies, incomplete precincts, or explicit unofficial banners', () => {
    const live = parsePollresultsElectionData(BOND_POLLRESULTS_NOV26, {
      jurisdiction: 'Bond County',
      expectedElectionDate: '2026-11-03',
      observedDate: '2026-11-04',
      requireOfficial: false,
    });
    expect(live.isOfficial).toBe(false);
    expect(live.certification?.reason).toBe('pending_canvass');

    expect(() =>
      parsePollresultsElectionData(BOND_POLLRESULTS_NOV26, {
        jurisdiction: 'Bond County',
        expectedElectionDate: '2026-11-03',
        observedDate: '2026-11-23',
        requireOfficial: true,
      }),
    ).toThrow(ResultsFormatError);

    const partial = evaluateIlCountyCertification({
      electionDate: '2026-11-03',
      expectedElectionDate: '2026-11-03',
      observedDate: '2026-12-26',
      vendorFinalFlag: false,
      precinctsReported: 14,
      totalPrecincts: 16,
      allowPostCanvassProvenance: true,
    });
    expect(partial.isOfficial).toBe(false);
    expect(partial.reason).toBe('incomplete_precincts');

    const unofficial = evaluateIlCountyCertification({
      electionDate: '2026-11-03',
      expectedElectionDate: '2026-11-03',
      observedDate: '2026-12-26',
      statusText: 'Unofficial Results',
      allowPostCanvassProvenance: true,
    });
    expect(unofficial.isOfficial).toBe(false);
    expect(unofficial.reason).toBe('explicit_unofficial');
  });

  it('blocks April 2027 election rotation from overwriting November 2026 county winners', () => {
    expect(extractIlElectionDate('April 6, 2027 Consolidated Election')).toBe('2027-04-06');
    expect(() =>
      parsePollresultsElectionData(BOND_POLLRESULTS_APR27, {
        jurisdiction: 'Bond County',
        expectedElectionDate: '2026-11-03',
        observedDate: '2027-04-28',
      }),
    ).toThrow(ResultsFormatError);
  });
});

describe('Iroquois Hart cumulative & Calhoun PCL printer-file (.pdf) parsers', () => {
  it('parses Iroquois County Hart cumulative HTML with Cast Votes arithmetic gate', () => {
    const res = parseIlHartCumulative(IROQUOIS_HART_HTML, {
      jurisdiction: 'Iroquois County',
      expectedElectionDate: '2026-11-03',
      observedDate: '2026-12-01',
      requireOfficial: true,
    });

    expect(res.platform).toBe('hart');
    expect(res.isOfficial).toBe(true);
    expect(res.verifiedContests).toBe(2);
    // County Treasurer had 9,100 != 9,999 Cast Votes and was withheld.
    expect(res.mismatchedContests).toBe(1);
    expect(res.tallies.map((t) => t.contestName)).toEqual([
      'COUNTY BOARD DISTRICT 2',
      'COUNTY CLERK',
    ]);

    const board2 = res.tallies.find((t) => t.contestName === 'COUNTY BOARD DISTRICT 2');
    expect(board2?.magnitude).toBe(2);
    expect(board2?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Jed Whitlow', 1650],
      ['Paul Ducat', 1800],
      ['Samira Patel', 900],
    ]);

    const clerk = res.tallies.find((t) => t.contestName === 'COUNTY CLERK');
    expect(clerk?.writeInTotal).toBe(17);
  });

  it('detects and strips PCL escape codes from Calhoun County .pdf printer stream and parses EL45A contests', () => {
    const rawBytes = new TextEncoder().encode(CALHOUN_PCL_EL45A);
    expect(isPclPrinterPayload(rawBytes)).toBe(true);
    expect(isPclPrinterPayload(new TextEncoder().encode('%PDF-1.7\n'))).toBe(false);

    const stripped = stripPclEscapeCodes(rawBytes);
    expect(stripped).not.toContain('\x1b');
    expect(stripped).not.toContain('@PJL');

    const res = parseEl45aPrinterReport(rawBytes, {
      jurisdiction: 'Calhoun County',
      expectedElectionDate: '2026-11-03',
      observedDate: '2026-12-01',
      requireOfficial: true,
    });

    expect(res.platform).toBe('pcl-el45a');
    expect(res.electionDate).toBe('2026-11-03');
    expect(res.isOfficial).toBe(true);
    expect(res.tallies.map((t) => t.contestName)).toEqual([
      'COUNTY CLERK',
      'COUNTY COMMISSIONER',
      'COUNTY TREASURER',
    ]);

    const clerk = res.tallies.find((t) => t.contestName === 'COUNTY CLERK');
    expect(clerk?.magnitude).toBe(1);
    expect(clerk?.writeInTotal).toBe(9);
    expect(clerk?.candidates).toEqual([
      { name: 'Rita Hagen', partyText: 'DEM', votes: 2104, writeIn: false },
    ]);

    // Phone PII row and NO CANDIDATE placeholder are dropped from County Treasurer.
    const treasurer = res.tallies.find((t) => t.contestName === 'COUNTY TREASURER');
    expect(treasurer?.candidates).toEqual([
      { name: 'Laura Snyders', partyText: 'REP', votes: 2018, writeIn: false },
    ]);

    const comm = res.tallies.find((t) => t.contestName === 'COUNTY COMMISSIONER');
    expect(comm?.magnitude).toBe(2);
    expect(comm?.candidates).toHaveLength(2);
  });

  it('dispatches stored exports across pollresults, Hart, and Calhoun PCL .pdf via StateResultsSource', async () => {
    const bondStored: StoredExport = {
      date: '2026-11-03',
      objectKey: 'datasets/il-regional-enr-20261103/2026-12-26/17005-pollresults.json',
      url: 'https://il-bond.pollresults.net/Home/ElectionData',
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T12:00:00.000Z',
    };
    const bondBytes = new TextEncoder().encode(BOND_POLLRESULTS_NOV26);
    expect((await ilRegionalEnrResults.parseStored?.(bondStored, bondBytes))?.length).toBe(6);
    expect(await ilRegionalEnrResults.certifiedStored?.(bondStored, bondBytes)).toBe(true);

    // Election-night fetch of the exact same Bond JSON stays uncertified.
    expect(
      await ilRegionalEnrResults.certifiedStored?.(
        { ...bondStored, fetchedAt: '2026-11-04T03:00:00.000Z' },
        bondBytes,
      ),
    ).toBe(false);

    const calhounStored: StoredExport = {
      date: '2026-11-03',
      objectKey: 'datasets/il-regional-enr-20261103/2026-12-26/17013-pcl-el45a.pdf',
      url: 'https://www.calhouncountyil.gov/departments/county-clerk-and-recorder/elections/final-2026.pdf',
      sha256: 'b'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T12:00:00.000Z',
    };
    const calhounBytes = new TextEncoder().encode(CALHOUN_PCL_EL45A);
    const calhounParsed = await parseIlCountyResultsExport(calhounStored, calhounBytes);
    expect(calhounParsed.platform).toBe('pcl-el45a');
    expect(calhounParsed.jurisdiction).toBe('Calhoun County');
    expect(calhounParsed.tallies).toHaveLength(3);
  });
});

describe('80-county Illinois registry, graceful refusal handling, and contest resolution', () => {
  it('covers 80 Illinois counties (33 pollresults.net + 47 additional) and lists Lake, Champaign, Kendall as refusing', () => {
    expect(IL_POLLRESULTS_COUNTIES).toHaveLength(33);
    expect(IL_ADDITIONAL_COUNTIES).toHaveLength(47);
    expect(IL_COUNTY_SOURCES).toHaveLength(80);

    const fipsSet = new Set(IL_COUNTY_SOURCES.map((c) => c.fips));
    const censusSet = new Set(IL_COUNTY_SOURCES.map((c) => c.censusKey));
    expect(fipsSet.size).toBe(80);
    expect(censusSet.size).toBe(80);
    expect(IL_COUNTY_SOURCES.every((c) => c.url.startsWith('https://'))).toBe(true);

    expect(IL_REFUSING_COUNTIES.map((c) => c.county)).toEqual([
      'Lake County',
      'Champaign County',
      'Kendall County',
    ]);
  });

  it('gracefully skips refusing/403/forbidden hosts and April 2027 rotations without failing the batch', async () => {
    const bucket = createMemoryBucket();
    const cassManifest = JSON.stringify({
      elections: [
        {
          id: 'cass-2026-gen',
          name: '2026 General Election',
          date: '2026-11-03',
          status: 'Official Results',
          isOfficial: true,
          resultsUrl: 'https://cass.results.gbsvote.com/results/cass/2026-11-03/summary.json',
        },
      ],
    });
    const cassResults = JSON.stringify({
      election: {
        name: '2026 General Election',
        date: '2026-11-03',
        county: 'Cass County',
        status: 'Official Certified',
        isOfficial: true,
      },
      contests: [
        {
          name: 'COUNTY CLERK',
          voteFor: 1,
          candidates: [{ name: 'Shelly Wessel', party: 'DEM', totalVotes: 3210 }],
        },
      ],
    });
    const fultonUnofficialManifest = JSON.stringify({
      elections: [
        {
          id: 'fulton-2026-gen',
          name: '2026 General Election',
          date: '2026-11-03',
          status: 'Unofficial Results',
          isOfficial: false,
          resultsUrl: 'https://fulton.results.gbsvote.com/results/fulton/2026-11-03/summary.json',
        },
      ],
    });

    const fetcher: Fetcher = {
      async fetch(req) {
        if (req.url.includes('il-bond.pollresults.net')) {
          const body = Buffer.from(BOND_POLLRESULTS_NOV26, 'utf8');
          const sha256 = createHash('sha256').update(body).digest('hex');
          const cacheKey = bucketKeys.rawCache(sha256, 'json');
          await bucket.putBytes(cacheKey, body, 'application/json');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256,
            bytes: body.byteLength,
            cacheKey,
          };
        }
        if (req.url.includes('il-boone.pollresults.net')) {
          // Simulated April 2027 rotation: must NOT be stored for 2026-11-03!
          const body = Buffer.from(BOND_POLLRESULTS_APR27, 'utf8');
          const sha256 = createHash('sha256').update(body).digest('hex');
          const cacheKey = bucketKeys.rawCache(sha256, 'json');
          await bucket.putBytes(cacheKey, body, 'application/json');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256,
            bytes: body.byteLength,
            cacheKey,
          };
        }
        if (req.url.includes('cass.results.gbsvote.com')) {
          const body = Buffer.from(cassManifest, 'utf8');
          const sha256 = createHash('sha256').update(body).digest('hex');
          const cacheKey = bucketKeys.rawCache(sha256, 'json');
          await bucket.putBytes(cacheKey, body, 'application/json');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256,
            bytes: body.byteLength,
            cacheKey,
          };
        }
        if (req.url.includes('fulton.results.gbsvote.com')) {
          const body = Buffer.from(fultonUnofficialManifest, 'utf8');
          const sha256 = createHash('sha256').update(body).digest('hex');
          const cacheKey = bucketKeys.rawCache(sha256, 'json');
          await bucket.putBytes(cacheKey, body, 'application/json');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256,
            bytes: body.byteLength,
            cacheKey,
          };
        }
        return { kind: 'error', status: 403, reason: 'http_status' };
      },
      async download(req, key) {
        if (req.url.includes('cookcountyclerkil.gov')) {
          throw new ForbiddenHostError('www.cookcountyclerkil.gov');
        }
        if (req.url.includes('cass.results.gbsvote.com')) {
          const body = Buffer.from(cassResults, 'utf8');
          const written = await bucket.putBytes(key, body, 'application/json');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: key,
          };
        }
        if (req.url.includes('iroquoiscountyil.gov')) {
          const body = Buffer.from(IROQUOIS_HART_HTML, 'utf8');
          const written = await bucket.putBytes(key, body, 'text/html');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: key,
          };
        }
        return { kind: 'challenge', status: 403 };
      },
      stream: () => Promise.reject(new Error('not used')),
    };

    const ctx = createRunContext({
      env: TEST_ENV,
      now: new Date('2026-12-26T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    const sampleCounties = IL_COUNTY_SOURCES.filter((c) =>
      ['17005', '17007', '17017', '17057', '17075', '17031', '17027'].includes(c.fips),
    );
    const outcome = await fetchIlCountyResultsBatch(ctx, '2026-11-03', {
      counties: sampleCounties,
    });

    // Bond (pollresults), Cass (official GBS), and Iroquois (Hart) succeed.
    expect(outcome.stored.map((s) => s.objectKey.split('/').at(-1))).toEqual([
      '17005-pollresults.json',
      '17017-gbs.json',
      '17075-hart.html',
    ]);

    const skippedByCounty = new Map(outcome.skipped.map((s) => [s.county, s.reason]));
    expect(skippedByCounty.get('Lake County')).toBe('refused');
    expect(skippedByCounty.get('Champaign County')).toBe('refused');
    expect(skippedByCounty.get('Kendall County')).toBe('refused');
    expect(skippedByCounty.get('Boone County')).toBe('date_mismatch');
    expect(skippedByCounty.get('Fulton County')).toBe('unofficial');
    expect(skippedByCounty.get('Cook County')).toBe('forbidden');
    expect(skippedByCounty.get('Clinton County')).toBe('refused');
  });

  it('resolves Bond County clerk, treasurer, sheriff, and single/multi-member board seats via local-contests.yaml without matching bare Treasurer', async () => {
    const rules = await loadLocalContestRules();
    const units: readonly UnitIndexEntry[] = [
      {
        key: 'census:162120',
        kind: 'county',
        name: 'Bond County',
        folded: 'bond county',
        countyGeoids: ['17005'],
        active: true,
      },
    ];
    const offices: readonly InventoryOfficeRef[] = [
      {
        slug: 'il-bond-county-clerk',
        identity: 'il-bond-county-clerk',
        jurisdiction_key: 'census:162120',
        office_type_id: 'county-clerk',
        district_key: 'tiger:county:17005',
        title: 'Bond County Clerk',
      },
      {
        slug: 'il-bond-county-treasurer',
        identity: 'il-bond-county-treasurer',
        jurisdiction_key: 'census:162120',
        office_type_id: 'county-treasurer',
        district_key: 'tiger:county:17005',
        title: 'Bond County Treasurer',
      },
      {
        slug: 'il-bond-county-sheriff',
        identity: 'il-bond-county-sheriff',
        jurisdiction_key: 'census:162120',
        office_type_id: 'sheriff',
        district_key: 'tiger:county:17005',
        title: 'Bond County Sheriff',
      },
      {
        slug: 'il-bond-county-board-district-1',
        identity: 'il-bond-county-board-district-1',
        jurisdiction_key: 'census:162120',
        office_type_id: 'county-commission',
        district_key: 'parent_fallback:census:162120:district-1',
        title: 'Bond County Board, District 1',
      },
      {
        slug: 'il-bond-county-board-district-2',
        identity: 'il-bond-county-board-district-2',
        jurisdiction_key: 'census:162120',
        office_type_id: 'county-commission',
        district_key: 'parent_fallback:census:162120:district-2',
        title: 'Bond County Board, District 2',
      },
      {
        slug: 'il-bond-county-board-district-3',
        identity: 'il-bond-county-board-district-3',
        jurisdiction_key: 'census:162120',
        office_type_id: 'county-commission',
        district_key: 'parent_fallback:census:162120:district-3',
        title: 'Bond County Board, District 3',
      },
    ];

    const resolve = (officeText: string) =>
      resolveInventoryContest(
        {
          source: 'il-regional-enr',
          officeText,
          districtText: null,
          jurisdictionText: 'Bond County',
          countyFips: '17005',
        },
        { state: 'IL', rules, units, offices },
      );

    expect(resolve('COUNTY CLERK')).toMatchObject({ officeSlug: 'il-bond-county-clerk' });
    expect(resolve('COUNTY CLERK AND RECORDER')).toMatchObject({
      officeSlug: 'il-bond-county-clerk',
    });
    expect(resolve('COUNTY TREASURER')).toMatchObject({ officeSlug: 'il-bond-county-treasurer' });
    expect(resolve('SHERIFF')).toMatchObject({ officeSlug: 'il-bond-county-sheriff' });
    expect(resolve('COUNTY BOARD DISTRICT 1')).toMatchObject({
      officeSlug: 'il-bond-county-board-district-1',
    });
    expect(resolve('COUNTY BOARD DISTRICT 2')).toMatchObject({
      officeSlug: 'il-bond-county-board-district-2',
    });
    expect(resolve('COUNTY BOARD MEMBER, DISTRICT 3')).toMatchObject({
      officeSlug: 'il-bond-county-board-district-3',
    });

    // Bare "TREASURER" or "STATE TREASURER" must NEVER map to County Treasurer!
    expect(resolve('TREASURER')).toMatchObject({ reason: 'no_rule' });
    expect(resolve('STATE TREASURER')).toMatchObject({ reason: 'no_rule' });
  });

  it('preserves null magnitude when a Platinum summary omits Vote For and parses word-form Vote For counts', () => {
    const html = `<!doctype html>
<html>
  <body>
    <div class="report-header">
      <h1>2023 Consolidated Election</h1>
      <span class="county-name">Williamson County</span>
      <span class="election-date">2023-04-04</span>
      <span class="status-banner">Official Results</span>
    </div>
    <h3>City of Marion Mayor</h3>
    <table>
      <tbody>
        <tr><td>Mike Absher</td><td>1,420</td></tr>
        <tr><td>John Doe</td><td>810</td></tr>
      </tbody>
    </table>
    <h3>Village of Crainville Trustees (Vote For Two)</h3>
    <table>
      <tbody>
        <tr><td>Alice One</td><td>220</td></tr>
        <tr><td>Bob Two</td><td>190</td></tr>
        <tr><td>Carol Three</td><td>140</td></tr>
      </tbody>
    </table>
  </body>
</html>`;
    const result = parsePlatinumSummary(html);
    const mayor = result.tallies.find((t) => t.contestName === 'City of Marion Mayor');
    expect(mayor?.magnitude).toBeNull();
    const trustees = result.tallies.find((t) => t.contestName === 'Village of Crainville Trustees');
    expect(trustees?.magnitude).toBe(2);
  });

  it('registers eleven verified Platinum April 2023/2025 counties and excludes Adams 54 for 2023 only', async () => {
    expect(PLATINUM_IL_COUNTIES.map((c) => [c.slug, c.platinumId])).toEqual([
      ['dekalb', 66],
      ['marion', 18],
      ['clinton', 10],
      ['wayne', 14],
      ['franklin', 21],
      ['pike', 103],
      ['randolph', 13],
      ['fayette', 15],
      ['union', 16],
      ['williamson', 51],
      ['adams', 54],
    ]);
    expect(await ilPlatinumResults.listDates({} as never)).toEqual(['2023-04-04', '2025-04-01']);

    const urls2023 = ilPlatinumResults.expectedExportUrls?.('2023-04-04') ?? [];
    expect(urls2023).toHaveLength(10);
    expect(urls2023).not.toContain(platinumConsolidatedSummaryUrl('2023-04-04', 54));
    expect(urls2023).toContain(
      'https://platinumelectionresults.com/history/reports/summary/2023_ce/66',
    );
    expect(urls2023).toContain(
      'https://platinumelectionresults.com/history/reports/summary/2023_ce/51',
    );

    // Clinton 2025 and Wayne 2025 are served by signed county abstracts in il-county-results; Adams 54 is included for 2025.
    const urls2025 = ilPlatinumResults.expectedExportUrls?.('2025-04-01') ?? [];
    expect(urls2025).toHaveLength(9);
    expect(urls2025).toContain(platinumConsolidatedSummaryUrl('2025-04-01', 54));
    expect(urls2025).not.toContain(platinumConsolidatedSummaryUrl('2025-04-01', 10));
    expect(urls2025).not.toContain(platinumConsolidatedSummaryUrl('2025-04-01', 14));
  });

  it('parses Platinum PDF summaries, marks unmarked summaries uncertified vs Clinton 2023 official, and applies Williamson allowOfficeSizeFallback', async () => {
    const buildPdf = async (lines: readonly string[]): Promise<Uint8Array> => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const page = doc.addPage([612, 792]);
      let y = 750;
      for (const line of lines) {
        page.drawText(line, { x: 40, y, size: 9, font });
        y -= 14;
      }
      return new Uint8Array(await doc.save());
    };

    // Unmarked Williamson County 2023 Platinum PDF omitting Vote For counts.
    const williamsonPdf = await buildPdf([
      '2023 Consolidated Election',
      'Summary Results Report',
      'Village of Crainville Trustees',
      'Candidate TOTAL',
      'Alice One 220',
      'Bob Two 190',
      'Carol Three 180',
      'David Four 95',
      'Total Votes Cast 685',
    ]);

    const parsedPdf = await parsePlatinumSummaryExport(williamsonPdf, {
      jurisdiction: 'Williamson County',
      electionDate: '2023-04-04',
      requireOfficial: false,
    });
    expect(parsedPdf.isOfficial).toBe(false);
    expect(parsedPdf.tallies).toHaveLength(1);
    expect(parsedPdf.tallies[0]?.magnitude).toBeNull();

    // Unmarked DeKalb/Williamson stay uncertified; Clinton 2023 is backed by official county abstract.
    const williamsonStored = {
      date: '2023-04-04',
      objectKey: 'datasets/il-platinum-results-20230404/2023-05-01/17199-williamson-51-2023_ce.pdf',
      url: platinumConsolidatedSummaryUrl('2023-04-04', 51),
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2023-05-01T12:00:00.000Z',
    };
    const clintonStored = {
      date: '2023-04-04',
      objectKey: 'datasets/il-platinum-results-20230404/2023-05-01/17027-clinton-10-2023_ce.pdf',
      url: platinumConsolidatedSummaryUrl('2023-04-04', 10),
      sha256: 'b'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2023-05-01T12:00:00.000Z',
    };
    expect(await ilPlatinumResults.certifiedStored?.(williamsonStored, williamsonPdf)).toBe(false);
    expect(await ilPlatinumResults.certifiedStored?.(clintonStored, williamsonPdf)).toBe(true);

    // End-to-end runStateResults: Williamson omits Vote For -> allowOfficeSizeFallback uses office seats (3),
    // and row stays uncertified because the Platinum summary prints no official mark!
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
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env,
      now: new Date('2026-12-26T18:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captureLogger().log,
    });
    const key = exportKey(
      ilPlatinumResults,
      '2023-04-04',
      '2023-05-01',
      '17199-williamson-51-2023_ce.pdf',
    );
    const written = await bucket.putBytes(key, williamsonPdf, 'application/pdf');
    await bucket.putJson(
      `${key}.json`,
      {
        url: platinumConsolidatedSummaryUrl('2023-04-04', 51),
        fetched_at: '2023-05-01T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const units: readonly UnitIndexEntry[] = [
      {
        key: 'census:170199',
        kind: 'county',
        name: 'Williamson County',
        folded: foldUnitName('Williamson County', []),
        countyGeoids: ['17199'],
        active: true,
      },
      {
        key: 'census:171991',
        kind: 'city',
        name: 'Crainville Village',
        folded: foldUnitName('Crainville Village', []),
        countyGeoids: ['17199'],
        active: true,
      },
    ];
    const parseContext: ParseContext = {
      state: 'IL',
      today: ctx.today,
      checkedAt: ctx.now.toISOString(),
      jurisdictions: [
        { key: 'census:170199', kind: 'county', name: 'Williamson County', parentKey: null },
        {
          key: 'census:171991',
          kind: 'city',
          name: 'Crainville Village',
          parentKey: 'census:170199',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'il-crainville-village-board-of-trustees',
          title: 'Crainville Village Board of Trustees',
          jurisdictionKey: 'census:171991',
          districtKey: 'tiger:place:1717120',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const inventory: InventoryResolveContext = { rules: [], units, offices: [] };

    const offlinePlatinum = {
      ...ilPlatinumResults,
      listDates: () => Promise.resolve([]),
      expectedExportUrls: undefined,
      fetchDate: () => Promise.resolve(null),
    };

    const outcome = await runStateResults(ctx, 'IL', {
      parseContext,
      certificationByElectionKey: new Map(),
      inventory,
      sources: [offlinePlatinum],
    });
    expect(outcome.rows).toHaveLength(1);
    const [row] = outcome.rows;
    expect(row?.office_key).toBe('il-crainville-village-board-of-trustees');
    expect(row?.certified).toBe(false);
    // Without a printed Vote-For count, no winners are guessed from full board size.
    expect((row?.candidates ?? []).filter((c) => c.winner)).toEqual([]);
  });
});

describe('real saved fixtures: GBS legacy/modern & Platinum PDF summaries', () => {
  it('parses real Cass County GBS manifest (modern 2026 JSON + legacy 2025/2023 HTML) while excluding unofficial 5910', async () => {
    const manifestSample = await readSavedSample(join(FIXTURES_DIR, 'il-gbs-cass-manifest.json'));
    const baseUrl = manifestSample.meta.url;

    const e2026 = parseGbsManifest(manifestSample.bytes, {
      baseUrl,
      expectedElectionDate: '2026-11-03',
      officialOnly: true,
    });
    expect(e2026).toHaveLength(1);
    expect(e2026[0]?.resultsUrl).toBe(
      'https://cass.results.gbsvote.com/results/cass/2026-general/current/results.json',
    );
    expect(e2026[0]?.jurisdiction).toBe('Cass County');

    const e2025 = parseGbsManifest(manifestSample.bytes, {
      baseUrl,
      expectedElectionDate: '2025-04-01',
      officialOnly: true,
    });
    expect(e2025).toHaveLength(1);
    expect(e2025[0]?.resultsUrl).toContain(
      '7035_april-1-2025-consolidated-election-official-results.html',
    );

    // Cass 2023 selects Final Results report 5957 and excludes unofficial zero report 5910.
    const e2023 = parseGbsManifest(manifestSample.bytes, {
      baseUrl,
      expectedElectionDate: '2023-04-04',
      officialOnly: true,
    });
    expect(e2023).toHaveLength(1);
    expect(e2023[0]?.resultsUrl).toContain('5957_final-results-april-4-2023-consolidated.html');
    expect(e2023[0]?.resultsUrl).not.toContain('5910');
  });

  it('parses real Cass County GBS 2025 ASP HTML, 2023 GEMS HTML, and 2026 JSON fixtures and refuses pre-election zero GEMS reports', async () => {
    const html2025 = await readSavedSample(join(FIXTURES_DIR, 'il-gbs-cass-2025.html'));
    const res2025 = parseGbsResults(html2025.bytes, {
      expectedElectionDate: '2025-04-01',
      requireOfficial: true,
    });
    expect(res2025.platform).toBe('gbs');
    expect(res2025.isOfficial).toBe(true);
    expect(res2025.jurisdiction).toBe('Cass County');
    expect(res2025.tallies.length).toBeGreaterThanOrEqual(4);
    expect(res2025.tallies.some((t) => (t.magnitude ?? 0) >= 2)).toBe(true);
    // Trailing parenthetical party or county tags are stripped from candidate names, with party
    // labels moved into `partyText` and repeated spaces collapsed.
    for (const tally of res2025.tallies) {
      for (const candidate of tally.candidates) {
        expect(candidate.name).not.toMatch(/\([^)]+\)\s*$/u);
        expect(candidate.name).not.toMatch(/\s{2,}/u);
      }
    }
    const ashland = res2025.tallies.find((t) => /ASHLAND/iu.test(t.contestName));
    expect(ashland?.candidates.every((c) => c.partyText === 'Independent')).toBe(true);
    const regional = res2025.tallies.find((t) => /UNEXPIRED 4-YEAR/iu.test(t.contestName));
    expect(regional?.candidates[0]?.partyText).toBeNull();

    const gems2023 = await readSavedSample(join(FIXTURES_DIR, 'il-gbs-cass-2023-gems.html'));
    const res2023 = parseGbsHtml(gems2023.bytes, {
      expectedElectionDate: '2023-04-04',
      requireOfficial: true,
    });
    expect(res2023.isOfficial).toBe(true);
    expect(res2023.jurisdiction).toBe('Cass County');
    expect(res2023.tallies.length).toBeGreaterThanOrEqual(5);
    expect(res2023.tallies.some((t) => t.magnitude === 3)).toBe(true);

    // Pre-election zero-ballot GEMS report (5910 layout) must be refused when requireOfficial=true.
    const zeroGems = new TextDecoder()
      .decode(gems2023.bytes)
      .replace('FINAL RESULTS', 'UNOFFICIAL RESULTS')
      .replace('04/18/23', '03/22/23')
      .replace('Cards Cast 1348', 'Cards Cast 0')
      .replace('Num. Reporting 21    100.00%', 'Num. Reporting 0    0.00%');
    expect(() =>
      parseGbsHtml(zeroGems, { expectedElectionDate: '2023-04-04', requireOfficial: true }),
    ).toThrow(ResultsFormatError);

    const json2026 = await readSavedSample(join(FIXTURES_DIR, 'il-gbs-cass-2026.json'));
    const res2026 = parseGbsResults(json2026.bytes, {
      expectedElectionDate: '2026-11-03',
      requireOfficial: true,
    });
    expect(res2026.isOfficial).toBe(true);
    expect(res2026.jurisdiction).toBe('Cass County');
    expect(res2026.tallies.length).toBeGreaterThanOrEqual(4);
    expect(await ilRegionalEnrResults.listDates({} as never)).toEqual([
      '2023-04-04',
      '2025-04-01',
      '2026-11-03',
    ]);
  });

  it('parses real Pike and Fayette Platinum PDF fixtures, strips embedded bold/layout markup, and preserves Vote For vs null magnitude', async () => {
    expect(stripPlatinumMarkup('<div style="text-align: center;"><b>FOR MAYOR</b></div>')).toBe(
      'FOR MAYOR',
    );
    expect(stripPlatinumMarkup('CITY OF BREESE&lt;NL&gt;WARD 1</b')).toBe('CITY OF BREESE WARD 1');

    const pikeSample = await readSavedSample(join(FIXTURES_DIR, 'il-platinum-pike-2025.pdf'));
    const pikeRes = await parsePlatinumSummaryExport(pikeSample.bytes, {
      jurisdiction: 'Pike County',
      electionDate: '2025-04-01',
      requireOfficial: false,
    });
    expect(pikeRes.platform).toBe('platinum');
    expect(pikeRes.isOfficial).toBe(false);
    expect(pikeRes.tallies.length).toBeGreaterThanOrEqual(8);
    // Pike 2025 omits Vote For counts: magnitude stays null (never guessed) and all HTML bold tags are stripped.
    expect(pikeRes.tallies.every((t) => t.magnitude === null)).toBe(true);
    expect(
      pikeRes.tallies.every(
        (t) =>
          !/<[a-z/]/iu.test(t.contestName) && t.candidates.every((c) => !/<[a-z/]/iu.test(c.name)),
      ),
    ).toBe(true);
    expect(pikeRes.tallies.some((t) => t.contestName === 'CITY OF BARRY FOR MAYOR')).toBe(true);

    const fayetteSample = await readSavedSample(join(FIXTURES_DIR, 'il-platinum-fayette-2025.pdf'));
    const fayetteRes = await parsePlatinumSummaryExport(fayetteSample.bytes, {
      jurisdiction: 'Fayette County',
      electionDate: '2025-04-01',
      requireOfficial: false,
    });
    expect(fayetteRes.platform).toBe('platinum');
    expect(fayetteRes.isOfficial).toBe(false);
    expect(fayetteRes.tallies.length).toBeGreaterThanOrEqual(10);
    // Fayette prints word-form Vote For counts (Vote for ONE, etc.) and <P>/</NL> tags that must be stripped cleanly.
    expect(fayetteRes.tallies.every((t) => t.magnitude !== null && t.magnitude >= 1)).toBe(true);
    expect(
      fayetteRes.tallies.every(
        (t) =>
          !/<[a-z/]/iu.test(t.contestName) && t.candidates.every((c) => !/<[a-z/]/iu.test(c.name)),
      ),
    ).toBe(true);
    expect(
      fayetteRes.tallies.some((t) => t.contestName === 'CITY OF ST. ELMO WARD 1 FOR ALDERPERSON'),
    ).toBe(true);
  });
});
