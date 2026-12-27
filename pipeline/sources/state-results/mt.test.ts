import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  MT_COUNTIES,
  MT_DEFAULT_URL,
  MT_RESULT_CATEGORIES,
  SOURCE,
  SOURCE_IDS,
  mtCategoryUrl,
  mtCountyNameFromStored,
  mtCountyResults,
  mtCountyUrl,
  parseMtCountyHtml,
  parseMtElectionDate,
  parseMtHtml,
  splitMtJoinedCountyTitle,
} from './mt.ts';
import { ResultsFormatError } from './types.ts';

const SYNTHETIC_DEFAULT_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <input type="hidden" id="hidElectionType" value="General" />
  <input type="hidden" id="hidElectionDate" value="11/3/2026" />
</body>
</html>`;

const SYNTHETIC_FED_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <input type="hidden" id="hidElectionType" value="General" />
  <input type="hidden" id="hidElectionDate" value="11/3/2026" />
  <div class="header-title">
    <h1>2026</h1>
    <h2>General Election - November 3, 2026</h2>
  </div>
  <div class="wrapper-inside wrapper-border">
    <div>
      <div class="display-results-box-wrapper">
        <div class="display-results-box-a">
          <h1>UNITED STATES SENATOR</h1>
        </div>
      </div>
      <div class="section group">
        <div class="col display-results-box-d wide-28">
          <h1>CANDIDATE ALPHA</h1>
          <h2 class="Republican">Republican</h2>
        </div>
        <div class="col display-results-box-f">
          <h1>240,100</h1>
        </div>
      </div>
      <div class="section group">
        <div class="col display-results-box-d wide-28">
          <h1>CANDIDATE BETA</h1>
          <h2 class="Democrat">Democrat</h2>
        </div>
        <div class="col display-results-box-f">
          <h1>198,450</h1>
        </div>
      </div>
      <div class="display-results-box-wrapper">
        <div class="display-results-box-a">
          <h1>SUPREME COURT JUSTICE #4</h1>
        </div>
      </div>
      <div class="section group">
        <div class="col display-results-box-d">
          <h1>JUDGE GAMMA</h1>
          <h2 class="Non-Partisan">Non-Partisan</h2>
        </div>
        <div class="col display-results-box-f">
          <h1>275,000</h1>
        </div>
      </div>
      <div class="section group">
        <div class="col display-results-box-d">
          <h1>JUDGE DELTA</h1>
          <h2 class="Non-Partisan">Non-Partisan</h2>
        </div>
        <div class="col display-results-box-f">
          <h1>188,000</h1>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;

describe('mt-results', () => {
  it('registers as an active multi-page export matching sources.yaml', async () => {
    expect(SOURCE_IDS).toEqual(['mt-results', 'mt-county-results']);
    const sources = await loadSources();
    const entry = sources.find((s) => s.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'MT', results_host: true });
    expect(entry?.hosts).toContain('electionresults.mt.gov');
    const countyEntry = sources.find((s) => s.id === mtCountyResults.id);
    expect(countyEntry).toMatchObject({ state: 'MT', results_host: true });
    expect(countyEntry?.hosts).toContain('electionresults.mt.gov');
    expect(SOURCE).toMatchObject({
      id: 'mt-results',
      state: 'MT',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      severalPerDate: true,
      parserVersion: 2,
    });
    expect(mtCountyResults).toMatchObject({
      id: 'mt-county-results',
      state: 'MT',
      status: 'export',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
    });
  });

  it('extracts the active election ISO date from hidElectionDate', () => {
    expect(parseMtElectionDate(SYNTHETIC_DEFAULT_HTML)).toBe('2026-11-03');
    expect(parseMtElectionDate('<html><body>No date</body></html>')).toBeNull();
  });

  it('parses statewide contest blocks, parties, nonpartisan seats, and formatted vote counts', () => {
    const tallies = parseMtHtml(SYNTHETIC_FED_HTML);
    expect(tallies).toEqual([
      {
        contestName: 'SUPREME COURT JUSTICE #4',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election - November 3, 2026',
        magnitude: null,
        candidates: [
          { name: 'JUDGE DELTA', partyText: null, votes: 188000, writeIn: false },
          { name: 'JUDGE GAMMA', partyText: null, votes: 275000, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'UNITED STATES SENATOR',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election - November 3, 2026',
        magnitude: null,
        candidates: [
          { name: 'CANDIDATE ALPHA', partyText: 'Republican', votes: 240100, writeIn: false },
          { name: 'CANDIDATE BETA', partyText: 'Democrat', votes: 198450, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('lists the active date and downloads all category pages for that date', async () => {
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === MT_DEFAULT_URL) {
        return { kind: 'body', contentType: 'text/html', body: SYNTHETIC_DEFAULT_HTML };
      }
      if (url.includes('/resultsSW.aspx?type=')) {
        return { kind: 'body', contentType: 'text/html', body: SYNTHETIC_FED_HTML };
      }
      return undefined;
    });
    await expect(SOURCE.listDates(ctx)).resolves.toEqual(['2026-11-03']);
    const stored = await SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(stored?.url).toBe(mtCategoryUrl('FED', 'CTY'));
    expect(fetcher.requests.filter((r) => r.url.includes('/resultsSW.aspx'))).toHaveLength(
      MT_RESULT_CATEGORIES.length,
    );
    await expect(SOURCE.fetchDate(ctx, '2024-11-05', null)).resolves.toBeNull();
  });

  it('rejects unrelated HTML with ResultsFormatError', async () => {
    await expect(
      SOURCE.parse(new TextEncoder().encode('<html><body>Unrelated</body></html>'), '2026-11-03'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('covers all 56 Montana counties, scopes local contests by county, and skips retention and study questions', async () => {
    expect(MT_COUNTIES).toHaveLength(56);
    expect(MT_COUNTIES[27]).toEqual({ code: '28', name: 'Madison County' });
    expect(MT_COUNTIES[28]).toEqual({ code: '29', name: 'McCone County' });
    expect(MT_COUNTIES[55]).toEqual({ code: '56', name: 'Yellowstone County' });
    expect(mtCountyUrl('56')).toBe(
      'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=56&map=CTY',
    );
    expect(
      mtCountyNameFromStored({
        url: mtCountyUrl('56'),
        objectKey: 'results/mt-county-results/2026-11-03/mt-cty-56.html',
      }),
    ).toBe('Yellowstone County');

    const countyHtml = `<!DOCTYPE html>
<html lang="en">
<body>
  <input type="hidden" id="hidElectionType" value="General" />
  <input type="hidden" id="hidElectionDate" value="11/3/2026" />
  <div class="header-title"><h1>2026</h1><h2>General Election - November 3, 2026</h2></div>
  <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>COUNTY COMMISSIONER DISTRICT 1</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>CANDIDATE ONE</h1><h2>Republican</h2></div><div class="col display-results-box-f"><h1>42,100</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>CANDIDATE TWO</h1><h2>Democrat</h2></div><div class="col display-results-box-f"><h1>31,500</h1></div></div>
  <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>DISTRICT COURT JUDGE RETENTION</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>YES</h1><h2>Non-Partisan</h2></div><div class="col display-results-box-f"><h1>55,000</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>NO</h1><h2>Non-Partisan</h2></div><div class="col display-results-box-f"><h1>12,000</h1></div></div>
  <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>LOCAL GOVERNMENT REVIEW STUDY COMMISSION</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>FOR</h1><h2>Non-Partisan</h2></div><div class="col display-results-box-f"><h1>38,000</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>AGAINST</h1><h2>Non-Partisan</h2></div><div class="col display-results-box-f"><h1>30,000</h1></div></div>
</body>
</html>`;

    const tallies = parseMtCountyHtml(countyHtml, 'Yellowstone County');
    expect(tallies).toHaveLength(1);
    expect(tallies[0]).toMatchObject({
      contestName: 'COUNTY COMMISSIONER DISTRICT 1',
      jurisdictionText: 'Yellowstone County',
      candidates: [
        { name: 'CANDIDATE ONE', partyText: 'Republican', votes: 42100, writeIn: false },
        { name: 'CANDIDATE TWO', partyText: 'Democrat', votes: 31500, writeIn: false },
      ],
    });
    expect(mtCountyResults.expectedExportUrls?.('2026-11-03')).toHaveLength(56);
    const parsedStored = await mtCountyResults.parseStored?.(
      {
        date: '2026-11-03',
        url: mtCountyUrl('56'),
        objectKey: 'results/mt-county-results/2026-11-03/mt-cty-56.html',
        fetchedAt: '2026-11-10T00:00:00.000Z',
        sha256: '0'.repeat(64),
        etag: null,
        lastModified: null,
      },
      new TextEncoder().encode(countyHtml),
    );
    expect(parsedStored).toHaveLength(1);
    expect(parsedStored?.[0]?.jurisdictionText).toBe('Yellowstone County');
  });

  it('splits joined Montana county office headings while preserving Clerk & Recorder and dropping Election Administrator', () => {
    expect(splitMtJoinedCountyTitle('SHERIFF/CORONER')).toEqual(['SHERIFF', 'CORONER']);
    expect(splitMtJoinedCountyTitle('COUNTY TREASURER & SUPT OF SCHOOLS')).toEqual([
      'COUNTY TREASURER',
      'SUPT OF SCHOOLS',
    ]);
    expect(
      splitMtJoinedCountyTitle('COUNTY CLERK AND RECORDER/ASSESSOR/ELECTION ADMINISTRATOR'),
    ).toEqual(['COUNTY CLERK AND RECORDER', 'ASSESSOR']);
    expect(
      splitMtJoinedCountyTitle('COUNTY CLERK & RECORDER/SURVEYOR/AUDITOR/PUBLIC ADMINISTRATOR'),
    ).toEqual(['COUNTY CLERK & RECORDER', 'SURVEYOR', 'AUDITOR', 'PUBLIC ADMINISTRATOR']);
    expect(
      splitMtJoinedCountyTitle('CLERK & RECORDER/ ELECTION ADMINISTRATOR/ CLERK OF DISTRICT COURT'),
    ).toEqual(['CLERK & RECORDER', 'CLERK OF DISTRICT COURT']);
    expect(splitMtJoinedCountyTitle('SHERIFF/CORONER (UNEXPIRED TERM)')).toEqual([
      'SHERIFF (UNEXPIRED TERM)',
      'CORONER (UNEXPIRED TERM)',
    ]);
    expect(splitMtJoinedCountyTitle('CLERK & RECORDER')).toEqual(['CLERK & RECORDER']);

    const joinedHtml = `<!DOCTYPE html>
<html lang="en">
<body>
  <input type="hidden" id="hidElectionType" value="General" />
  <input type="hidden" id="hidElectionDate" value="11/3/2026" />
  <div class="header-title"><h1>2026</h1><h2>General Election - November 3, 2026</h2></div>
  <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>COUNTY CLERK &amp; RECORDER/SURVEYOR/AUDITOR/PUBLIC ADMINISTRATOR</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>CANDIDATE JOINT</h1><h2>Republican</h2></div><div class="col display-results-box-f"><h1>14,200</h1></div></div>
</body>
</html>`;
    const tallies = parseMtCountyHtml(joinedHtml, 'Lake County');
    expect(tallies.map((t) => t.contestName)).toEqual([
      'AUDITOR',
      'COUNTY CLERK & RECORDER',
      'PUBLIC ADMINISTRATOR',
      'SURVEYOR',
    ]);
    for (const tally of tallies) {
      expect(tally.jurisdictionText).toBe('Lake County');
      expect(tally.jointContestKey).toBe(
        'COUNTY CLERK & RECORDER/SURVEYOR/AUDITOR/PUBLIC ADMINISTRATOR',
      );
      expect(tally.candidates[0]?.name).toBe('CANDIDATE JOINT');
    }
    expect(mtCountyResults.parserVersion).toBe(2);
  });
});
