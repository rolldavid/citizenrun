import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { ParseContext } from '../../filings/types.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { tallyToResult } from './aggregate.ts';
import {
  CA_CIVERA_ARCHIVES,
  CIVERA_PUBLIC_ARCHIVES,
  assertPublicCiveraHost,
  buildCiveraV1SearchUrl,
  buildCiveraV2DownloadUrl,
  buildCiveraV2SearchUrl,
  civeraArchivesSource,
  classifyCiveraChoice,
  createCiveraArchiveSource,
  isCiveraJunkCandidate,
  isStagingCiveraHost,
  parseCiveraV1Html,
  parseCiveraV1SeatCount,
  parseCiveraV2Csv,
  parseCiveraV2Events,
  parseCiveraVendorCsv,
} from './civera-archives.ts';
import type { CiveraArchiveConfig } from './civera-archives.ts';
import { resolveResultContests } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { ExportSidecarSchema, exportKey, statesCertified } from './store.ts';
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
      expect(v1Source.severalPerDate).toBe(true);
      expect(v1Source.countyScoped).toBe(true);
      const v1Parsed = await v1Source.parse(
        new TextEncoder().encode(SYNTHETIC_V1_HTML),
        '2025-04-01',
      );
      expect(v1Parsed.map((t) => t.contestName)).toEqual(['City Council Member']);
    });
  });

  describe('CA 5-county archive repairs and vote-total winner determination', () => {
    const YOLO_V2: CiveraArchiveConfig = {
      tenant: 'yoloca',
      state: 'CA',
      jurisdiction: 'Yolo County',
      host: 'electionstats.elections.yolocounty.gov',
      version: 'v2',
      newestElection: '2026-06-02',
    };

    const HUMBOLDT_V2: CiveraArchiveConfig = {
      tenant: 'humboldtca',
      state: 'CA',
      jurisdiction: 'Humboldt County',
      host: 'humboldtca.elstats.civera.com',
      version: 'v2',
      newestElection: '2026-11-03',
    };

    it('Repair 1: sets severalPerDate and countyScoped and covers all 5 CA county archives with 1-request/day rate limiting', async () => {
      expect(CA_CIVERA_ARCHIVES.map((a) => a.tenant).sort()).toEqual([
        'contracostaca',
        'humboldtca',
        'marinca',
        'sanjoaquinca',
        'yoloca',
      ]);

      const source = civeraArchivesSource('CA');
      expect(source.id).toBe('civera-archives');
      expect(source.state).toBe('CA');
      expect(source.severalPerDate).toBe(true);
      expect(source.countyScoped).toBe(true);
      expect(createCiveraArchiveSource(MARIN_V2).severalPerDate).toBe(true);

      // Rate-limit test: a host already fetched today is skipped, and a 429 on one host does not
      // block downloading another county's CSV.
      const bucket = createMemoryBucket();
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

      // Pre-store Marin as already fetched today (2026-07-05) so Marin is not requested again.
      const marinKey = exportKey(source, '2026-06-02', '2026-07-05', 'marinca-download_search.csv');
      const marinBytes = new TextEncoder().encode(V2_CSV_26_HEADER + '\n');
      const writtenMarin = await bucket.putBytes(marinKey, marinBytes, 'text/csv');
      await bucket.putJson(
        `${marinKey}.json`,
        {
          url: buildCiveraV2DownloadUrl(MARIN_V2, { eventIds: [1] }),
          fetched_at: '2026-07-05T08:00:00.000Z',
          sha256: writtenMarin.sha256,
          etag: null,
          last_modified: null,
          bytes: writtenMarin.bytes,
        },
        ExportSidecarSchema,
      );

      const requestedHosts: string[] = [];
      const nextHtml = `<html><body><script id="__NEXT_DATA__">${JSON.stringify({
        props: {
          pageProps: {
            suggestions: { events: [{ id: 10, name: '2026 Jun 02 - Primary Election' }] },
          },
        },
      })}</script></body></html>`;
      const fetcher: Fetcher = {
        async fetch(req) {
          const host = new URL(req.url).hostname;
          requestedHosts.push(`fetch:${host}`);
          // Contra Costa returns 429 on search/download; Yolo succeeds.
          if (host === 'pastresults.contracostavote.gov') {
            return { kind: 'error', status: 429, reason: 'http_status' };
          }
          const body = Buffer.from(nextHtml, 'utf8');
          const sha256 = createHash('sha256').update(body).digest('hex');
          const cacheKey = bucketKeys.rawCache(sha256, 'html');
          await bucket.putBytes(cacheKey, body, 'text/html');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256,
            bytes: body.byteLength,
            cacheKey,
          };
        },
        async download(req, key) {
          const host = new URL(req.url).hostname;
          requestedHosts.push(`download:${host}`);
          const bytes = new TextEncoder().encode(V2_CSV_26_HEADER + '\n');
          const written = await bucket.putBytes(key, bytes, 'text/csv');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/csv',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: key,
          };
        },
        stream: () => Promise.reject(new Error('unused')),
      };

      const contraCosta = CA_CIVERA_ARCHIVES.find((a) => a.tenant === 'contracostaca');
      if (contraCosta === undefined) throw new Error('missing contracostaca archive');
      const subset = civeraArchivesSource('CA', [MARIN_V2, contraCosta, YOLO_V2]);
      const ctx = createRunContext({
        env,
        now: new Date('2026-07-05T14:00:00.000Z'),
        bucket,
        fetcher,
        log: captureLogger().log,
      });

      const stored = await subset.fetchDate(ctx, '2026-06-02', null);
      expect(stored).not.toBeNull();
      expect(stored?.url).toContain('electionstats.elections.yolocounty.gov');
      // Marin was skipped completely because it already had a same-day fetch.
      expect(requestedHosts).not.toContain('download:pastelections.marincounty.gov');
      expect(requestedHosts).not.toContain('fetch:pastelections.marincounty.gov');
      // A second fetchDate call in the same run must not download Yolo a second time.
      const second = await subset.fetchDate(ctx, '2026-06-02', stored);
      expect(second).toBeNull();
      expect(
        requestedHosts.filter((h) => h === 'download:electionstats.elections.yolocounty.gov'),
      ).toHaveLength(1);
    });

    it('Repair 2: clears districtText for district_type County and folds supervisor district number into the title', () => {
      const csv = [
        V2_CSV_26_HEADER,
        // Countywide office with district_type=County -> districtText MUST be null so resolveCaCounty accepts it!
        '201,20,2026-06-02,Primary,,, ,60,Assessor-Recorder-County Clerk,,601,County,Marin County,1,Shelly Scott,,,1,County,Marin County,Total,true,1,1,Nonpartisan,62000',
        // Supervisor contest with district number in district_name -> number folded into title and districtText=null!
        '202,20,2026-06-02,Primary,,, ,61,County Supervisor,,602,District,District 3,2,Lucas Frerichs,,,1,County,Yolo County,Total,true,1,1,Nonpartisan,4200',
        '202,20,2026-06-02,Primary,,, ,61,County Supervisor,,602,District,District 3,3,Maria Ortiz,,,1,County,Yolo County,Total,true,1,1,Nonpartisan,3500',
        // Supervisor with ordinal district name
        '203,20,2026-06-02,Primary,,, ,61,Board of Supervisors,,603,Supervisorial,4th District,4,Sam Patel,,,1,County,Yolo County,Total,true,1,1,Nonpartisan,9100',
      ].join('\n');

      const tallies = parseCiveraV2Csv(YOLO_V2, csv, { date: '2026-06-02' });
      const assessor = tallies.find((t) => t.contestName === 'Assessor-Recorder-County Clerk');
      expect(assessor?.districtText).toBeNull();

      const sup3 = tallies.find((t) => t.contestName === 'County Supervisor, District 3');
      expect(sup3).toBeDefined();
      expect(sup3?.districtText).toBeNull();

      const sup4 = tallies.find((t) => t.contestName === 'Board of Supervisors, District 4');
      expect(sup4).toBeDefined();
      expect(sup4?.districtText).toBeNull();

      // Verify end-to-end resolution through resolveResultContests!
      const yoloCounty = {
        key: 'census:061130',
        kind: 'county' as const,
        name: 'Yolo County',
        folded: foldUnitName('Yolo County', []),
        countyGeoids: ['06113'],
        active: true,
      };
      const parse: ParseContext = {
        state: 'CA',
        today: '2026-12-26',
        checkedAt: '2026-12-26T00:00:00Z',
        jurisdictions: [],
        districts: [],
        offices: [
          {
            slug: 'ca-yolo-sup-3',
            title: 'Yolo County Board of Supervisors, District 3',
            jurisdictionKey: yoloCounty.key,
            districtKey: `parent_fallback:${yoloCounty.key}:district-3`,
            officeTypeId: 'county-commission',
            seats: 1,
            placeholder: false,
          },
          {
            slug: 'ca-yolo-assessor',
            title: 'Yolo County Assessor',
            jurisdictionKey: yoloCounty.key,
            districtKey: 'tiger:county:06113',
            officeTypeId: 'county-assessor',
            seats: 1,
            placeholder: false,
          },
          {
            slug: 'ca-yolo-clerk',
            title: 'Yolo County Clerk',
            jurisdictionKey: yoloCounty.key,
            districtKey: 'tiger:county:06113',
            officeTypeId: 'county-clerk',
            seats: 1,
            placeholder: false,
          },
          {
            slug: 'ca-yolo-recorder',
            title: 'Yolo County Recorder',
            jurisdictionKey: yoloCounty.key,
            districtKey: 'tiger:county:06113',
            officeTypeId: 'county-row-other',
            seats: 1,
            placeholder: false,
          },
        ],
        elections: [],
        tracks: [],
        officeholders: [],
      };
      const inv: InventoryResolveContext = { rules: [], units: [yoloCounty], offices: [] };
      const civeraSource = civeraArchivesSource('CA');

      if (sup3 === undefined || assessor === undefined) {
        throw new Error('missing expected CA county tallies');
      }
      expect(
        resolveResultContests(
          'CA',
          sup3,
          '2026-06-02',
          'https://electionstats.elections.yolocounty.gov/api/download_search.csv',
          parse,
          civeraSource,
          inv,
        ),
      ).toEqual([{ officeSlug: 'ca-yolo-sup-3', kind: 'primary', party: null, electionKey: null }]);

      expect(
        resolveResultContests(
          'CA',
          assessor,
          '2026-06-02',
          'https://electionstats.elections.yolocounty.gov/api/download_search.csv',
          parse,
          civeraSource,
          inv,
        ).map((r) => r.officeSlug),
      ).toEqual(['ca-yolo-assessor', 'ca-yolo-recorder', 'ca-yolo-clerk']);
    });

    it('Repair 3: keeps a single-candidate contest when small counts are masked with * while dropping multi-candidate masked contests', () => {
      const csv = [
        V2_CSV_26_HEADER,
        // Marin unopposed County Superintendent of Schools: lone candidate has numeric votes,
        // while Write-Ins, Over Votes, and a tiny precinct are privacy-masked with `*`.
        '301,30,2026-06-02,Primary,,, ,70,County Superintendent of Schools,,701,County,Marin County,1,John Carroll,,,1,Precinct,Pct 101,Total,true,1,1,Nonpartisan,48500',
        '301,30,2026-06-02,Primary,,, ,70,County Superintendent of Schools,,701,County,Marin County,1,John Carroll,,,2,Precinct,Pct 102,Total,true,1,1,Nonpartisan,*',
        '301,30,2026-06-02,Primary,,, ,70,County Superintendent of Schools,,701,County,Marin County,2,Write-Ins,,,1,Precinct,Pct 101,Total,false,1,,,*',
        '301,30,2026-06-02,Primary,,, ,70,County Superintendent of Schools,,701,County,Marin County,3,Over Votes,,,1,Precinct,Pct 101,Total,false,1,,,*',
        // Contested 2-candidate race where one candidate's votes are masked with `*` -> MUST still be dropped!
        '302,30,2026-06-02,Primary,,, ,71,County Assessor,,702,County,Marin County,4,Candidate A,,,1,County,Marin County,Total,true,1,1,Nonpartisan,2000',
        '302,30,2026-06-02,Primary,,, ,71,County Assessor,,702,County,Marin County,5,Candidate B,,,1,County,Marin County,Total,false,1,1,Nonpartisan,*',
      ].join('\n');

      const tallies = parseCiveraV2Csv(MARIN_V2, csv, { date: '2026-06-02' });
      expect(tallies).toHaveLength(1);
      expect(tallies[0]).toEqual({
        contestName: 'County Superintendent of Schools',
        jurisdictionText: 'Marin County',
        districtText: null,
        partyText: null,
        electionLabel: 'Primary',
        magnitude: 1,
        candidates: [
          { name: 'John Carroll', partyText: 'Nonpartisan', votes: 48500, writeIn: false },
        ],
        writeInTotal: 0,
      });
    });

    it('Repair 4: determines winners strictly by vote total (ignoring per-precinct is_winner) and separates June majority wins from November runoffs (Yolo Supervisor 3)', () => {
      // Yolo Supervisor District 3 (June 2, 2026): 3 candidates split the vote (42% / 35% / 23%),
      // and Civera marks is_winner=true on ALL THREE candidates across different precincts!
      const yoloSup3Csv = [
        V2_CSV_26_HEADER,
        '401,40,2026-06-02,Primary,,, ,80,County Supervisor,,801,District,District 3,1,Candidate Alpha,,,1,Precinct,Pct 1,Total,true,1,1,Nonpartisan,2200',
        '401,40,2026-06-02,Primary,,, ,80,County Supervisor,,801,District,District 3,1,Candidate Alpha,,,2,Precinct,Pct 2,Total,false,1,1,Nonpartisan,2000',
        '401,40,2026-06-02,Primary,,, ,80,County Supervisor,,801,District,District 3,2,Candidate Beta,,,1,Precinct,Pct 1,Total,false,1,1,Nonpartisan,1200',
        '401,40,2026-06-02,Primary,,, ,80,County Supervisor,,801,District,District 3,2,Candidate Beta,,,2,Precinct,Pct 2,Total,true,1,1,Nonpartisan,2300',
        '401,40,2026-06-02,Primary,,, ,80,County Supervisor,,801,District,District 3,3,Candidate Gamma,,,1,Precinct,Pct 1,Total,false,1,1,Nonpartisan,800',
        '401,40,2026-06-02,Primary,,, ,80,County Supervisor,,801,District,District 3,3,Candidate Gamma,,,3,Precinct,Pct 3,Total,true,1,1,Nonpartisan,1500',
      ].join('\n');

      // Humboldt Auditor-Controller (June 2, 2026): winner gets 62% majority (>50%), while
      // runner-up also carries is_winner=true in one precinct.
      const humboldtMajorityCsv = [
        V2_CSV_26_HEADER,
        '402,41,2026-06-02,Primary,,, ,81,Auditor-Controller,,802,County,Humboldt County,1,Majority Winner,,,1,Precinct,Pct 1,Total,true,1,1,Nonpartisan,6200',
        '402,41,2026-06-02,Primary,,, ,81,Auditor-Controller,,802,County,Humboldt County,2,Runner Up,,,1,Precinct,Pct 1,Total,false,1,1,Nonpartisan,2800',
        '402,41,2026-06-02,Primary,,, ,81,Auditor-Controller,,802,County,Humboldt County,2,Runner Up,,,2,Precinct,Pct 2,Total,true,1,1,Nonpartisan,1000',
      ].join('\n');

      const [yoloTally] = parseCiveraV2Csv(YOLO_V2, yoloSup3Csv, { date: '2026-06-02' });
      if (yoloTally === undefined) throw new Error('missing Yolo supervisor tally');
      expect(yoloTally.candidates.every((c) => c.isWinner === undefined)).toBe(true);

      const yoloResult = tallyToResult({
        tally: yoloTally,
        officeSlug: 'ca-yolo-sup-3',
        electionDate: '2026-06-02',
        kind: 'primary',
        party: null,
        magnitude: 1,
        electionKey: null,
        turnoutClass: 'primary',
        certified: true,
        sourceUrl: 'https://electionstats.elections.yolocounty.gov/api/download_search.csv',
        checkedAt: '2026-07-10T00:00:00.000Z',
        requireMajority: true,
      });
      expect('skipped' in yoloResult).toBe(false);
      if ('skipped' in yoloResult) throw new Error('unexpected skip');
      // 4200 / 10000 = 42% <= 50%: advances to November runoff, NO winner seated from June!
      expect(yoloResult.total_votes).toBe(10000);
      expect(yoloResult.winner_votes).toBeNull();
      expect(yoloResult.margin_votes).toBeNull();
      expect(yoloResult.contested).toBe(true);
      expect(yoloResult.candidates).toEqual([
        { name: 'Candidate Alpha', party: null, votes: 4200, winner: false },
        { name: 'Candidate Beta', party: null, votes: 3500, winner: false },
        { name: 'Candidate Gamma', party: null, votes: 2300, winner: false },
      ]);

      const [humboldtTally] = parseCiveraV2Csv(HUMBOLDT_V2, humboldtMajorityCsv, {
        date: '2026-06-02',
      });
      if (humboldtTally === undefined) throw new Error('missing Humboldt auditor tally');
      const humboldtResult = tallyToResult({
        tally: humboldtTally,
        officeSlug: 'ca-humboldt-auditor',
        electionDate: '2026-06-02',
        kind: 'primary',
        party: null,
        magnitude: 1,
        electionKey: null,
        turnoutClass: 'primary',
        certified: true,
        sourceUrl: 'https://humboldtca.elstats.civera.com/api/download_search.csv',
        checkedAt: '2026-07-10T00:00:00.000Z',
        requireMajority: true,
      });
      expect('skipped' in humboldtResult).toBe(false);
      if ('skipped' in humboldtResult) throw new Error('unexpected skip');
      // 6200 / 10000 = 62% > 50%: outright June majority win!
      expect(humboldtResult.total_votes).toBe(10000);
      expect(humboldtResult.winner_votes).toBe(6200);
      expect(humboldtResult.margin_votes).toBe(2400);
      expect(humboldtResult.candidates).toEqual([
        { name: 'Majority Winner', party: null, votes: 6200, winner: true },
        { name: 'Runner Up', party: null, votes: 3800, winner: false },
      ]);
    });
  });
});
