import { describe, expect, it } from 'vitest';
import {
  CIVERA_PUBLIC_ARCHIVES,
  GLOUCESTER_NJ_ARCHIVE,
  assertPublicCiveraHost,
  buildCiveraV1SearchUrl,
  buildCiveraV2DownloadUrl,
  buildCiveraV2SearchUrl,
  classifyCiveraChoice,
  createCiveraArchiveSource,
  isCiveraJunkCandidate,
  isStagingCiveraHost,
  njGloucesterCiveraResults,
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

const WASHTENAW_V1: CiveraArchiveConfig = {
  tenant: 'washtenawmi',
  state: 'MI',
  jurisdiction: 'Washtenaw County',
  host: 'electionarchive.washtenaw.org',
  version: 'v1',
  newestElection: '2025-11-04',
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

// Real excerpt from https://electionarchive.peoriaelections.gov/eng/contests/search/year_from:2025/year_to:2025
// covering <th class="candidate"> cells, won (54%), ran unopposed, ran (69%) with named write-in,
// ran for 3 seats with .office-modifier, primary election date separation, and non_candidate rows.
const REAL_PEORIA_V1_HTML = `<!doctype html>
<html>
<body>
  <table id="search_results_table">
    <tbody>
      <tr id="contest-id-7046" class="contest_item general_party event_type__consolidated_general">
        <th scope="row" class="year first" data-type="num" data-sort="20250401"><span class="date-year">2025</span><span class="date-month-day">Apr 1</span></th>
        <td class="party_border_top">Consolidated General Election</td>
        <td class="office">Mayor</td>
        <td class="division"><span class="district-name-display is-dt-display-after-0"><span class="division-type-name">City</span><span class="division-type-preposition"> of </span> <span class="division-name">Chillicothe</span></span></td>
        <td class="candidates_container_cell">
          <details class="candidates_preview expand_toggle">
            <summary class="summary-contests"><span class="name">Michael D. Hughes</span> won (54%) against <span class="name">Timothy S. White</span>. <span role="button" class="link-style">Candidates »</span></summary>
            <table class="candidates candidates-for-contest-id-7046">
              <tbody>
                <tr class=" candidate-id-753 is_winner Michael-D-Hughes">
                  <th class="candidate"><div class="name"><a href="/candidates/view/753">Michael D. Hughes</a></div><div class="party"></div></th>
                  <td class="number">541</td>
                  <td class="number">54.1%</td>
                </tr>
                <tr class=" candidate-id-4491 odd Timothy-S-White">
                  <th class="candidate"><div class="name"><a href="/candidates/view/4491">Timothy S. White</a></div><div class="party"></div></th>
                  <td class="number">460</td>
                  <td class="number">46.0%</td>
                </tr>
                <tr class="non_candidate Total-Votes-Cast candidate-id-4 candidate_boundary">
                  <th class="candidate">Total Votes Cast</th>
                  <td class="number">1,001</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="non_candidate Undervotes candidate-id-3 odd odd">
                  <th class="candidate">Undervotes</th>
                  <td class="number">12</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="non_candidate Overvotes candidate-id-2">
                  <th class="candidate">Overvotes</th>
                  <td class="number">1</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="non_candidate Total-Ballots-Cast candidate-id-1 odd odd">
                  <th class="candidate">Total Ballots Cast</th>
                  <td class="number">1,014</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="non_candidate Registered-Voters candidate-id-10">
                  <th class="candidate">Registered Voters</th>
                  <td class="number">4,237</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="more_info"><td colspan="5"><a href="/contests/view/7046">See Details for this Contest »</a></td></tr>
              </tbody>
            </table>
          </details>
        </td>
      </tr>
      <tr id="contest-id-7115" class="contest_item general_party event_type__consolidated_general">
        <th scope="row" class="year first" data-type="num" data-sort="20250401"><span class="date-year">2025</span><span class="date-month-day">Apr 1</span></th>
        <td class="party_border_top">Consolidated General Election</td>
        <td class="office">Village Mayor</td>
        <td class="division"><span class="district-name-display is-dt-display-after-1"> <span class="division-name">Bellevue</span><span class="division-type-preposition"></span> <span class="division-type-name">Village</span></span></td>
        <td class="candidates_container_cell">
          <details class="candidates_preview expand_toggle">
            <summary class="summary-contests"><span class="name">Ross Pesch</span> ran unopposed. <span role="button" class="link-style">Candidates »</span></summary>
            <table class="candidates candidates-for-contest-id-7115">
              <tbody>
                <tr class=" candidate-id-247 Ross-Pesch">
                  <th class="candidate"><div class="name"><a href="/candidates/view/247">Ross Pesch</a></div><div class="party">Independent</div></th>
                  <td class="number">134</td>
                  <td class="number">100.0%</td>
                </tr>
                <tr class="non_candidate Total-Votes-Cast candidate-id-4 odd odd candidate_boundary">
                  <th class="candidate">Total Votes Cast</th>
                  <td class="number">134</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="more_info"><td colspan="5"><a href="/contests/view/7115">See Details for this Contest »</a></td></tr>
              </tbody>
            </table>
          </details>
        </td>
      </tr>
      <tr id="contest-id-7161" class="contest_item general_party event_type__consolidated_general">
        <th scope="row" class="year first" data-type="num" data-sort="20250401"><span class="date-year">2025</span><span class="date-month-day">Apr 1</span></th>
        <td class="party_border_top">Consolidated General Election</td>
        <td class="office">Township Supervisor</td>
        <td class="division"><span class="district-name-display is-dt-display-after-1"> <span class="division-name">Princeville</span><span class="division-type-preposition"></span> <span class="division-type-name">Township</span></span></td>
        <td class="candidates_container_cell">
          <details class="candidates_preview expand_toggle">
            <summary class="summary-contests"><span class="name">Terry Rasmussen</span> (Write-In) ran (69%) against <span class="name">Kathy Humphreys</span>. <span role="button" class="link-style">Candidates »</span></summary>
            <table class="candidates candidates-for-contest-id-7161">
              <tbody>
                <tr class=" candidate-id-2905 Terry-Rasmussen">
                  <th class="candidate"><div class="name"><a href="/candidates/view/2905">Terry Rasmussen</a></div><div class="party"> (Write-In)</div></th>
                  <td class="number">142</td>
                  <td class="number">69.3%</td>
                </tr>
                <tr class=" candidate-id-4605 odd Kathy-Humphreys">
                  <th class="candidate"><div class="name"><a href="/candidates/view/4605">Kathy Humphreys</a></div><div class="party">Democratic</div></th>
                  <td class="number">63</td>
                  <td class="number">30.7%</td>
                </tr>
                <tr class="non_candidate Unresolved-Write-In candidate-id-578 odd odd">
                  <th class="candidate">Unresolved Write-In</th>
                  <td class="number">4</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="non_candidate Total-Votes-Cast candidate-id-4 candidate_boundary">
                  <th class="candidate">Total Votes Cast</th>
                  <td class="number">205</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="more_info"><td colspan="5"><a href="/contests/view/7161">See Details for this Contest »</a></td></tr>
              </tbody>
            </table>
          </details>
        </td>
      </tr>
      <tr id="contest-id-7080" class="contest_item general_party event_type__consolidated_general">
        <th scope="row" class="year first" data-type="num" data-sort="20250401"><span class="date-year">2025</span><span class="date-month-day">Apr 1</span></th>
        <td class="party_border_top">Consolidated General Election</td>
        <td class="office">Village Trustee<span class="office-modifier">Full 4-Year Term</span></td>
        <td class="division"><span class="district-name-display is-dt-display-after-1"> <span class="division-name">Mapleton</span><span class="division-type-preposition"></span> <span class="division-type-name">Village</span></span></td>
        <td class="candidates_container_cell">
          <details class="candidates_preview expand_toggle">
            <summary class="summary-contests"><span class="name">Rodney Smith</span> and <span class="name">Teresa Baker</span> ran for 3 seats. <span role="button" class="link-style">Candidates »</span></summary>
            <table class="candidates candidates-for-contest-id-7080">
              <tbody>
                <tr class=" candidate-id-1148 is_winner Rodney-Smith">
                  <th class="candidate"><div class="name"><a href="/candidates/view/1148">Rodney Smith</a></div><div class="party"></div></th>
                  <td class="number">29</td>
                  <td class="number">60.4%</td>
                </tr>
                <tr class=" candidate-id-277 odd is_winner Teresa-Baker">
                  <th class="candidate"><div class="name"><a href="/candidates/view/277">Teresa Baker</a></div><div class="party"></div></th>
                  <td class="number">19</td>
                  <td class="number">39.6%</td>
                </tr>
                <tr class="and-n-more">
                  <td class="candidate"><div class="name"><a href="/contests/view/7080">...and 1 more candidates »</a></div></td>
                  <td class="number"> </td>
                  <td class="number"> </td>
                </tr>
                <tr class="more_info"><td colspan="5"><a href="/contests/view/7080">See Details for this Contest »</a></td></tr>
              </tbody>
            </table>
          </details>
        </td>
      </tr>
      <tr id="contest-id-7194" class="contest_item non-partisan_party event_type__primary">
        <th scope="row" class="year first" data-type="num" data-sort="20250225"><span class="date-year">2025</span><span class="date-month-day">Feb 25</span></th>
        <td class="party_border_top">Non-Partisan Primary</td>
        <td class="office">Mayor</td>
        <td class="division"><span class="district-name-display is-dt-display-after-0"><span class="division-type-name">City</span><span class="division-type-preposition"> of </span> <span class="division-name">Peoria</span></span></td>
        <td class="candidates_container_cell">
          <details class="candidates_preview expand_toggle">
            <summary class="summary-contests"><span class="name">Rita A. Ali</span> won (52%) against 2 opponents. <span role="button" class="link-style">Candidates »</span></summary>
            <table class="candidates candidates-for-contest-id-7194">
              <tbody>
                <tr class=" candidate-id-749 is_winner Rita-A-Ali">
                  <th class="candidate"><div class="name"><a href="/candidates/view/749">Rita A. Ali</a></div><div class="party"></div></th>
                  <td class="number">6,923</td>
                  <td class="number">52.2%</td>
                </tr>
                <tr class=" candidate-id-1257 odd John-L-Kelly">
                  <th class="candidate"><div class="name"><a href="/candidates/view/1257">John L. Kelly</a></div><div class="party"></div></th>
                  <td class="number">5,517</td>
                  <td class="number">41.6%</td>
                </tr>
                <tr class="more_info"><td colspan="5"><a href="/contests/view/7194">See Details for this Contest »</a></td></tr>
              </tbody>
            </table>
          </details>
        </td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;

// Real excerpt from https://electionarchive.washtenaw.org/eng/contests/search/year_from:2025/year_to:2025
// containing a non_candidate turnout percentage row ("48.3%") that must be skipped before parsing votes.
const REAL_WASHTENAW_V1_HTML = `<!doctype html>
<html>
<body>
  <table id="search_results_table">
    <tbody>
      <tr id="contest-id-12156" class="contest_item general_party event_type__general">
        <th scope="row" class="year first" data-type="num" data-sort="20251104"><span class="date-year">2025</span><span class="date-month-day">Nov 4</span></th>
        <td class="party_border_top">General Election</td>
        <td class="office">Mayor</td>
        <td class="division"><span class="district-name-display is-dt-display-after-0"><span class="division-type-name">City</span><span class="division-type-preposition"> of </span> <span class="division-name">Chelsea</span></span></td>
        <td class="candidates_container_cell">
          <details class="candidates_preview expand_toggle">
            <summary class="summary-contests"><span class="name">Kate Henson</span> won (64%) against <span class="name">Julianne Chard</span>. <span role="button" class="link-style">Candidates »</span></summary>
            <table class="candidates candidates-for-contest-id-12156">
              <tbody>
                <tr class=" candidate-id-2661 is_winner Kate-Henson">
                  <th class="candidate"><div class="name"><a href="/candidates/view/2661">Kate Henson</a></div><div class="party"></div></th>
                  <td class="number">1,391</td>
                  <td class="number">64.2%</td>
                </tr>
                <tr class=" candidate-id-8494 odd Julianne-Chard">
                  <th class="candidate"><div class="name"><a href="/candidates/view/8494">Julianne Chard</a></div><div class="party"></div></th>
                  <td class="number">777</td>
                  <td class="number">35.8%</td>
                </tr>
                <tr class="non_candidate Rejected-Write-Ins candidate-id-2255 candidate_boundary">
                  <th class="candidate">Rejected Write-Ins</th>
                  <td class="number">12</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="non_candidate Total-Votes-Cast candidate-id-2 odd odd">
                  <th class="candidate">Total Votes Cast</th>
                  <td class="number">2,168</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="non_candidate fake_slug_969253 candidate-id-190011095715">
                  <th class="candidate">% Total Ballots Cast / Registered Voters</th>
                  <td class="number">48.3%</td>
                  <td class="number"> &nbsp;</td>
                </tr>
                <tr class="more_info"><td colspan="5"><a href="/contests/view/12156">See Details for this Contest »</a></td></tr>
              </tbody>
            </table>
          </details>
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
      expect(parseCiveraV1SeatCount('Ross Pesch ran unopposed. Candidates »')).toBe(1);
      expect(parseCiveraV1SeatCount('Andrew Almasi won unopposed. Candidates »')).toBe(1);
      expect(
        parseCiveraV1SeatCount('Terry Rasmussen (Write-In) ran (69%) against Kathy Humphreys.'),
      ).toBe(1);
      expect(parseCiveraV1SeatCount('Michael D. Hughes won (54%) against Timothy S. White.')).toBe(
        1,
      );
      expect(
        parseCiveraV1SeatCount('Edward J. Kolar III and 2 others ran (top 2 advance).'),
      ).toBeNull();
      expect(parseCiveraV1SeatCount('No seat text here')).toBeNull();
    });

    it('parses real Peoria v1 HTML with <th class="candidate"> cells, seat counts, named write-ins, and junk stripping', () => {
      const tallies = parseCiveraV1Html(PEORIA_V1, REAL_PEORIA_V1_HTML);
      expect(tallies).toHaveLength(5);

      for (const tally of tallies) {
        for (const cand of tally.candidates) {
          expect(cand.name).not.toMatch(/^\d[\d,]*$/u);
        }
      }

      const chillicotheMayor = tallies.find(
        (t) => t.contestName === 'Mayor' && t.districtText === 'City of Chillicothe',
      );
      expect(chillicotheMayor).toEqual({
        contestName: 'Mayor',
        jurisdictionText: 'Peoria County',
        districtText: 'City of Chillicothe',
        partyText: null,
        electionLabel: '2025 Consolidated General Election',
        magnitude: 1,
        candidates: [
          { name: 'Michael D. Hughes', partyText: null, votes: 541, writeIn: false },
          { name: 'Timothy S. White', partyText: null, votes: 460, writeIn: false },
        ],
        writeInTotal: 0,
      });

      const bellevueMayor = tallies.find((t) => t.contestName === 'Village Mayor');
      expect(bellevueMayor).toEqual({
        contestName: 'Village Mayor',
        jurisdictionText: 'Peoria County',
        districtText: 'Bellevue Village',
        partyText: null,
        electionLabel: '2025 Consolidated General Election',
        magnitude: 1,
        candidates: [{ name: 'Ross Pesch', partyText: 'Independent', votes: 134, writeIn: false }],
        writeInTotal: 0,
      });

      const princevilleSup = tallies.find((t) => t.contestName === 'Township Supervisor');
      expect(princevilleSup).toEqual({
        contestName: 'Township Supervisor',
        jurisdictionText: 'Peoria County',
        districtText: 'Princeville Township',
        partyText: null,
        electionLabel: '2025 Consolidated General Election',
        magnitude: 1,
        candidates: [
          { name: 'Kathy Humphreys', partyText: 'Democratic', votes: 63, writeIn: false },
          { name: 'Terry Rasmussen', partyText: null, votes: 142, writeIn: true },
        ],
        writeInTotal: 4,
      });

      const mapletonTrustee = tallies.find(
        (t) => t.contestName === 'Village Trustee Full 4-Year Term',
      );
      expect(mapletonTrustee).toEqual({
        contestName: 'Village Trustee Full 4-Year Term',
        jurisdictionText: 'Peoria County',
        districtText: 'Mapleton Village',
        partyText: null,
        electionLabel: '2025 Consolidated General Election',
        magnitude: 3,
        candidates: [
          { name: 'Rodney Smith', partyText: null, votes: 29, writeIn: false },
          { name: 'Teresa Baker', partyText: null, votes: 19, writeIn: false },
        ],
        writeInTotal: 0,
      });

      // Exact date filter excludes the February primary and returns only April 1 contests.
      const aprilOnly = parseCiveraV1Html(PEORIA_V1, REAL_PEORIA_V1_HTML, {
        date: '2025-04-01',
      });
      expect(aprilOnly).toHaveLength(4);
      expect(aprilOnly.some((t) => t.districtText === 'City of Peoria')).toBe(false);
    });

    it('skips Washtenaw non_candidate percentage rows before parsing votes', () => {
      const tallies = parseCiveraV1Html(WASHTENAW_V1, REAL_WASHTENAW_V1_HTML, {
        date: '2025-11-04',
      });
      expect(tallies).toEqual([
        {
          contestName: 'Mayor',
          jurisdictionText: 'Washtenaw County',
          districtText: 'City of Chelsea',
          partyText: null,
          electionLabel: '2025 General Election',
          magnitude: 1,
          candidates: [
            { name: 'Julianne Chard', partyText: null, votes: 777, writeIn: false },
            { name: 'Kate Henson', partyText: null, votes: 1391, writeIn: false },
          ],
          writeInTotal: 0,
        },
      ]);
    });

    it('constructs StateResultsSource wrappers for both v1 and v2 public archives', async () => {
      const v2Source = createCiveraArchiveSource(MARIN_V2);
      expect(v2Source.state).toBe('CA');
      expect(v2Source.status).toBe('export');
      expect(v2Source.backfillListedDates).toBe(true);
      expect(v2Source.backfillLimit).toBe(1);
      // Non-CA v2 archives also enable backfillListedDates with a rate-limited cap of 1 per run.
      const nonCaV2 = CIVERA_PUBLIC_ARCHIVES.find((a) => a.version === 'v2' && a.state !== 'CA');
      if (nonCaV2 !== undefined) {
        const otherSource = createCiveraArchiveSource(nonCaV2);
        expect(otherSource.backfillListedDates).toBe(true);
        expect(otherSource.backfillLimit).toBe(1);
      }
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
        new TextEncoder().encode(REAL_PEORIA_V1_HTML),
        '2025-04-01',
      );
      expect(v1Parsed).toHaveLength(4);
      expect(v1Parsed.every((t) => t.candidates.every((c) => !/^\d[\d,]*$/u.test(c.name)))).toBe(
        true,
      );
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

  describe('Gloucester County NJ ElectionStats source', () => {
    it('exposes njGloucesterCiveraResults and parses County Committee contests using votes and seats rather than raw is_winner flags', () => {
      expect(GLOUCESTER_NJ_ARCHIVE.host).toBe('electionhistory.gloucestercountynj.gov');
      expect(njGloucesterCiveraResults.id).toBe('nj-gloucester-civera');
      expect(njGloucesterCiveraResults.state).toBe('NJ');
      expect(njGloucesterCiveraResults.countyScoped).toBe(true);

      const header =
        'contest_id,election_id,election_date,election_type,primary_party,question_text,question_type,office_id,office_name,office_modifier,district_id,district_type,district_name,candidate_id,candidate_name,retention_candidate_id,retention_candidate_name,division_id,division_type,division_name,vote_channel,is_winner,number_seats,candidate_party_id,candidate_party_name,votes,hierarchy_division_type_1,hierarchy_division_name_1';
      const csv = [
        header,
        // Deliberately mark the 3rd-place candidate is_winner=true and top two false to verify
        // votes + number_seats govern rather than Gloucester's unreliable winner column.
        '3536,27,2026-06-02T00:00:00Z,Primary,Democratic,,,586,County Committee,,101,County Committee District,Monroe Township - Ward 1 - 17,1,Avery Meadow,,,501,Precinct,Monroe 1-17,Election Day,false,2,1,Democratic,120,Municipality,Monroe Township',
        '3536,27,2026-06-02T00:00:00Z,Primary,Democratic,,,586,County Committee,,101,County Committee District,Monroe Township - Ward 1 - 17,2,Jordan Brook,,,501,Precinct,Monroe 1-17,Election Day,false,2,1,Democratic,115,Municipality,Monroe Township',
        '3536,27,2026-06-02T00:00:00Z,Primary,Democratic,,,586,County Committee,,101,County Committee District,Monroe Township - Ward 1 - 17,3,Casey Quill,,,501,Precinct,Monroe 1-17,Election Day,true,2,1,Democratic,40,Municipality,Monroe Township',
        '3536,27,2026-06-02T00:00:00Z,Primary,Democratic,,,586,County Committee,,101,County Committee District,Monroe Township - Ward 1 - 17,4,Write-In,,,501,Precinct,Monroe 1-17,Election Day,false,2,1,Democratic,5,Municipality,Monroe Township',
        '3681,28,2026-11-03T00:00:00Z,General,,,,566,Township Committee,,201,Township,EAST GREENWICH,10,Robin Sample,,,601,Precinct,East Greenwich 1,Election Day,true,2,1,Republican,950,Municipality,East Greenwich',
      ].join('\n');

      const pri = parseCiveraV2Csv(GLOUCESTER_NJ_ARCHIVE, csv, { date: '2026-06-02' });
      expect(pri).toHaveLength(1);
      expect(pri[0]?.contestName).toBe('County Committee');
      expect(pri[0]?.districtText).toBe('Monroe Township - Ward 1 - 17');
      expect(pri[0]?.partyText).toBe('Democratic');
      expect(pri[0]?.magnitude).toBe(2);
      expect(pri[0]?.writeInTotal).toBe(5);
      expect(pri[0]?.candidates.map((c) => [c.name, c.votes, c.isWinner])).toEqual([
        ['Avery Meadow', 120, undefined],
        ['Casey Quill', 40, undefined],
        ['Jordan Brook', 115, undefined],
      ]);

      const gen = parseCiveraV2Csv(GLOUCESTER_NJ_ARCHIVE, csv, { date: '2026-11-03' });
      expect(gen).toHaveLength(1);
      expect(gen[0]?.contestName).toBe('Township Committee');
      expect(gen[0]?.districtText).toBe('EAST GREENWICH');
      expect(gen[0]?.magnitude).toBe(2);
    });
  });
});
