import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { ParseContext } from '../../filings/types.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { InventoryResolveContext } from './contest.ts';
import {
  PLATINUM_IL_COUNTIES,
  ilPlatinumResults,
  isIlEnrOfficialStatus,
  parseGbsManifest,
  parseGbsResults,
  parseLibertyEnr,
  parseLibertyHtml,
  parseLibertyJson,
  parsePlatinumSummary,
  parsePlatinumSummaryExport,
  parsePlatinumSummaryIndex,
  platinumConsolidatedSummaryUrl,
} from './il-regional-enr.ts';
import { runStateResults } from './index.ts';
import { ExportSidecarSchema, exportKey } from './store.ts';
import { ResultsFormatError } from './types.ts';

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

  it('registers all ten verified Platinum April 2023/2025 counties and excludes Adams 54 for 2023', async () => {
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
    ]);
    expect(PLATINUM_IL_COUNTIES.some((c) => c.platinumId === 54)).toBe(false);
    expect(await ilPlatinumResults.listDates({} as never)).toEqual(['2023-04-04', '2025-04-01']);

    const urls2023 = ilPlatinumResults.expectedExportUrls?.('2023-04-04') ?? [];
    expect(urls2023).toHaveLength(10);
    expect(urls2023).toContain(
      'https://platinumelectionresults.com/history/reports/summary/2023_ce/66',
    );
    expect(urls2023).toContain(
      'https://platinumelectionresults.com/history/reports/summary/2023_ce/51',
    );

    // Clinton 2025 and Wayne 2025 are served by signed county abstracts in il-county-results, not Platinum.
    const urls2025 = ilPlatinumResults.expectedExportUrls?.('2025-04-01') ?? [];
    expect(urls2025).toHaveLength(8);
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
