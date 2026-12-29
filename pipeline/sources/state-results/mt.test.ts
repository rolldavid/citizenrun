import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  MT_CANDIDATE_NAME_MAX,
  MT_COUNTIES,
  MT_DEFAULT_URL,
  MT_RESULT_CATEGORIES,
  MT_SPARSE_COUNTY_RESULT_CODES,
  SOURCE,
  SOURCE_IDS,
  aggregateMtCountyDateExports,
  isMtBallotMeasureOptions,
  isMtSparseCountyResultPage,
  mtCategoryUrl,
  mtCountyNameFromStored,
  MT_JUDICIAL_DISTRICT_COUNTIES,
  mtCountyResults,
  parseMtDistrictJudgeSeat,
  parseMtRetentionHeading,
  mtCountyUrl,
  parseMtCountyHtml,
  parseMtElectionDate,
  parseMtHtml,
  parseMtHtmlWithReport,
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
      parserVersion: 4,
    });
    expect(mtCountyResults).toMatchObject({
      id: 'mt-county-results',
      state: 'MT',
      status: 'export',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
      parserVersion: 3,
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
    expect(mtCountyResults.parserVersion).toBe(3);
  });

  it('parses Montana judicial retention headings and district judge seat numbers cleanly', () => {
    expect(
      parseMtRetentionHeading(
        'Shall Judge SHANE A VANNATTA of the DISTRICT COURT JUDGE DISTRICT 4, DEPT 5 of the state of Montana be retained in office for another term?',
      ),
    ).toEqual({
      judge: 'SHANE A VANNATTA',
      office: 'DISTRICT COURT JUDGE DISTRICT 4, DEPT 5',
    });
    expect(
      parseMtRetentionHeading(
        'Shall Judge JOHN A MERCER of the DISTRICT COURT JUDGE DISTRICT 20, DEPT 2 UNEXPIRED of the state of Montana be retained in office for another term?',
      ),
    ).toEqual({
      judge: 'JOHN A MERCER',
      office: 'DISTRICT COURT JUDGE DISTRICT 20, DEPT 2 UNEXPIRED',
    });
    expect(
      parseMtRetentionHeading(
        'Shall Judge KATHLEEN (KATHY) ROSENCRANZ of the JUSTICE OF THE PEACE of the state of Montana be retained in office for another term?',
      ),
    ).toEqual({
      judge: 'KATHLEEN (KATHY) ROSENCRANZ',
      office: 'JUSTICE OF THE PEACE',
    });
    expect(
      parseMtRetentionHeading(
        'Shall Judge BEN F. PEZDARK of the JUSTICE OF THE PEACE COURT #1 of the state of Montana be retained in office for another term?',
      ),
    ).toEqual({
      judge: 'BEN F. PEZDARK',
      office: 'JUSTICE OF THE PEACE COURT #1',
    });
    expect(
      parseMtRetentionHeading(
        'Shall Justice EXAMPLE JUDGE of the SUPREME COURT JUSTICE #2 of the state of Montana be retained in office for another term?',
      ),
    ).toEqual({
      judge: 'EXAMPLE JUDGE',
      office: 'SUPREME COURT JUSTICE #2',
    });
    expect(parseMtRetentionHeading('DISTRICT COURT JUDGE RETENTION')).toBeNull();
    expect(parseMtRetentionHeading('Shall the city adopt a mill levy?')).toBeNull();

    expect(parseMtDistrictJudgeSeat('DISTRICT COURT JUDGE DISTRICT 4, DEPT 5')).toEqual({
      district: 4,
      department: 5,
    });
    expect(parseMtDistrictJudgeSeat('DISTRICT COURT JUDGE DISTRICT 20, DEPT 2 UNEXPIRED')).toEqual({
      district: 20,
      department: 2,
    });
    expect(parseMtDistrictJudgeSeat('JUSTICE OF THE PEACE DEPT. #1')).toBeNull();

    // Every Montana county belongs to exactly one of the 22 statutory judicial districts.
    const allDistrictCounties = Object.values(MT_JUDICIAL_DISTRICT_COUNTIES).flat();
    expect(Object.keys(MT_JUDICIAL_DISTRICT_COUNTIES)).toHaveLength(22);
    expect(allDistrictCounties).toHaveLength(56);
    expect(new Set(allDistrictCounties).size).toBe(56);
    expect([...allDistrictCounties].sort()).toEqual(MT_COUNTIES.map((c) => c.name).sort());
  });

  it('parses judicial retention ballots on statewide JUD and county CTYALL pages while still skipping ballot questions', () => {
    const html = `<!DOCTYPE html>
<html lang="en">
<body>
  <input type="hidden" id="hidElectionType" value="General" />
  <input type="hidden" id="hidElectionDate" value="11/3/2026" />
  <div class="header-title"><h1>2026</h1><h2>General Election - November 3, 2026</h2></div>
  <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>Shall Judge SHANE A VANNATTA of the DISTRICT COURT JUDGE DISTRICT 4, DEPT 5 of the state of Montana be retained in office for another term?</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>YES</h1><h2></h2></div><div class="col display-results-box-f"><h1>44,089</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>NO</h1><h2></h2></div><div class="col display-results-box-f"><h1>9,206</h1></div></div>
  <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>Shall Judge ALEX BEAL of the JUSTICE OF THE PEACE DEPARTMENT 1 of the state of Montana be retained in office for another term?</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>YES</h1><h2></h2></div><div class="col display-results-box-f"><h1>45,583</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>NO</h1><h2></h2></div><div class="col display-results-box-f"><h1>6,994</h1></div></div>
  <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>Shall the county approve a park mill levy?</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>YES</h1><h2></h2></div><div class="col display-results-box-f"><h1>12,000</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>NO</h1><h2></h2></div><div class="col display-results-box-f"><h1>10,000</h1></div></div>
</body>
</html>`;

    const countyTallies = parseMtCountyHtml(html, 'Missoula County');
    expect(countyTallies).toEqual([
      {
        contestName: 'DISTRICT COURT JUDGE DISTRICT 4, DEPT 5',
        jurisdictionText: 'Missoula County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election - November 3, 2026',
        magnitude: null,
        candidates: [
          { name: 'NO', partyText: null, votes: 9206, writeIn: false },
          { name: 'YES', partyText: null, votes: 44089, writeIn: false },
        ],
        writeInTotal: 0,
        retentionCandidate: 'SHANE A VANNATTA',
      },
      {
        contestName: 'JUSTICE OF THE PEACE DEPARTMENT 1',
        jurisdictionText: 'Missoula County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election - November 3, 2026',
        magnitude: null,
        candidates: [
          { name: 'NO', partyText: null, votes: 6994, writeIn: false },
          { name: 'YES', partyText: null, votes: 45583, writeIn: false },
        ],
        writeInTotal: 0,
        retentionCandidate: 'ALEX BEAL',
      },
    ]);

    const statewideTallies = parseMtHtml(html);
    expect(statewideTallies.find((t) => t.retentionCandidate === 'SHANE A VANNATTA')).toMatchObject(
      {
        contestName: 'DISTRICT COURT JUDGE DISTRICT 4, DEPT 5',
        jurisdictionText: null,
        retentionCandidate: 'SHANE A VANNATTA',
      },
    );
  });

  it('aggregates multi-county District Court Judge retention votes across all counties in the judicial district and withholds incomplete districts', () => {
    const mkStored = (code: string) => ({
      date: '2026-11-03',
      url: mtCountyUrl(code),
      objectKey: `results/mt-county-results/2026-11-03/mt-cty-${code}.html`,
      sha256: '0'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-27T00:00:00.000Z',
    });
    const mkRetentionHtml = (blocks: readonly { heading: string; yes: number; no: number }[]) =>
      `<!DOCTYPE html><html><body>
        <input type="hidden" id="hidElectionType" value="General" />
        <input type="hidden" id="hidElectionDate" value="11/3/2026" />
        <div class="header-title"><h1>2026</h1><h2>General Election - November 3, 2026</h2></div>
        ${blocks
          .map(
            (b) => `
          <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>${b.heading}</h1></div></div>
          <div class="section group"><div class="col display-results-box-d"><h1>YES</h1><h2></h2></div><div class="col display-results-box-f"><h1>${String(b.yes)}</h1></div></div>
          <div class="section group"><div class="col display-results-box-d"><h1>NO</h1><h2></h2></div><div class="col display-results-box-f"><h1>${String(b.no)}</h1></div></div>`,
          )
          .join('')}
      </body></html>`;

    const mineralHtml = mkRetentionHtml([
      {
        heading:
          'Shall Judge SHANE A VANNATTA of the DISTRICT COURT JUDGE DISTRICT 4, DEPT 5 of the state of Montana be retained in office for another term?',
        yes: 1524,
        no: 582,
      },
    ]);
    const missoulaHtml = mkRetentionHtml([
      {
        heading:
          'Shall Judge SHANE A VANNATTA of the DISTRICT COURT JUDGE DISTRICT 4, DEPT 5 of the state of Montana be retained in office for another term?',
        yes: 44089,
        no: 9206,
      },
      {
        heading:
          'Shall Judge ALEX BEAL of the JUSTICE OF THE PEACE DEPARTMENT 1 of the state of Montana be retained in office for another term?',
        yes: 45583,
        no: 6994,
      },
    ]);
    const lakeOnlyHtml = mkRetentionHtml([
      {
        heading:
          'Shall Judge MOLLY OWEN of the DISTRICT COURT JUDGE DISTRICT 20, DEPT 1 of the state of Montana be retained in office for another term?',
        yes: 10543,
        no: 1841,
      },
      {
        heading:
          'Shall Judge RICK SCHOENING of the JUSTICE OF THE PEACE of the state of Montana be retained in office for another term?',
        yes: 10181,
        no: 1988,
      },
    ]);

    // District 4 (Mineral + Missoula) is complete -> summed into one districtwide tally;
    // District 20 (Lake only, missing Sanders) is incomplete -> withheld, while Lake's JP stays.
    const aggregated = aggregateMtCountyDateExports([
      {
        stored: mkStored('31'),
        tallies: parseMtCountyHtml(mineralHtml, 'Mineral County'),
        certifiedStated: true,
      },
      {
        stored: mkStored('32'),
        tallies: parseMtCountyHtml(missoulaHtml, 'Missoula County'),
        certifiedStated: true,
      },
      {
        stored: mkStored('24'),
        tallies: parseMtCountyHtml(lakeOnlyHtml, 'Lake County'),
        certifiedStated: true,
      },
    ]);

    const allTallies = aggregated.flatMap((entry) => entry.tallies);
    expect(allTallies).toHaveLength(3);
    const vannatta = allTallies.find((t) => t.retentionCandidate === 'SHANE A VANNATTA');
    expect(vannatta).toEqual({
      contestName: 'DISTRICT COURT JUDGE DISTRICT 4, DEPT 5',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election - November 3, 2026',
      magnitude: null,
      candidates: [
        { name: 'NO', partyText: null, votes: 9788, writeIn: false },
        { name: 'YES', partyText: null, votes: 45613, writeIn: false },
      ],
      writeInTotal: 0,
      retentionCandidate: 'SHANE A VANNATTA',
    });
    expect(allTallies.find((t) => t.retentionCandidate === 'MOLLY OWEN')).toBeUndefined();
    expect(allTallies.find((t) => t.retentionCandidate === 'ALEX BEAL')?.jurisdictionText).toBe(
      'Missoula County',
    );
    expect(
      allTallies.find((t) => t.retentionCandidate === 'RICK SCHOENING')?.jurisdictionText,
    ).toBe('Lake County');
  });

  it('flags Meagher, Petroleum, and Roosevelt as sparse county result pages so omitted races are not treated as empty seats', () => {
    expect([...MT_SPARSE_COUNTY_RESULT_CODES].sort()).toEqual(['30', '35', '43']);
    expect(isMtSparseCountyResultPage('30')).toBe(true);
    expect(isMtSparseCountyResultPage('Meagher County')).toBe(true);
    expect(isMtSparseCountyResultPage('Petroleum')).toBe(true);
    expect(isMtSparseCountyResultPage('Roosevelt County')).toBe(true);
    expect(isMtSparseCountyResultPage('Missoula County')).toBe(false);
    expect(isMtSparseCountyResultPage('32')).toBe(false);
  });

  it('omits Montana ballot questions with >300-char or referendum option text without truncating them into candidate names', () => {
    const longOption = `FOR fire services to operate as a unified system under county authority, ${'including career and volunteer departments '.repeat(8)}as proposed by the local study commission.`;
    expect(longOption.length).toBeGreaterThan(MT_CANDIDATE_NAME_MAX);
    expect(isMtBallotMeasureOptions([longOption, 'FOR separate volunteer fire districts.'])).toBe(
      true,
    );
    expect(isMtBallotMeasureOptions(['Forrest A. Grant', 'Nora B. Vance'])).toBe(false);

    const html = `<!DOCTYPE html>
<html lang="en">
<body>
  <input type="hidden" id="hidElectionType" value="General" />
  <input type="hidden" id="hidElectionDate" value="11/3/2026" />
  <div class="header-title"><h1>2026</h1><h2>General Election - November 3, 2026</h2></div>
  <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>COUNTY COMMISSIONER DISTRICT 2</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>ALEX MERCER</h1><h2>Non-Partisan</h2></div><div class="col display-results-box-f"><h1>12,400</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>JORDAN HALE</h1><h2>Non-Partisan</h2></div><div class="col display-results-box-f"><h1>10,900</h1></div></div>
  <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>REVISED FIRE SERVICES (SUB-OPTION 5)</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>${longOption}</h1><h2>Non-Partisan</h2></div><div class="col display-results-box-f"><h1>8,100</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>FOR all volunteer fire departments and rural fire districts to operate independently under state statute.</h1><h2>Non-Partisan</h2></div><div class="col display-results-box-f"><h1>6,200</h1></div></div>
  <div class="display-results-box-wrapper"><div class="display-results-box-a"><h1>NEIGHBORHOOD COUNCILS</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>FOR maintaining the existing Charter language regarding Community Councils.</h1><h2>Non-Partisan</h2></div><div class="col display-results-box-f"><h1>7,500</h1></div></div>
  <div class="section group"><div class="col display-results-box-d"><h1>FOR authorizing formal policies and procedures for Neighborhood Councils.</h1><h2>Non-Partisan</h2></div><div class="col display-results-box-f"><h1>6,800</h1></div></div>
</body>
</html>`;

    const report = parseMtHtmlWithReport(html, { countyName: 'Silver Bow County' });
    expect(report.skippedBallotQuestions).toBe(2);
    expect(report.skippedLongOptions).toBe(1);
    expect(report.tallies).toHaveLength(1);
    expect(report.tallies[0]?.contestName).toBe('COUNTY COMMISSIONER DISTRICT 2');
    expect(report.tallies[0]?.candidates.map((c) => c.name)).toEqual([
      'ALEX MERCER',
      'JORDAN HALE',
    ]);

    // County helper also leaves out both ballot questions cleanly.
    expect(parseMtCountyHtml(html, 'Silver Bow County')).toHaveLength(1);
  });
});
