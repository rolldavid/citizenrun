import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { tallyToResult } from './aggregate.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { repeatedResults } from './index.ts';
import {
  NM_OFFICIAL_EIDS,
  NM_RESULTS_COLUMNS,
  NM_SEARCH_URL,
  SOURCE,
  SOURCE_IDS,
  mergeSharedMagistrateDivisions,
  nmDownloadUrl,
  nmEvents,
  nmOfficialCsvUrl,
  nmResults,
  parseNmOfficialCsv,
  parseNmText,
  stripOfficialTrailingCounty,
} from './nm.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-2/nm');
const LOCAL = '2023-11-07';
const PRIMARY = '2024-06-04';

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(list: readonly ContestTally[], name: string, district: string | null): ContestTally {
  const found = list.find((t) => t.contestName === name && t.districtText === district);
  if (found === undefined) throw new Error(`no contest ${name} ${district ?? ''}`);
  return found;
}

function votes(t: ContestTally): [string, number][] {
  return t.candidates.map((c) => [c.name, c.votes]);
}

describe('nm-sos-results parse', () => {
  it('reads a regular local election: each contest summed over its county rows', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const list = await nmResults.parse(bytes, LOCAL);
    // Hand-checked against the file: six candidate contests, one with a suppressed count left out,
    // and the ballot question's rows skipped.
    expect(list.map((t) => [t.contestName, t.districtText])).toEqual([
      ['City Councilor', 'Sunland Park - 5'],
      ['Municipal Judge', 'Angel Fire - 600'],
      ['Soil-Water Supervisor', 'Carrizozo'],
      ['Soil-Water Supervisor Landowner', 'Ciudad'],
      ['Village Councilor At Large', 'Chama - 215'],
    ]);
    const judge = find(list, 'Municipal Judge', 'Angel Fire - 600');
    expect(judge).toMatchObject({
      jurisdictionText: 'Colfax',
      partyText: null,
      electionLabel: 'Regular Local Election',
      magnitude: 1,
      writeInTotal: 0,
    });
    // The count lines `Total Votes Cast` and `Total Ballots Cast` are no candidates.
    expect(votes(judge)).toEqual([['Richard Steven Hill', 324]]);
    expect(votes(find(list, 'City Councilor', 'Sunland Park - 5'))).toEqual([
      ['Maria M. Burciaga', 80],
      ['Olga Nunez', 50],
    ]);
    const chama = find(list, 'Village Councilor At Large', 'Chama - 215');
    expect(chama).toMatchObject({ jurisdictionText: 'Rio Arriba', magnitude: 2 });
    expect(votes(chama)).toEqual([
      ['Jolene L. Jones', 93],
      ['Jose Andres Martinez', 95],
    ]);
  });

  it('a contest in several counties has no one jurisdiction', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const list = await nmResults.parse(bytes, LOCAL);
    const ciudad = find(list, 'Soil-Water Supervisor Landowner', 'Ciudad');
    expect(ciudad).toMatchObject({ jurisdictionText: null, magnitude: 2 });
    expect(votes(ciudad)).toEqual([
      ['Leonard Severin Pederson II', 13122],
      ['Maria Christina Young', 37795],
      ['Richard J. Torres', 21043],
      ['Thomas Ivey Allen', 27666],
    ]);
    expect(find(list, 'Soil-Water Supervisor', 'Carrizozo').jurisdictionText).toBeNull();
  });

  it('a contest whose county rows hold a suppressed count is left out', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const text = decodeText(bytes);
    // Vaughn's municipal judge: its Guadalupe County voter-privacy rows read `*`.
    expect(text).toMatch(/^13759,.*,County,Guadalupe,Voter Privacy,.*,\*,/mu);
    const list = parseNmText(text, LOCAL);
    expect(list.some((t) => t.districtText === 'Vaughn')).toBe(false);
  });

  it('reads a primary with its party', async () => {
    const { bytes } = await sample('download_search-2024-06-04.csv');
    const list = await nmResults.parse(bytes, PRIMARY);
    expect(list).toHaveLength(5);
    const commission = find(list, 'County Commissioner', 'Bernalillo - 2');
    expect(commission).toMatchObject({
      jurisdictionText: 'Bernalillo',
      partyText: 'Democratic',
      electionLabel: 'Primary',
      magnitude: 1,
    });
    expect(votes(commission)).toEqual([
      ['Frank A. Baca', 4107],
      ['William J. Walker', 1188],
    ]);
    const chaves = find(list, 'County Commissioner', 'Chaves - 2');
    expect(chaves.partyText).toBe('Republican');
    expect(votes(chaves)).toEqual([
      ['Charles W. Waltrip', 172],
      ['R. Cliff Waide', 785],
    ]);
    const house = list.filter((t) => t.contestName === 'United States Representative');
    expect(house.map((t) => [t.partyText, votes(t)])).toEqual([
      ['Democratic', [['Gabriel Vasquez', 29549]]],
      ['Republican', [['Yvette Herrell', 23093]]],
    ]);
  });

  it('rows of another date are not this export’s', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    await expect(nmResults.parse(bytes, '2023-11-08')).resolves.toEqual([]);
  });

  it('an unknown header fails', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const text = decodeText(bytes).replace('contest_id,', 'race_id,');
    expect(() => parseNmText(text, LOCAL)).toThrow(ResultsFormatError);
  });

  it('malformed file', async () => {
    const { bytes } = await sample('download_search-2023-11-07-truncated.csv');
    await expect(nmResults.parse(bytes, LOCAL)).rejects.toThrow(ResultsFormatError);
  });

  it('the header is the saved file’s', async () => {
    const { bytes } = await sample('download_search-2024-06-04.csv');
    const [header] = decodeText(bytes).split('\n');
    expect(header?.split(',')).toEqual(NM_RESULTS_COLUMNS);
  });
});

describe('nm-sos-results search page and downloads', () => {
  it('lists the database’s elections by date', async () => {
    const { bytes } = await sample('search-page.html');
    const events = nmEvents(decodeText(bytes));
    expect(events).toContainEqual({ id: 29, date: LOCAL, label: 'Regular Local Election' });
    expect(events).toContainEqual({ id: 30, date: PRIMARY, label: 'Primary' });
    expect(events).toContainEqual({ id: 26, date: '2021-06-01', label: 'Special' });
  });

  it('the download of a date’s elections is the one the saved file came from', async () => {
    expect(nmDownloadUrl([29])).toBe((await sample('download_search-2023-11-07.csv')).url);
    expect(nmDownloadUrl([30])).toBe((await sample('download_search-2024-06-04.csv')).url);
  });

  it('a page without the list fails', () => {
    expect(() => nmEvents('<html><body></body></html>')).toThrow(ResultsFormatError);
  });

  it('lists the dates from 2018 on and downloads a date through the fetch layer', async () => {
    const page = await sample('search-page.html');
    const primary = await sample('download_search-2024-06-04.csv');
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === NM_SEARCH_URL)
        return { kind: 'body', contentType: 'text/html', body: page.bytes };
      if (url === primary.url)
        return { kind: 'body', contentType: 'text/csv', body: primary.bytes };
      return undefined;
    });
    expect(await nmResults.listDates(ctx)).toEqual([
      '2018-06-05',
      '2018-11-06',
      '2019-11-05',
      '2020-06-02',
      '2020-11-03',
      '2021-06-01',
      '2021-11-02',
      '2022-06-07',
      '2022-11-08',
      '2023-11-07',
      '2024-04-09',
      '2024-06-04',
      '2024-11-05',
      '2025-11-04',
      '2026-03-03',
      '2026-06-02',
      '2026-11-03',
    ]);
    const stored = await nmResults.fetchDate(ctx, PRIMARY, null);
    expect(stored).toMatchObject({ date: PRIMARY, url: primary.url });
    // A date the database does not hold asks for nothing more.
    expect(await nmResults.fetchDate(ctx, '2023-11-08', null)).toBeNull();
    // The search page is read once per run.
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([
      ['fetch', NM_SEARCH_URL],
      ['download', primary.url],
    ]);
  });

  it('is New Mexico’s export source, read through the inventory', () => {
    expect(SOURCE).toBe(nmResults);
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({
      id: 'nm-sos-results',
      state: 'NM',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 3,
    });
  });

  it('upgrades 2023-11-07, 2024-04-09, and 2026-03-03 to official CSVs, keeps prior copy if download fails, holds Rio Rancho 2026 runoff, and strips trailing county suffixes', async () => {
    expect(NM_OFFICIAL_EIDS['2023-11-07']).toBe(2858);
    expect(NM_OFFICIAL_EIDS['2024-04-09']).toBe(2877);
    expect(NM_OFFICIAL_EIDS['2026-03-03']).toBe(2901);
    expect(nmResults.expectedExportUrls?.('2023-11-07')).toEqual([nmOfficialCsvUrl(2858)]);
    expect(nmResults.expectedExportUrls?.('2024-04-09')).toEqual([nmOfficialCsvUrl(2877)]);
    expect(nmResults.expectedExportUrls?.('2026-03-03')).toEqual([nmOfficialCsvUrl(2901)]);
    expect(nmResults.expectedExportUrls?.('2024-06-04')).toEqual([]);

    // When official download fails and a prior stored copy exists, fetchDate returns null so the
    // runner keeps the earlier copy without hitting the rate-limited database.
    const previous = {
      date: '2023-11-07',
      objectKey: 'datasets/nm-sos-results-20231107/2026-12-01/export.csv',
      url: nmDownloadUrl([29]),
      sha256: 'b'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-01T00:00:00.000Z',
    };
    const { ctx: failingCtx, fetcher: failingFetcher } = scriptedRun(() => undefined);
    expect(await nmResults.fetchDate(failingCtx, '2023-11-07', previous)).toBeNull();
    expect(failingFetcher.requests.map((r) => [r.mode, r.url])).toEqual([
      ['download', nmOfficialCsvUrl(2858)],
    ]);

    // Stripping official trailing county suffixes from RaceName.
    expect(stripOfficialTrailingCounty('COUNTY CLERK - BERNALILLO - BERNALILLO')).toEqual({
      raceName: 'COUNTY CLERK',
      county: 'Bernalillo',
    });
    expect(stripOfficialTrailingCounty('MAGISTRATE JUDGE DIVISION 1 - CHAVES - CHAVES')).toEqual({
      raceName: 'MAGISTRATE JUDGE DIVISION 1',
      county: 'Chaves',
    });
    expect(stripOfficialTrailingCounty('CITY COUNCILOR DISTRICT 3 - SANDOVAL/BERNALILLO')).toEqual({
      raceName: 'CITY COUNCILOR DISTRICT 3',
      county: null,
    });

    // Rio Rancho Mayor 2026-03-03 with top candidate <= 50% sets holdWinner: true (went to April runoff).
    const officialHeader =
      'RaceID,RaceName,PartyCode,AreaType,AreaNum,OfficeSeqNo,BallotOrder,CandidateID,CandidateName,CurrentDateTime,VoteFor,CandidateVotes,CandidatePercentage,PrecinctsReporting';
    const marchCsv = [
      `\uFEFF${officialHeader}`,
      '401,MAYOR - SANDOVAL,NON,City,CITY OF RIO RANCHO,1,1,4001,Alex Sample,03/10/2026,1,4500,45.0,100',
      '401,MAYOR - SANDOVAL,NON,City,CITY OF RIO RANCHO,1,2,4002,Blair Sample,03/10/2026,1,3500,35.0,100',
      '401,MAYOR - SANDOVAL,NON,City,CITY OF RIO RANCHO,1,3,4003,Casey Sample,03/10/2026,1,2000,20.0,100',
      '402,CITY COUNCILOR DISTRICT 2 - SANDOVAL/BERNALILLO,NON,City,CITY OF RIO RANCHO,2,1,4004,Dana Sample,03/10/2026,1,1800,60.0,100',
      '402,CITY COUNCILOR DISTRICT 2 - SANDOVAL/BERNALILLO,NON,City,CITY OF RIO RANCHO,2,2,4005,Ellis Sample,03/10/2026,1,1200,40.0,100',
    ].join('\n');
    const marchTallies = parseNmOfficialCsv(marchCsv, '2026-03-03');
    const mayor = marchTallies.find((t) => t.contestName === 'MAYOR');
    expect(mayor).toMatchObject({
      contestName: 'MAYOR',
      districtText: 'CITY OF RIO RANCHO',
      electionLabel: 'Municipal Officer Election',
      holdWinner: true,
    });
    const councilor = marchTallies.find((t) => t.contestName === 'CITY COUNCILOR DISTRICT 2');
    expect(councilor?.holdWinner).toBeUndefined();
  });

  it('holds the 8 disputed November 2025 local contests when parsed from the earlier ElectionStats database CSV', () => {
    const makeDbRow = (
      contestId: string,
      officeName: string,
      districtName: string,
      candidateName: string,
      votes: number,
      seats = 1,
    ): string =>
      [
        contestId,
        '31',
        '2025-11-04',
        'Regular Local Election',
        '',
        '',
        '',
        '100',
        officeName,
        '',
        '200',
        'Local',
        districtName,
        '300',
        candidateName,
        '',
        '',
        '400',
        'County',
        'Lea',
        'All',
        'true',
        String(seats),
        '',
        '',
        String(votes),
        '',
        '',
        '',
        '',
      ].join(',');

    const dbCsv = [
      NM_RESULTS_COLUMNS.join(','),
      makeDbRow('1', 'Mayor', 'Jal', 'Stale Jal Winner', 150),
      makeDbRow('2', 'Mayor', 'Maxwell', 'Stale Maxwell Winner', 45),
      makeDbRow('3', 'Village Councilor', 'Milan - 600', 'Stale Milan Winner', 210, 2),
      makeDbRow('4', 'Village Councilor', 'Bosque Farms - 600', 'Stale Bosque Winner', 310, 2),
      makeDbRow('5', 'Village Councilor', 'Wagon Mound', 'Stale Wagon Mound Winner', 60, 2),
      makeDbRow(
        '6',
        'School Board Member',
        'Dexter Consolidated Schools',
        'Stale Dexter Winner',
        112,
      ),
      makeDbRow('7', 'School Board Member', 'Mora Independent Schools', 'Stale Mora Winner', 180),
      makeDbRow('8', 'School Board Member', 'Texico Municipal Schools', 'Stale Texico Winner', 95),
      makeDbRow('9', 'Mayor', 'Silver City', 'Confirmed Silver City Winner', 1840),
    ].join('\n');

    const tallies = parseNmText(dbCsv, '2025-11-04');
    expect(tallies.map((t) => [t.contestName, t.districtText])).toEqual([['Mayor', 'Silver City']]);
  });

  it('parses official canvass export 2897 cleanly, prefers it for 2025-11-04, handles recounts, and holds Dexter and Mora', async () => {
    const officialHeader =
      'RaceID,RaceName,PartyCode,AreaType,AreaNum,OfficeSeqNo,BallotOrder,CandidateID,CandidateName,CurrentDateTime,VoteFor,CandidateVotes,CandidatePercentage,PrecinctsReporting';
    const officialCsv = [
      `\uFEFF${officialHeader}`,
      // Confirmed official winner for Jal Mayor (official file wins over database).
      '101,MAYOR,NON,Local,Jal,1,1,1001,Official Jal Winner,11/26/2025,1,205,52.0,100',
      '101,MAYOR,NON,Local,Jal,1,2,1002,Runner Up,11/26/2025,1,189,48.0,100',
      // Confirmed official winner for Texico School Board.
      '102,SCHOOL BOARD MEMBER,NON,Local,Texico Municipal Schools,2,1,1003,Official Texico Winner,11/26/2025,1,144,54.5,100',
      '102,SCHOOL BOARD MEMBER,NON,Local,Texico Municipal Schools,2,2,1004,Texico Opponent,11/26/2025,1,120,45.5,100',
      // Held pending manual review in official file 2897 (Dexter near tie, Mora seat count discrepancy).
      '103,SCHOOL BOARD MEMBER,NON,Local,Dexter Consolidated Schools,3,1,1005,Dexter A,11/26/2025,1,121,50.2,100',
      '103,SCHOOL BOARD MEMBER,NON,Local,Dexter Consolidated Schools,3,2,1006,Dexter B,11/26/2025,1,120,49.8,100',
      '104,SCHOOL BOARD MEMBER,NON,Local,Mora Independent Schools,4,1,1007,Mora A,11/26/2025,2,200,60.0,100',
      // Recount row with same winner: recount count replaces first count rather than summing.
      '105,VILLAGE COUNCILOR,NON,Local,Milan,5,1,1008,Milan Recount Winner,11/26/2025,1,240,51.1,100',
      '105,VILLAGE COUNCILOR,NON,Local,Milan,5,2,1009,Milan Runner Up,11/26/2025,1,230,48.9,100',
      '105,VILLAGE COUNCILOR,NON,Local,Milan,5,1,1008,Milan Recount Winner,11/26/2025,1,242,51.2,100',
      '105,VILLAGE COUNCILOR,NON,Local,Milan,5,2,1009,Milan Runner Up,11/26/2025,1,231,48.8,100',
      // Ballot question skipped.
      '106,GENERAL OBLIGATION BOND,NON,Local,Jal,6,1,1010,For,11/26/2025,1,300,60.0,100',
      '106,GENERAL OBLIGATION BOND,NON,Local,Jal,6,2,1011,Against,11/26/2025,1,200,40.0,100',
    ].join('\n');

    const tallies = parseNmOfficialCsv(officialCsv, '2025-11-04');
    expect(tallies.map((t) => [t.contestName, t.districtText])).toEqual([
      ['MAYOR', 'Jal'],
      ['SCHOOL BOARD MEMBER', 'Texico Municipal Schools'],
      ['VILLAGE COUNCILOR', 'Milan'],
    ]);
    // parseNmText auto-detects the official CSV layout too.
    expect(parseNmText(officialCsv, '2025-11-04')).toEqual(tallies);
    expect(votes(find(tallies, 'MAYOR', 'Jal'))).toEqual([
      ['Official Jal Winner', 205],
      ['Runner Up', 189],
    ]);
    // Recount totals are used without adding them to the initial count.
    expect(votes(find(tallies, 'VILLAGE COUNCILOR', 'Milan'))).toEqual([
      ['Milan Recount Winner', 242],
      ['Milan Runner Up', 231],
    ]);

    // fetchDate prefers official file 2897 for 2025-11-04 without requesting ElectionStats.
    const officialUrl = nmOfficialCsvUrl(NM_OFFICIAL_EIDS['2025-11-04'] ?? 2897);
    expect(officialUrl).toBe(
      'https://electionresults.sos.nm.gov/resultsCSV.aspx?text=All&type=STATE&map=CTY&eid=2897',
    );
    const officialBytes = Buffer.from(officialCsv, 'utf8');
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === officialUrl)
        return { kind: 'body', contentType: 'text/csv', body: officialBytes };
      return undefined;
    });
    const stored = await nmResults.fetchDate(ctx, '2025-11-04', null);
    expect(stored).toMatchObject({ date: '2025-11-04', url: officialUrl });
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([['download', officialUrl]]);
  });

  it('prefers official file 2917 for 2026-11-03 and resolves all 70 NM House seats (contested + unopposed) and Senate District 33', async () => {
    const officialHeader =
      'RaceID,RaceName,PartyCode,AreaType,AreaNum,OfficeSeqNo,BallotOrder,CandidateID,CandidateName,CurrentDateTime,VoteFor,CandidateVotes,CandidatePercentage,PrecinctsReporting';
    const csvLines: string[] = [`\uFEFF${officialHeader}`];
    // Build all 70 House seats: 32 contested (districts 1..32) + 38 unopposed single-name (33..70).
    for (let dist = 1; dist <= 70; dist++) {
      const raceId = 2000 + dist;
      const raceName =
        dist <= 20
          ? 'STATE REPRESENTATIVE'
          : dist <= 45
            ? `STATE REPRESENTATIVE - DISTRICT ${String(dist).padStart(2, '0')}`
            : 'STATE REPRESENTATIVE';
      const areaNum =
        dist <= 20 ? `DISTRICT ${String(dist).padStart(2, '0')}` : dist <= 45 ? '' : String(dist);
      const areaType = dist % 2 === 0 ? 'LD' : 'State';
      csvLines.push(
        `${String(raceId)},${raceName},DEM,${areaType},${areaNum},${String(dist)},1,${String(dist * 10 + 1)},House Winner ${String(dist)},11/24/2026,1,${String(8000 + dist)},100.0,100`,
      );
      if (dist <= 32) {
        csvLines.push(
          `${String(raceId)},${raceName},REP,${areaType},${areaNum},${String(dist)},2,${String(dist * 10 + 2)},House RunnerUp ${String(dist)},11/24/2026,1,${String(5000 + dist)},40.0,100`,
        );
      }
    }
    // Add the 71st legislative contest: Senate District 33 (vacancy election on 2026-11-03).
    csvLines.push(
      '2999,STATE SENATOR - DISTRICT 33 (UNEXPIRED TERM),REP,SD,DISTRICT 33,99,1,9901,Senate 33 Winner,11/24/2026,1,18240,62.0,100',
    );
    csvLines.push(
      '2999,STATE SENATOR - DISTRICT 33 (UNEXPIRED TERM),DEM,SD,DISTRICT 33,99,2,9902,Senate 33 Opponent,11/24/2026,1,11180,38.0,100',
    );

    const officialCsv = csvLines.join('\n');
    const tallies = parseNmOfficialCsv(officialCsv, '2026-11-03');
    expect(tallies).toHaveLength(71);

    const houseOffices: ContestOffice[] = Array.from({ length: 70 }, (_, idx) => {
      const n = idx + 1;
      return {
        slug: `nm-new-mexico-state-house-district-${String(n)}`,
        title: `New Mexico State Representative, District ${String(n)}`,
        jurisdictionKey: 'state:NM',
        districtKey: `tiger:sldl:35${String(n).padStart(3, '0')}`,
        officeTypeId: 'state-house',
        seats: 1,
        placeholder: false,
      };
    });
    const senate33Office: ContestOffice = {
      slug: 'nm-new-mexico-state-senate-district-33',
      title: 'New Mexico State Senator, District 33',
      jurisdictionKey: 'state:NM',
      districtKey: 'tiger:sldu:35033',
      officeTypeId: 'state-senate',
      seats: 1,
      placeholder: false,
    };
    const parse: ParseContext = {
      state: 'NM',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00Z',
      jurisdictions: [],
      districts: [
        ...houseOffices.map((o, idx) => ({
          key: o.districtKey,
          jurisdictionKey: 'state:NM',
          name: `State House District ${String(idx + 1)}`,
        })),
        {
          key: senate33Office.districtKey,
          jurisdictionKey: 'state:NM',
          name: 'State Senate District 33',
        },
      ],
      offices: [...houseOffices, senate33Office],
      elections: houseOffices.map((o) => ({
        key: `${o.slug}|2026-11-03|general|`,
        officeSlug: o.slug,
        date: '2026-11-03',
        kind: 'general' as const,
        party: null,
      })),
      tracks: [],
      officeholders: [],
    };
    const emptyInventory: InventoryResolveContext = { rules: [], units: [], offices: [] };
    const officialUrl = nmOfficialCsvUrl(NM_OFFICIAL_EIDS['2026-11-03'] ?? 2917);
    expect(officialUrl).toBe(
      'https://electionresults.sos.nm.gov/resultsCSV.aspx?text=All&type=STATE&map=CTY&eid=2917',
    );

    const winnersBySlug = new Map<string, { winner: string; contested: boolean | null }>();
    for (const tally of tallies) {
      const resolved = resolveResultContest(
        'NM',
        tally,
        '2026-11-03',
        officialUrl,
        parse,
        nmResults,
        emptyInventory,
      );
      expect(resolved, `${tally.contestName} ${tally.districtText ?? ''}`).not.toBeNull();
      if (resolved === null) continue;
      const result = tallyToResult({
        tally,
        officeSlug: resolved.officeSlug,
        electionDate: '2026-11-03',
        kind: resolved.kind,
        party: resolved.party,
        magnitude: tally.magnitude,
        electionKey: resolved.electionKey,
        turnoutClass: 'midterm_general',
        certified: true,
        sourceUrl: officialUrl,
        checkedAt: '2026-12-26T00:00:00.000Z',
      });
      expect('skipped' in result).toBe(false);
      if ('skipped' in result) continue;
      const winners = (result.candidates ?? []).filter((c) => c.winner).map((c) => c.name);
      expect(winners).toHaveLength(1);
      winnersBySlug.set(resolved.officeSlug, {
        winner: winners[0] ?? '',
        contested: result.contested,
      });
    }

    expect(winnersBySlug.size).toBe(71);
    expect(winnersBySlug.get('nm-new-mexico-state-house-district-1')).toEqual({
      winner: 'House Winner 1',
      contested: true,
    });
    expect(winnersBySlug.get('nm-new-mexico-state-house-district-33')).toEqual({
      winner: 'House Winner 33',
      contested: false,
    });
    expect(winnersBySlug.get('nm-new-mexico-state-house-district-70')).toEqual({
      winner: 'House Winner 70',
      contested: false,
    });
    expect(winnersBySlug.get('nm-new-mexico-state-senate-district-33')).toEqual({
      winner: 'Senate 33 Winner',
      contested: true,
    });

    // fetchDate prefers official file 2917 for 2026-11-03 without touching ElectionStats.
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === officialUrl) {
        return { kind: 'body', contentType: 'text/csv', body: Buffer.from(officialCsv, 'utf8') };
      }
      return undefined;
    });
    const stored = await nmResults.fetchDate(ctx, '2026-11-03', null);
    expect(stored).toMatchObject({ date: '2026-11-03', url: officialUrl });
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([['download', officialUrl]]);
  });

  it('joins shared countywide magistrate divisions without letting losers displace another division winner, while keeping Lea and San Juan separate', () => {
    const officialHeader =
      'RaceID,RaceName,PartyCode,AreaType,AreaNum,OfficeSeqNo,BallotOrder,CandidateID,CandidateName,CurrentDateTime,VoteFor,CandidateVotes,CandidatePercentage,PrecinctsReporting';
    const officialCsv = [
      `\uFEFF${officialHeader}`,
      // Chaves (2-seat at_large shared office): Division 1 runner-up (9000) beats Division 2 winner (6000) in raw votes.
      // Joining by division winner must keep Div 1 Winner (10000) and Div 2 Winner (6000), never Div 1 Loser (9000).
      '301,MAGISTRATE JUDGE,REP,County,CHAVES - DIVISION 1,1,1,3001,Chaves Div1 Winner,11/24/2026,1,10000,52.6,100',
      '301,MAGISTRATE JUDGE,DEM,County,CHAVES - DIVISION 1,1,2,3002,Chaves Div1 Loser,11/24/2026,1,9000,47.4,100',
      '302,MAGISTRATE JUDGE,REP,County,CHAVES - DIVISION 2,2,1,3003,Chaves Div2 Winner,11/24/2026,1,6000,100.0,100',
      // Doña Ana (7-seat at_large shared office): 2 resolved divisions + 1 tied division (withheld, not guessed).
      '303,MAGISTRATE JUDGE - DIVISION 01,DEM,County,DONA ANA,3,1,3004,DonaAna Div1 Winner,11/24/2026,1,14000,60.0,100',
      '303,MAGISTRATE JUDGE - DIVISION 01,REP,County,DONA ANA,3,2,3005,DonaAna Div1 Loser,11/24/2026,1,9300,40.0,100',
      '304,MAGISTRATE JUDGE - DIVISION 02,DEM,County,DONA ANA,4,1,3006,DonaAna Div2 Winner,11/24/2026,1,12500,100.0,100',
      '305,MAGISTRATE JUDGE - DIVISION 03,DEM,County,DONA ANA,5,1,3007,DonaAna Tie A,11/24/2026,1,5000,50.0,100',
      '305,MAGISTRATE JUDGE - DIVISION 03,REP,County,DONA ANA,5,2,3008,DonaAna Tie B,11/24/2026,1,5000,50.0,100',
      // Catron (single-seat at_large office): stays unmerged with its runner-up intact.
      '306,MAGISTRATE JUDGE,REP,County,CATRON,6,1,3009,Catron Winner,11/24/2026,1,1200,60.0,100',
      '306,MAGISTRATE JUDGE,DEM,County,CATRON,6,2,3010,Catron RunnerUp,11/24/2026,1,800,40.0,100',
      // San Juan & Lea (by_district division offices): MUST remain separate tallies per division.
      '307,MAGISTRATE JUDGE,REP,County,SAN JUAN - DIVISION 1,7,1,3011,SanJuan Div1 Winner,11/24/2026,1,15000,100.0,100',
      '308,MAGISTRATE JUDGE,REP,County,SAN JUAN - DIVISION 4,8,1,3012,SanJuan Div4 Winner,11/24/2026,1,14200,100.0,100',
      '309,MAGISTRATE JUDGE,REP,County,LEA - DIVISION 2,9,1,3013,Lea Div2 Winner,11/24/2026,1,11000,100.0,100',
      // Public Education Commission (2026 cycle: District 2).
      '310,PUBLIC EDUCATION COMMISSIONER,REP,State,DISTRICT 02,10,1,3014,PEC Dist2 Winner,11/24/2026,1,42000,55.0,100',
      '310,PUBLIC EDUCATION COMMISSIONER,DEM,State,DISTRICT 02,10,2,3015,PEC Dist2 RunnerUp,11/24/2026,1,34300,45.0,100',
    ].join('\n');

    const tallies = parseNmOfficialCsv(officialCsv, '2026-11-03');

    const chaves = tallies.filter((t) => t.jurisdictionText === 'Chaves');
    expect(chaves).toHaveLength(1);
    const [chavesTally] = chaves;
    expect(chavesTally).toMatchObject({
      contestName: 'Magistrate Judge',
      jurisdictionText: 'Chaves',
      districtText: null,
      electionLabel: 'General',
      magnitude: 2,
      writeInTotal: 0,
    });
    expect(chavesTally === undefined ? [] : votes(chavesTally)).toEqual([
      ['Chaves Div1 Winner', 10000],
      ['Chaves Div2 Winner', 6000],
    ]);

    const donaAna = tallies.filter((t) => t.jurisdictionText === 'Doña Ana');
    expect(donaAna).toHaveLength(1);
    const [donaAnaTally] = donaAna;
    expect(donaAnaTally?.magnitude).toBe(2);
    expect(donaAnaTally === undefined ? [] : votes(donaAnaTally)).toEqual([
      ['DonaAna Div1 Winner', 14000],
      ['DonaAna Div2 Winner', 12500],
    ]);

    const catron = tallies.filter((t) => t.jurisdictionText === 'Catron');
    expect(catron).toHaveLength(1);
    const [catronTally] = catron;
    expect(catronTally?.magnitude).toBe(1);
    expect(catronTally === undefined ? [] : votes(catronTally)).toEqual([
      ['Catron RunnerUp', 800],
      ['Catron Winner', 1200],
    ]);

    const sanJuan = tallies.filter((t) => t.jurisdictionText === 'San Juan');
    expect(sanJuan.map((t) => [t.districtText, votes(t)])).toEqual([
      ['Division 1', [['SanJuan Div1 Winner', 15000]]],
      ['Division 4', [['SanJuan Div4 Winner', 14200]]],
    ]);

    const lea = tallies.filter((t) => t.jurisdictionText === 'Lea');
    expect(lea.map((t) => [t.districtText, votes(t)])).toEqual([
      ['Division 2', [['Lea Div2 Winner', 11000]]],
    ]);

    // Verify none of the resolved contests collide in repeatedResults.
    const parse: ParseContext = {
      state: 'NM',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00Z',
      jurisdictions: [
        { key: 'census:170358', kind: 'county', name: 'Chaves County', parentKey: 'state:NM' },
        { key: 'census:170360', kind: 'county', name: 'Doña Ana County', parentKey: 'state:NM' },
        { key: 'census:170363', kind: 'county', name: 'Catron County', parentKey: 'state:NM' },
        { key: 'census:213102', kind: 'county', name: 'San Juan County', parentKey: 'state:NM' },
        { key: 'census:170368', kind: 'county', name: 'Lea County', parentKey: 'state:NM' },
      ],
      districts: [],
      offices: [
        {
          slug: 'nm-chaves-county-magistrate-judge',
          title: 'Chaves County Magistrate Judge',
          jurisdictionKey: 'census:170358',
          districtKey: 'tiger:county:35005',
          officeTypeId: 'trial-judge',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'nm-dona-ana-county-magistrate-judge',
          title: 'Doña Ana County Magistrate Judge',
          jurisdictionKey: 'census:170360',
          districtKey: 'tiger:county:35013',
          officeTypeId: 'trial-judge',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'nm-catron-county-magistrate-judge',
          title: 'Catron County Magistrate Judge',
          jurisdictionKey: 'census:170363',
          districtKey: 'tiger:county:35003',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-san-juan-county-magistrate-judge-division-1',
          title: 'San Juan County Magistrate Judge, Division 1',
          jurisdictionKey: 'census:213102',
          districtKey: 'parent_fallback:census:213102:division-1',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-san-juan-county-magistrate-judge-division-4',
          title: 'San Juan County Magistrate Judge, Division 4',
          jurisdictionKey: 'census:213102',
          districtKey: 'parent_fallback:census:213102:division-4',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-lea-county-magistrate-judge-division-2',
          title: 'Lea County Magistrate Judge, Division 2',
          jurisdictionKey: 'census:170368',
          districtKey: 'parent_fallback:census:170368:division-2',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-new-mexico-public-education-commission-district-2',
          title: 'Public Education Commission, District 2',
          jurisdictionKey: 'state:NM',
          districtKey: 'parent_fallback:state:NM:district-2',
          officeTypeId: 'state-education-board',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const emptyInventory: InventoryResolveContext = { rules: [], units: [], offices: [] };
    const resolved = tallies.flatMap((tally) => {
      const contest = resolveResultContest(
        'NM',
        tally,
        '2026-11-03',
        nmOfficialCsvUrl(2917),
        parse,
        nmResults,
        emptyInventory,
      );
      expect(contest, `${tally.contestName} ${tally.jurisdictionText ?? ''}`).not.toBeNull();
      return contest === null ? [] : [{ tally, contest }];
    });
    const isRepeated = repeatedResults('2026-11-03', resolved);
    expect(resolved.some(({ contest }) => isRepeated(contest))).toBe(false);
    expect(resolved.map(({ contest }) => contest.officeSlug).sort()).toEqual([
      'nm-catron-county-magistrate-judge',
      'nm-chaves-county-magistrate-judge',
      'nm-dona-ana-county-magistrate-judge',
      'nm-lea-county-magistrate-judge-division-2',
      'nm-new-mexico-public-education-commission-district-2',
      'nm-san-juan-county-magistrate-judge-division-1',
      'nm-san-juan-county-magistrate-judge-division-4',
    ]);

    // Direct check of mergeSharedMagistrateDivisions on ElectionStats-shaped tallies too.
    const mergedFromDb = mergeSharedMagistrateDivisions([
      {
        contestName: 'Magistrate Judge',
        jurisdictionText: 'Santa Fe',
        districtText: 'Santa Fe - Division 1',
        partyText: null,
        electionLabel: 'General',
        magnitude: 1,
        candidates: [
          { name: 'SantaFe Div1', partyText: 'Democratic', votes: 21000, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'Magistrate Judge',
        jurisdictionText: 'Santa Fe',
        districtText: 'Santa Fe - Division 2',
        partyText: null,
        electionLabel: 'General',
        magnitude: 1,
        candidates: [
          { name: 'SantaFe Div2', partyText: 'Democratic', votes: 19500, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
    expect(mergedFromDb).toHaveLength(1);
    expect(mergedFromDb[0]).toMatchObject({
      contestName: 'Magistrate Judge',
      jurisdictionText: 'Santa Fe',
      districtText: null,
      magnitude: 2,
    });
  });
});
