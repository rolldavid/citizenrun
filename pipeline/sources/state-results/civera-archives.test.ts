import { describe, expect, it } from 'vitest';
import {
  CIVERA_PUBLIC_ARCHIVES,
  assertPublicCiveraHost,
  buildCiveraV1SearchUrl,
  buildCiveraV2DownloadUrl,
  buildCiveraV2SearchUrl,
  classifyCiveraChoice,
  createCiveraArchiveSource,
  isCiveraJunkCandidate,
  isStagingCiveraHost,
  parseCiveraV1Html,
  parseCiveraV1SeatCount,
  parseCiveraV2Csv,
  parseCiveraV2Events,
  parseCiveraV2OfficeIds,
  parseCiveraVendorCsv,
} from './civera-archives.ts';
import type { CiveraArchiveConfig } from './civera-archives.ts';
import { statesCertified } from './store.ts';
import { ResultsFormatError } from './types.ts';

const MARIN_V2: CiveraArchiveConfig = {
  tenant: 'marinca',
  state: 'CA',
  jurisdiction: 'Marin County',
  host: 'pastelections.marincounty.gov',
  version: 'v2',
  newestElection: '2026-11-03',
};

const PEORIA_V1: CiveraArchiveConfig = {
  tenant: 'peoriail',
  state: 'IL',
  jurisdiction: 'Peoria County',
  host: 'electionarchive.peoriaelections.gov',
  version: 'v1',
  newestElection: '2026-03-17',
};

const STAGING_ARCHIVE: CiveraArchiveConfig = {
  tenant: 'adaid',
  state: 'ID',
  jurisdiction: 'Ada County',
  host: 'adaid.elstats2.civera.com',
  version: 'v1',
};

const V2_CSV_26_HEADER = [
  'contest_id',
  'election_id',
  'election_date',
  'election_type',
  'primary_party',
  'question_text',
  'question_type',
  'office_id',
  'office_name',
  'office_modifier',
  'district_id',
  'district_type',
  'district_name',
  'candidate_id',
  'candidate_name',
  'retention_candidate_id',
  'retention_candidate_name',
  'division_id',
  'division_type',
  'division_name',
  'vote_channel',
  'is_winner',
  'number_seats',
  'candidate_party_id',
  'candidate_party_name',
  'votes',
].join(',');

const SYNTHETIC_V2_CSV = [
  V2_CSV_26_HEADER,
  // Marin Water District contest with County + Precinct rows (must sum County level only!)
  // AND Civera junk rows (Registered Voters, Total Votes Cast, Total Ballots Cast, Blanks, Under Votes, Over Votes).
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,1,Registered Voters,,,1,County,Marin County,Total,false,2,,,45000',
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,2,Total Ballots Cast,,,1,County,Marin County,Total,false,2,,,21000',
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,3,Total Votes Cast,,,1,County,Marin County,Total,false,2,,,19500',
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,4,Blanks,,,1,County,Marin County,Total,false,2,,,1200',
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,5,Under Votes,,,1,County,Marin County,Total,false,2,,,250',
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,6,Over Votes,,,1,County,Marin County,Total,false,2,,,50',
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,7,Elena Ruiz,,,1,County,Marin County,Total,true,2,1,Nonpartisan,9200',
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,8,Marcus Hall,,,1,County,Marin County,Total,true,2,1,Nonpartisan,6400',
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,9,Priya Nair,,,1,County,Marin County,Total,false,2,1,Nonpartisan,3800',
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,10,Write-Ins,,,1,County,Marin County,Total,false,2,,,100',
  // Duplicate County row (same key, same votes) -> must deduplicate without double-counting!
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,7,Elena Ruiz,,,1,County,Marin County,Total,true,2,1,Nonpartisan,9200',
  // Precinct breakdown of the same contest -> must NOT be added to County totals!
  '101,10,2026-11-03,General,,, ,50,Water District Director,,501,District,Division 2,7,Elena Ruiz,,,101,Precinct,Pct 1,Total,true,2,1,Nonpartisan,500',
  // Ballot question -> must be skipped.
  '102,10,2026-11-03,General,,Measure A Bond,Local,51,Measure A,,,,,,Yes,,,1,County,Marin County,Total,true,1,,,15000',
  // Suppressed privacy count (*) -> contest must be skipped.
  '103,10,2026-11-03,General,,, ,52,Sanitary District Board,,503,District,Sanitary 1,11,Small District Candidate,,,1,County,Marin County,Total,true,1,,,*',
].join('\n');

const SYNTHETIC_V1_HTML = `<!doctype html>
<html>
<body>
  <table id="search_results_table">
    <tbody>
      <tr class="election_item">
        <td>2025</td>
        <td>City Council Member</td>
        <td>At-Large</td>
        <td>General Election</td>
        <td>
          <div class="contest-note">5 candidates ran for 3 seats</div>
          <table class="candidates">
            <tbody>
              <tr>
                <td class="candidate"><span class="name">Alice Johnson</span> <span class="party">Nonpartisan</span></td>
                <td class="number">4,120</td>
              </tr>
              <tr>
                <td class="candidate"><span class="name">Brian Kowalski</span> <span class="party">Nonpartisan</span></td>
                <td class="number">3,890</td>
              </tr>
              <tr>
                <td class="candidate"><span class="name">Cynthia Reyes</span> <span class="party">(Write-In)</span></td>
                <td class="number">910</td>
              </tr>
              <tr class="non_candidate n_all_other_votes">
                <td class="candidate">All Other Votes</td>
                <td class="number">45</td>
              </tr>
              <tr>
                <td class="candidate"><span class="name">Registered Voters</span></td>
                <td class="number">38,000</td>
              </tr>
              <tr>
                <td class="candidate"><span class="name">Total Ballots Cast</span></td>
                <td class="number">12,400</td>
              </tr>
              <tr>
                <td class="candidate"><span class="name">Total Votes Cast</span></td>
                <td class="number">8,965</td>
              </tr>
              <tr>
                <td class="candidate"><span class="name">Under Votes</span></td>
                <td class="number">300</td>
              </tr>
              <tr>
                <td class="candidate"><span class="name">Over Votes</span></td>
                <td class="number">12</td>
              </tr>
              <tr>
                <td class="candidate"><span class="name">Blanks</span></td>
                <td class="number">88</td>
              </tr>
            </tbody>
          </table>
        </td>
      </tr>
      <tr class="election_item">
        <td>2026</td>
        <td>Precinct Committeeperson</td>
        <td>Ward 4 Precinct 2</td>
        <td>Democratic Primary</td>
        <td>
          <div class="contest-note">2 candidates ran for 1 seat</div>
          <table class="candidates">
            <tbody>
              <tr>
                <td class="candidate"><span class="name">Denise Moore</span> <span class="party">Democratic</span></td>
                <td class="number">215</td>
              </tr>
              <tr>
                <td class="candidate"><span class="name">Evan Brooks</span> <span class="party">Democratic</span></td>
                <td class="number">140</td>
              </tr>
            </tbody>
          </table>
        </td>
      </tr>
      <tr class="election_item">
        <td>2025</td>
        <td>School Bond Referendum</td>
        <td>District 150</td>
        <td>General Election</td>
        <td>
          <table class="candidates">
            <tbody>
              <tr><td class="candidate"><span class="name">Yes</span></td><td class="number">6,000</td></tr>
              <tr><td class="candidate"><span class="name">No</span></td><td class="number">4,000</td></tr>
            </tbody>
          </table>
        </td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;

const SYNTHETIC_VENDOR_CSV = [
  'vendor,tenant,public address,version,newest election,contests 2022-2026 read,note,refusal_on_record',
  'ElectionStats,adaid,only the vendor copy <tenant>.elstats2.civera.com found,v1,20261103,1596,only the vendor staging copy was found; ask the county or vendor before use,',
  'ElectionStats,stagingtest,stagingtest.elstats2.civera.com,v2,20261103,50,,',
  'ElectionStats,contracostaca,pastresults.contracostavote.gov,v2,20260602,245,,',
  'ElectionStats,peoriail,electionarchive.peoriaelections.gov,v1,20260317,1290,,',
  'ElectionStats,deltaco,deltaco.elstats3.civera.com,v2,20260630,151,,',
  'ElectionStats,easthaddamct,public host on easthaddam.org,v1,20260811,66,,',
  'ElectionStats,kentmi,electionstats.kentcountymi.gov,v2,20260804,100,county host refused the download (403); nothing taken,403',
  'SmartResults,orangecaenr,livevoterturnout.com/ENR/<tenant>enr/<n>/,,,,no engine reader,',
].join('\n');

describe('civera-archives', () => {
  describe('staging host rejection and public archive catalog', () => {
    it('rejects *.elstats2.civera.com staging hosts everywhere while allowing public county hosts', () => {
      expect(isStagingCiveraHost('adaid.elstats2.civera.com')).toBe(true);
      expect(isStagingCiveraHost('https://marinca.elstats2.civera.com/search')).toBe(true);
      expect(isStagingCiveraHost('pastelections.marincounty.gov')).toBe(false);
      expect(isStagingCiveraHost('deltaco.elstats3.civera.com')).toBe(false);
      expect(isStagingCiveraHost('humboldtca.elstats.civera.com')).toBe(false);

      expect(() => assertPublicCiveraHost('adaid.elstats2.civera.com')).toThrow(ResultsFormatError);
      expect(() => assertPublicCiveraHost('http://pastelections.marincounty.gov')).toThrow(
        ResultsFormatError,
      );
      expect(() => assertPublicCiveraHost('localhost')).toThrow(ResultsFormatError);
      expect(() => buildCiveraV2DownloadUrl(STAGING_ARCHIVE, { eventIds: [1] })).toThrow(
        ResultsFormatError,
      );
      expect(() =>
        buildCiveraV1SearchUrl(STAGING_ARCHIVE, { yearFrom: 2025, yearTo: 2025 }),
      ).toThrow(ResultsFormatError);
      expect(() => createCiveraArchiveSource(STAGING_ARCHIVE)).toThrow(ResultsFormatError);

      expect(assertPublicCiveraHost('pastelections.marincounty.gov')).toBe(
        'pastelections.marincounty.gov',
      );
    });

    it('contains only verified public county/city/territory archives with zero staging hosts', () => {
      expect(CIVERA_PUBLIC_ARCHIVES.length).toBe(32);
      const v2Count = CIVERA_PUBLIC_ARCHIVES.filter((a) => a.version === 'v2').length;
      const v1Count = CIVERA_PUBLIC_ARCHIVES.filter((a) => a.version === 'v1').length;
      expect(v2Count).toBe(22);
      expect(v1Count).toBe(10);

      const vi = CIVERA_PUBLIC_ARCHIVES.find((a) => a.state === 'VI');
      expect(vi).toMatchObject({
        tenant: 'vivote',
        host: 'electionarchive.vivote.gov',
        version: 'v2',
        historyFrom: '2010-01-01',
      });

      for (const archive of CIVERA_PUBLIC_ARCHIVES) {
        expect(isStagingCiveraHost(archive.host)).toBe(false);
        expect(assertPublicCiveraHost(archive.host)).toBe(archive.host);
      }
    });

    it('parses the vendor counties CSV while rejecting staging, refused, non-DNS, and other vendors', () => {
      const loaded = parseCiveraVendorCsv(SYNTHETIC_VENDOR_CSV);
      expect(loaded).toEqual([
        {
          tenant: 'contracostaca',
          state: 'CA',
          jurisdiction: 'Contra Costa County',
          host: 'pastresults.contracostavote.gov',
          version: 'v2',
          newestElection: '2026-06-02',
        },
        {
          tenant: 'peoriail',
          state: 'IL',
          jurisdiction: 'Peoria County',
          host: 'electionarchive.peoriaelections.gov',
          version: 'v1',
          newestElection: '2026-03-17',
        },
        {
          tenant: 'deltaco',
          state: 'CO',
          jurisdiction: 'Delta County',
          host: 'deltaco.elstats3.civera.com',
          version: 'v2',
          newestElection: '2026-06-30',
        },
      ]);
    });
  });

  describe('junk candidate stripping', () => {
    it('identifies all Civera statistical/non-candidate count rows and aggregate write-ins', () => {
      for (const junk of [
        'Registered Voters',
        'Total Votes Cast',
        'Total Ballots Cast',
        'Blanks',
        'Under Votes',
        'Over Votes',
        'Undervotes',
        'Overvotes',
      ]) {
        expect(isCiveraJunkCandidate(junk)).toBe(true);
        expect(classifyCiveraChoice(junk)).toBe('junk');
      }
      expect(classifyCiveraChoice('Write-Ins')).toBe('aggregate_writein');
      expect(classifyCiveraChoice('All Others')).toBe('aggregate_writein');
      expect(classifyCiveraChoice('Elena Ruiz')).toBe('candidate');
    });
  });

  describe('v2 CSV API support', () => {
    it('builds search and CSV download URLs and extracts __NEXT_DATA__ events', () => {
      expect(buildCiveraV2SearchUrl(MARIN_V2)).toBe('https://pastelections.marincounty.gov/search');
      const byEvents = buildCiveraV2DownloadUrl(MARIN_V2, { eventIds: [42, 17] });
      expect(byEvents).toContain(
        'https://pastelections.marincounty.gov/api/download_search.csv?search=',
      );
      expect(decodeURIComponent(byEvents)).toContain('"events":[17,42]');

      const byYears = buildCiveraV2DownloadUrl(MARIN_V2, { yearFrom: 2024, yearTo: 2026 });
      expect(decodeURIComponent(byYears)).toContain('"years":{"from":2024,"to":2026}');

      const nextHtml = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
        {
          props: {
            pageProps: {
              suggestions: {
                events: [
                  { id: 10, name: '2026 Nov 03 - General Election' },
                  { id: 11, name: '2025-11-04 - Municipal Election' },
                ],
              },
            },
          },
        },
      )}</script></body></html>`;
      expect(parseCiveraV2Events('civera-marinca', nextHtml)).toEqual([
        { id: 10, date: '2026-11-03', label: 'General Election' },
        { id: 11, date: '2025-11-04', label: 'Municipal Election' },
      ]);
    });

    it('parses v2 CSV, strips junk rows, avoids precinct double-counting, and drops suppressed counts', () => {
      const tallies = parseCiveraV2Csv(MARIN_V2, SYNTHETIC_V2_CSV, { date: '2026-11-03' });
      expect(tallies).toHaveLength(1);
      expect(tallies[0]).toEqual({
        contestName: 'Water District Director',
        jurisdictionText: 'Marin County',
        districtText: 'Division 2',
        partyText: null,
        electionLabel: 'General',
        magnitude: 2,
        candidates: [
          { name: 'Elena Ruiz', partyText: 'Nonpartisan', votes: 9200, writeIn: false },
          { name: 'Marcus Hall', partyText: 'Nonpartisan', votes: 6400, writeIn: false },
          { name: 'Priya Nair', partyText: 'Nonpartisan', votes: 3800, writeIn: false },
        ],
        writeInTotal: 100,
      });
    });
  });

  describe('v1 HTML search page support', () => {
    it('builds v1 search URLs and parses "ran for N seats" counts', () => {
      expect(buildCiveraV1SearchUrl(PEORIA_V1, { yearFrom: 2025, yearTo: 2025 })).toBe(
        'https://electionarchive.peoriaelections.gov/eng/contests/search/year_from:2025/year_to:2025',
      );
      expect(
        buildCiveraV1SearchUrl(PEORIA_V1, { yearFrom: 2025, yearTo: 2025, stage: 'General' }),
      ).toBe(
        'https://electionarchive.peoriaelections.gov/eng/contests/search/year_from:2025/year_to:2025/stage:General',
      );

      expect(parseCiveraV1SeatCount('5 candidates ran for 3 seats')).toBe(3);
      expect(parseCiveraV1SeatCount('2 candidates ran for 1 seat')).toBe(1);
      expect(parseCiveraV1SeatCount('Four candidates ran for two seats')).toBe(2);
      expect(parseCiveraV1SeatCount('No seat text here')).toBeNull();
    });

    it('parses v1 HTML tables with seat counts, named write-ins, primary party, junk stripping, and referendum skipping', () => {
      const tallies = parseCiveraV1Html(PEORIA_V1, SYNTHETIC_V1_HTML);
      expect(tallies).toHaveLength(2);

      const council = tallies.find((t) => t.contestName === 'City Council Member');
      expect(council).toEqual({
        contestName: 'City Council Member',
        jurisdictionText: 'Peoria County',
        districtText: null,
        partyText: null,
        electionLabel: '2025 General Election',
        magnitude: 3,
        candidates: [
          { name: 'Alice Johnson', partyText: 'Nonpartisan', votes: 4120, writeIn: false },
          { name: 'Brian Kowalski', partyText: 'Nonpartisan', votes: 3890, writeIn: false },
          { name: 'Cynthia Reyes', partyText: null, votes: 910, writeIn: true },
        ],
        writeInTotal: 45,
      });

      const primary = tallies.find((t) => t.contestName === 'Precinct Committeeperson');
      expect(primary).toEqual({
        contestName: 'Precinct Committeeperson',
        jurisdictionText: 'Peoria County',
        districtText: 'Ward 4 Precinct 2',
        partyText: 'Democratic',
        electionLabel: '2026 Democratic Primary',
        magnitude: 1,
        candidates: [
          { name: 'Denise Moore', partyText: 'Democratic', votes: 215, writeIn: false },
          { name: 'Evan Brooks', partyText: 'Democratic', votes: 140, writeIn: false },
        ],
        writeInTotal: 0,
      });

      // Year-filtered v1 read returns only 2025 contests.
      const only2025 = parseCiveraV1Html(PEORIA_V1, SYNTHETIC_V1_HTML, {
        yearFrom: 2025,
        yearTo: 2025,
      });
      expect(only2025.map((t) => t.contestName)).toEqual(['City Council Member']);
    });

    it('constructs StateResultsSource wrappers for both v1 and v2 public archives', async () => {
      const v2Source = createCiveraArchiveSource(MARIN_V2);
      expect(v2Source.state).toBe('CA');
      expect(v2Source.status).toBe('export');
      expect(v2Source.backfillListedDates).toBe(true);
      expect(v2Source).not.toHaveProperty('certifiedStored');
      const v2Bytes = new TextEncoder().encode(SYNTHETIC_V2_CSV);
      const v2Parsed = await v2Source.parse(v2Bytes, '2026-11-03');
      expect(v2Parsed).toHaveLength(1);
      const stored = {
        date: '2026-11-03',
        objectKey: 'k',
        url: 'https://pastelections.marincounty.gov/api/download_search.csv',
        sha256: '0'.repeat(64),
        etag: null,
        lastModified: null,
        fetchedAt: '2026-11-06T00:00:00Z',
      };
      // CSV rows with is_winner === 'true' alone must not mark certifiedStated true.
      expect(await statesCertified(v2Source, stored, v2Bytes)).toBe(false);

      const v1Source = createCiveraArchiveSource(PEORIA_V1);
      expect(v1Source.state).toBe('IL');
      expect(v1Source.status).toBe('export');
      const v1Parsed = await v1Source.parse(
        new TextEncoder().encode(SYNTHETIC_V1_HTML),
        '2025-04-01',
      );
      expect(v1Parsed.map((t) => t.contestName)).toEqual(['City Council Member']);
    });

    it('reads th.year data-sort dates and td.stage/office/division cells so primaries never leak into general dates', () => {
      const marquette = CIVERA_PUBLIC_ARCHIVES.find((a) => a.tenant === 'marquettemi');
      expect(marquette).toBeDefined();
      if (marquette === undefined) return;
      const html = `<!doctype html>
      <html><body>
        <table id="search_results_table"><tbody>
          <tr id="contest-id-10" class="election_item">
            <th class="year" data-sort="20260804">2026</th>
            <td class="stage">Republican Primary</td>
            <td class="office">County Clerk</td>
            <td class="division">Marquette County</td>
            <td class="results"><details><summary>2 candidates ran for 1 seat</summary>
              <table class="candidates"><tbody>
                <tr class="candidate-id-1 winner"><td class="candidate"><div class="name">Primary Winner</div></td><td class="number">900</td></tr>
              </tbody></table>
            </details></td>
          </tr>
          <tr id="contest-id-11" class="election_item">
            <th class="year" data-sort="20261103">2026</th>
            <td class="stage">General</td>
            <td class="office">School Board Member</td>
            <td class="division">Marquette Area Public Schools</td>
            <td class="results"><details><summary>1 candidate ran unopposed</summary>
              <table class="candidates"><tbody>
                <tr class="candidate-id-2 winner"><td class="candidate"><div class="name">General Winner</div></td><td class="number">4,200</td></tr>
              </tbody></table>
            </details></td>
          </tr>
        </tbody></table>
      </body></html>`;

      const novOnly = parseCiveraV1Html(marquette, html, { date: '2026-11-03' });
      expect(novOnly).toHaveLength(1);
      expect(novOnly[0]).toMatchObject({
        contestName: 'School Board Member',
        districtText: 'Marquette Area Public Schools',
        electionLabel: '2026 General',
        magnitude: 1,
        candidates: [{ name: 'General Winner', partyText: null, votes: 4200, writeIn: false }],
      });

      const noPrimaries = parseCiveraV1Html(marquette, html, {
        yearFrom: 2022,
        yearTo: 2026,
        excludePrimaries: true,
      });
      expect(noPrimaries.map((t) => t.contestName)).toEqual(['School Board Member']);
    });

    it('avoids double-counting Electionwide - Total alongside component channels and supports officeId URL filters', () => {
      const sonomaArchive = CIVERA_PUBLIC_ARCHIVES.find((a) => a.tenant === 'sonomaca');
      if (!sonomaArchive) throw new Error('missing sonomaca archive');

      const sonomaCsv = [
        'contest_id,election_date,election_type,primary_party,question_text,office_name,office_modifier,district_type,district_name,candidate_id,candidate_name,candidate_party_id,candidate_party_name,division_id,division_type,division_name,vote_channel,is_winner,number_seats,votes',
        '381,2024-03-05,Presidential Primary,Democratic,,Democratic Party County Central Committee,,Supervisorial,1st,1,Carol Taylor,1,Democratic,10,Precinct,100002,Cumulative - Total,false,5,0',
        '381,2024-03-05,Presidential Primary,Democratic,,Democratic Party County Central Committee,,Supervisorial,1st,1,Carol Taylor,1,Democratic,10,Precinct,100002,Electionwide - Total,true,5,10396',
        '381,2024-03-05,Presidential Primary,Democratic,,Democratic Party County Central Committee,,Supervisorial,1st,1,Carol Taylor,1,Democratic,10,Precinct,100002,Vote by Mail,true,5,10095',
        '381,2024-03-05,Presidential Primary,Democratic,,Democratic Party County Central Committee,,Supervisorial,1st,1,Carol Taylor,1,Democratic,10,Precinct,100002,Vote Center,false,5,222',
      ].join('\n');

      const tallies = parseCiveraV2Csv(sonomaArchive, sonomaCsv, { date: '2024-03-05' });
      expect(tallies).toHaveLength(1);
      expect(tallies[0]?.candidates[0]).toMatchObject({
        name: 'Carol Taylor',
        votes: 10396,
      });

      const url = buildCiveraV2DownloadUrl(sonomaArchive, {
        eventIds: [25],
        officeIds: [626, 625],
      });
      const decoded = JSON.parse(decodeURIComponent(url.split('search=')[1] ?? '')) as {
        contests: { offices: { id: number }[] };
      };
      expect(decoded.contests.offices).toEqual([{ id: 625 }, { id: 626 }]);

      const searchHtml = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
        props: {
          pageProps: {
            suggestions: {
              events: [{ id: 25, name: '2024 Mar 05 - Presidential Primary' }],
              offices: [
                { id: 10, name: 'Governor' },
                { id: 626, name: 'Republican Party County Central Committee' },
                { id: 625, name: 'Democratic Party County Central Committee' },
              ],
            },
          },
        },
      })}</script>`;
      expect(parseCiveraV2OfficeIds('civera-sonomaca', searchHtml, /central committee/iu)).toEqual([
        625, 626,
      ]);
    });
  });
});
