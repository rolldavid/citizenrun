import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_LAYOUT } from '../../__fixtures__/state-results/mn/zz-layout.fixtures.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { resolveContestMagnitude, tallyToResult } from './aggregate.ts';
import {
  MN_ELECTION_DATES,
  MN_MEDIA_FILES,
  MN_RESULTS_LAYOUTS,
  MN_VERIFIED_VOID_TOWNSHIP_CONTESTS,
  SOURCE,
  SOURCE_IDS,
  classifyMnContest,
  classifyMnTownOptionQuestion,
  extractMnLocalityFromTitle,
  extractMnMagnitude,
  extractMnLocalQuestionVotes,
  findMnVoidedTownshipOffices,
  isMnUnitCode,
  mnContestWinners,
  mnCountyName,
  mnDateFolderUrls,
  mnElectionDatesUpTo,
  mnExportFilesForDate,
  mnUniformElectionDatesForYear,
  parseMnBallotQuestions,
  parseMnElectionFolder,
  parseMnMediaFile,
  parseMnPrecinctStats,
  parseMnText,
  summarizeMnTurnout,
} from './mn.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/mn');
const TEXT = decodeText(new Uint8Array(readFileSync(join(DIR, 'zz-export.csv'))));

function contest(list: readonly ContestTally[], name: string, place: string | null): ContestTally {
  const found = list.find((t) => t.contestName === name && t.jurisdictionText === place);
  if (found === undefined) throw new Error(`no contest ${name} in ${place ?? 'no one place'}`);
  return found;
}

/** A fetcher that counts every call and answers none. */
function countingFetcher(): Fetcher & { calls: () => number } {
  let calls = 0;
  const refuse = (): Promise<never> => {
    calls += 1;
    return Promise.reject(new Error('no request is expected'));
  };
  return { fetch: refuse, download: refuse, stream: refuse, calls: () => calls };
}

describe('mn-sos-results parse', () => {
  it('the fixture export parses to hand-counted tallies', () => {
    const list = parseMnText(TEXT, [FIXTURE_LAYOUT]);
    expect(list.map((t) => [t.contestName, t.jurisdictionText])).toEqual([
      ['COUNCIL MEMBER WARD 2', 'Fixtureville'],
      ['FIXTURE STATEWIDE OFFICE', null],
      ['SCHOOL BOARD MEMBER', 'Fixture ISD 1'],
      ['SCHOOL BOARD MEMBER', 'Fixture ISD 2'],
    ]);
    // Summed by hand over the three precincts: 120 + 85 + 40 and 98 + 101 + 22.
    const council = contest(list, 'COUNCIL MEMBER WARD 2', 'Fixtureville');
    expect(council).toMatchObject({ districtText: 'WARD 2', magnitude: 1, partyText: null });
    expect(council.candidates.map((c) => [c.name, c.votes, c.writeIn])).toEqual([
      ['Fixture Candidate A', 245, false],
      ['Fixture Candidate B', 221, false],
      ['Fixture Write-In Person', 2, true],
    ]);
    // Two counties, no unit: no one place; each candidate's party as written.
    const statewide = contest(list, 'FIXTURE STATEWIDE OFFICE', null);
    expect(statewide.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Fixture Candidate J', 'FXA', 1110],
      ['Fixture Candidate K', 'FXB', 1010],
    ]);
  });

  it('a multi-seat contest carries its number to elect', () => {
    const list = parseMnText(TEXT, [FIXTURE_LAYOUT]);
    const board = contest(list, 'SCHOOL BOARD MEMBER', 'Fixture ISD 1');
    expect(board.magnitude).toBe(3);
    expect(board.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Fixture Candidate C', 340],
      ['Fixture Candidate D', 335],
      ['Fixture Candidate E', 220],
      ['Fixture Candidate F', 102],
    ]);
    expect(contest(list, 'SCHOOL BOARD MEMBER', 'Fixture ISD 2').magnitude).toBe(2);
  });

  it('one contest name in two units is two contests', () => {
    const list = parseMnText(TEXT, [FIXTURE_LAYOUT]);
    expect(
      contest(list, 'SCHOOL BOARD MEMBER', 'Fixture ISD 2').candidates.map((c) => [
        c.name,
        c.votes,
      ]),
    ).toEqual([
      ['Fixture Candidate G', 76],
      ['Fixture Candidate H', 67],
      ['Fixture Candidate I', 63],
    ]);
  });

  it('a write-in total is no candidate', () => {
    const list = parseMnText(TEXT, [FIXTURE_LAYOUT]);
    expect(list.some((t) => t.candidates.some((c) => c.name === 'WRITE-IN'))).toBe(false);
    expect(contest(list, 'COUNCIL MEMBER WARD 2', 'Fixtureville').writeInTotal).toBe(4);
    expect(contest(list, 'SCHOOL BOARD MEMBER', 'Fixture ISD 1').writeInTotal).toBe(7);
  });

  it('an unknown header throws ResultsFormatError', async () => {
    const renamed = TEXT.replace('Fixture Contest', 'Fixture Race');
    expect(() => parseMnText(renamed, [FIXTURE_LAYOUT])).toThrow(ResultsFormatError);
    expect(MN_RESULTS_LAYOUTS).toEqual([]);
    await expect(
      SOURCE.parse(new Uint8Array(readFileSync(join(DIR, 'zz-export.csv'))), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('parses the 16-column headerless semicolon media format across statewide, county, and school races', async () => {
    const media = [
      'MN;01;;0102;U.S. Senator;;1001;Alex Rivera;;;DFL;10;10;1200;54.55;2200',
      'MN;01;;0102;U.S. Senator;;2001;Jordan Patel;Jr.;;R;10;10;950;43.18;2200',
      'MN;01;;0102;U.S. Senator;;9901;WRITE-IN**;;;WI;10;10;50;2.27;2200',
      'MN;02;;0102;U.S. Senator;;1001;Alex Rivera;;;DFL;12;12;1800;60.00;3000',
      'MN;02;;0102;U.S. Senator;;2001;Jordan Patel;Jr.;;R;12;12;1150;38.33;3000',
      'MN;02;;0102;U.S. Senator;;9901;WRITE-IN;;;WI;12;12;30;1.00;3000',
      'MN;02;;0102;U.S. Senator;;9902;Casey Morales;;;WI;12;12;20;0.67;3000',
      'MN;01;;0391;State Representative District 1A;1A;1001;Morgan Chen;;;DFL;8;8;640;55.17;1160',
      'MN;01;;0391;State Representative District 1A;1A;2001;Taylor Brooks;;;R;8;8;520;44.83;1160',
      'MN;01;;0401;County Commissioner District 1;01;1001;Samira Ortiz;;;NP;5;5;410;51.25;800',
      'MN;01;;0401;County Commissioner District 1;01;2001;Devon Kim;;;NP;5;5;390;48.75;800',
      'MN;02;;0401;County Commissioner District 1;01;1001;Riley Nguyen;;;NP;6;6;500;55.56;900',
      'MN;02;;0401;County Commissioner District 1;01;2001;Jamie Park;;;NP;6;6;400;44.44;900',
      'MN;01;0005;6003;School Board Member (ISD #1) (Elect 4);0001;1001;Avery Grant;;;NP;1;1;210;35.00;600',
      'MN;01;0010;6003;School Board Member (ISD #1) (Elect 4);0001;1001;Avery Grant;;;NP;1;1;190;31.67;600',
      'MN;01;0005;6003;School Board Member (ISD #1) (Elect 4);0001;2001;Quinn Foster;;;NP;1;1;200;33.33;600',
      'MN;01;;8100;Constitutional Amendment 1;;1001;YES;;;NP;10;10;1500;60.00;2500',
      'MN;01;;8100;Constitutional Amendment 1;;2001;NO;;;NP;10;10;1000;40.00;2500',
    ].join('\r\n');

    const list = await SOURCE.parse(new TextEncoder().encode(media), '2026-11-03');
    expect(
      list.map((t) => [t.contestName, t.jurisdictionText, t.districtText, t.unitCode, t.magnitude]),
    ).toEqual([
      ['County Commissioner District 1', 'Aitkin County', '01', undefined, 1],
      ['County Commissioner District 1', 'Anoka County', '01', undefined, 1],
      ['School Board Member (ISD #1) (Elect 4)', 'Aitkin County', null, '0001', 4],
      ['State Representative District 1A', 'Aitkin County', '1A', undefined, 1],
      ['U.S. Senator', null, null, undefined, 1],
    ]);

    const senate = contest(list, 'U.S. Senator', null);
    expect(senate.writeInTotal).toBe(80);
    expect(senate.candidates).toEqual([
      { name: 'Alex Rivera', partyText: 'DFL', votes: 3000, writeIn: false },
      { name: 'Casey Morales', partyText: null, votes: 20, writeIn: true },
      { name: 'Jordan Patel Jr.', partyText: 'R', votes: 2100, writeIn: false },
    ]);

    const c1 = contest(list, 'County Commissioner District 1', 'Aitkin County');
    const c2 = contest(list, 'County Commissioner District 1', 'Anoka County');
    expect(c1.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Devon Kim', 390],
      ['Samira Ortiz', 410],
    ]);
    expect(c2.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Jamie Park', 400],
      ['Riley Nguyen', 500],
    ]);

    const school = contest(list, 'School Board Member (ISD #1) (Elect 4)', 'Aitkin County');
    expect(school.magnitude).toBe(4);
    expect(school.candidates).toEqual([
      { name: 'Avery Grant', partyText: null, votes: 400, writeIn: false },
      { name: 'Quinn Foster', partyText: null, votes: 200, writeIn: false },
    ]);
  });

  it('splits partisan primary contests by party on August primary dates and maps county codes', async () => {
    const primary = [
      'MN;27;;0102;U.S. Senator;;0401;Alex Rivera;;;DFL;100;100;5000;62.50;8000',
      'MN;27;;0102;U.S. Senator;;0402;Morgan Chen;;;DFL;100;100;3000;37.50;8000',
      'MN;27;;0102;U.S. Senator;;0301;Jordan Patel;;;R;100;100;4100;55.41;7400',
      'MN;27;;0102;U.S. Senator;;0302;Taylor Brooks;;;R;100;100;3300;44.59;7400',
      'MN;27;;0391;County Commissioner District 1;01;9001;Samira Ortiz;;;NP;20;20;900;60.00;1500',
      'MN;27;;0391;County Commissioner District 1;01;9002;Devon Kim;;;NP;20;20;600;40.00;1500',
    ].join('\n');
    const list = await SOURCE.parse(new TextEncoder().encode(primary), '2026-08-11');
    expect(
      list.map((t) => [t.contestName, t.partyText, t.jurisdictionText, t.electionLabel]),
    ).toEqual([
      ['County Commissioner District 1', null, 'Hennepin County', 'State Primary'],
      ['U.S. Senator', 'DFL', 'Hennepin County', 'State Primary'],
      ['U.S. Senator', 'R', 'Hennepin County', 'State Primary'],
    ]);
    expect(mnCountyName('01')).toBe('Aitkin County');
    expect(mnCountyName('27')).toBe('Hennepin County');
    expect(mnCountyName('69')).toBe('St. Louis County');
    expect(mnCountyName('87')).toBe('Yellow Medicine County');
    expect(mnCountyName('88')).toBeNull();
  });

  it('labels special election contests on general and primary ballots separately', async () => {
    const specialGeneral = [
      'MN;69;;0391;Special Election for State Senator District 6;6;1001;Alex Rivera;;;DFL;10;10;1200;54.55;2200',
      'MN;69;;0391;Special Election for State Senator District 6;6;2001;Jordan Patel;;;R;10;10;1000;45.45;2200',
      'MN;69;;0401;County Commissioner District 1;01;1001;Samira Ortiz;;;NP;10;10;800;100.00;800',
    ].join('\n');
    const genList = await SOURCE.parse(new TextEncoder().encode(specialGeneral), '2026-11-03');
    expect(genList.map((t) => [t.contestName, t.electionLabel])).toEqual([
      ['County Commissioner District 1', 'General Election'],
      ['Special Election for State Senator District 6', 'Special Election'],
    ]);
    const priList = await SOURCE.parse(new TextEncoder().encode(specialGeneral), '2026-08-11');
    expect(priList.map((t) => [t.contestName, t.partyText, t.electionLabel])).toEqual([
      ['County Commissioner District 1', null, 'State Primary'],
      ['Special Election for State Senator District 6', 'DFL', 'Special Primary'],
      ['Special Election for State Senator District 6', 'R', 'Special Primary'],
    ]);
  });

  it('rejects malformed semicolon media rows', () => {
    const valid = 'MN;01;;0102;U.S. Senator;;1001;Alex Rivera;;;DFL;10;10;1200;54.55;2200';
    expect(() => parseMnText(`${valid}\nMN;01;;0102;U.S. Senator\n`)).toThrow(ResultsFormatError);
    expect(() =>
      parseMnText(
        `${valid}\nWI;01;;0102;U.S. Senator;;1001;Alex Rivera;;;DFL;10;10;1200;54.55;2200\n`,
      ),
    ).toThrow(ResultsFormatError);
    expect(() =>
      parseMnText(
        `${valid}\nMN;01;;0102;U.S. Senator;;1001;Alex Rivera;;;DFL;10;10;abc;54.55;2200\n`,
      ),
    ).toThrow(ResultsFormatError);
  });

  it('a row with more fields than the header throws ResultsFormatError', () => {
    const extra = `${TEXT.trimEnd()},9\n`;
    expect(() => parseMnText(extra, [FIXTURE_LAYOUT])).toThrow(ResultsFormatError);
  });

  it('a vote cell that is not a whole number throws ResultsFormatError', () => {
    const broken = TEXT.replace(',N,1,120\n', ',N,1,12O\n');
    expect(() => parseMnText(broken, [FIXTURE_LAYOUT])).toThrow(ResultsFormatError);
  });
});

describe('mn-sos-results source', () => {
  it('lists 2022–2027 uniform election dates from the statutory rule and fetches static media files', async () => {
    const localRow =
      'MN;62;;5001;Council Member Ward 4 (City of St. Paul);58000;1001;Molly Coleman;;;NP;10;10;3200;58.18;5500\n';
    const { ctx, fetcher } = tableContext({
      'https://electionresultsfiles.sos.mn.gov/20250812/local.txt': new TextEncoder().encode(
        localRow,
      ),
    });
    expect(SOURCE.status).toBe('export');
    expect(MN_ELECTION_DATES).toEqual([
      '2022-08-09',
      '2022-11-08',
      '2023-08-08',
      '2023-11-07',
      '2024-08-13',
      '2024-11-05',
      '2025-02-11',
      '2025-04-08',
      '2025-04-15',
      '2025-04-29',
      '2025-05-13',
      '2025-08-12',
      '2025-08-26',
      '2025-09-16',
      '2025-11-04',
      '2026-01-27',
      '2026-02-10',
      '2026-04-14',
      '2026-05-12',
      '2026-08-11',
      '2026-11-03',
      '2027-02-09',
      '2027-04-13',
      '2027-05-11',
      '2027-08-10',
      '2027-11-02',
    ]);
    expect(mnUniformElectionDatesForYear(2028)).toEqual([
      '2028-02-08',
      '2028-04-11',
      '2028-05-09',
      '2028-08-08',
      '2028-11-07',
    ]);
    expect(await SOURCE.listDates(ctx)).toEqual(mnElectionDatesUpTo(ctx.today));
    expect(await SOURCE.listDates({ ...ctx, today: '2027-11-02' })).toContain('2027-11-02');
    expect(await SOURCE.listDates({ ...ctx, today: '2028-11-07' })).toContain('2028-11-07');
    expect(mnExportFilesForDate('2026-11-03')).toEqual([
      'allracesbycounty.txt',
      'local.txt',
      'SDRace.txt',
      'BallotQuestions.txt',
    ]);
    expect(mnExportFilesForDate('2027-11-02')).toEqual([
      'local.txt',
      'cntyRaces.txt',
      'SDRace.txt',
      'BallotQuestions.txt',
    ]);
    // 2025-05-13 Traverse County Commissioner District 3 special election is listed and fetched via cntyRaces.txt.
    expect(mnElectionDatesUpTo('2026-12-28')).toContain('2025-05-13');
    expect(mnElectionDatesUpTo('2026-12-28')).toContain('2025-04-08');
    const traverseRow =
      'MN;78;;0393;Special Election for County Commissioner District 3;03;9001;Avery Park;;;NP;1;1;80;80.00;100\n' +
      'MN;78;;0393;Special Election for County Commissioner District 3;03;9901;WRITE-IN;;;WI;1;1;20;20.00;100\n';
    const { ctx: specialCtx } = tableContext({
      'https://electionresultsfiles.sos.mn.gov/20250513/cntyRaces.txt': new TextEncoder().encode(
        traverseRow,
      ),
    });
    const specialStored = await SOURCE.fetchDate(specialCtx, '2025-05-13', null);
    expect(specialStored).not.toBeNull();
    const specialBytes = specialStored
      ? await specialCtx.bucket.getBytes(specialStored.objectKey)
      : null;
    expect(specialBytes).not.toBeNull();
    const specialTallies =
      specialStored && specialBytes ? await SOURCE.parseStored?.(specialStored, specialBytes) : [];
    expect(specialTallies).toEqual([
      expect.objectContaining({
        contestName: 'Special Election for County Commissioner District 3',
        jurisdictionText: 'Traverse County',
        districtText: '03',
        magnitude: 1,
        writeInTotal: 20,
      }),
    ]);
    expect(mnExportFilesForDate('2028-02-08')).toEqual([
      'local.txt',
      'cntyRaces.txt',
      'SDRace.txt',
      'BallotQuestions.txt',
    ]);
    expect(mnExportFilesForDate('2025-08-12')).toEqual([
      'local.txt',
      'cntyRaces.txt',
      'SDRace.txt',
      'BallotQuestions.txt',
    ]);
    expect(SOURCE.expectedExportUrls?.('2025-08-12')).toEqual([
      'https://electionresultsfiles.sos.mn.gov/20250812/local.txt',
      'https://electionresultsfiles.sos.mn.gov/20250812/cntyRaces.txt',
      'https://electionresultsfiles.sos.mn.gov/20250812/SDRace.txt',
      'https://electionresultsfiles.sos.mn.gov/20250812/BallotQuestions.txt',
    ]);

    // A spring uniform special-election date with no published SOS folder returns null cleanly.
    expect(await SOURCE.fetchDate(ctx, '2027-02-09', null)).toBeNull();

    const stored = await SOURCE.fetchDate(ctx, '2025-08-12', null);
    expect(stored).not.toBeNull();
    expect(stored?.url).toBe('https://electionresultsfiles.sos.mn.gov/20250812/local.txt');
    // 4 files + allracesbycounty fallback on 2027-02-09 (5) + 4 files + allracesbycounty fallback on 2025-08-12 (5).
    expect(fetcher.calls.length).toBe(10);
    if (stored !== null) {
      const parsed = await SOURCE.parseStored?.(stored, new TextEncoder().encode(localRow));
      expect(parsed?.map((t) => [t.contestName, t.districtText, t.unitCode])).toEqual([
        ['Council Member Ward 4 (City of St. Paul)', null, '58000'],
      ]);
    }
    expect(countingFetcher().calls()).toBe(0);
  });

  it('downloads the date folder contest files and parses each stored file by kind', async () => {
    const localBody = new TextEncoder().encode(
      'MN;69;;5011;Mayor (City of Duluth);17000;1001;Elena Navarro;;;NP;35;35;14200;100.00;14200\n',
    );
    const sdBody = new TextEncoder().encode(
      'MN;19;;6003;School Board Member (ISD #196) (Elect 3);0196;1001;Miriam Kovacs;;;NP;40;40;28000;100.00;28000\n',
    );
    const { ctx, fetcher } = tableContext({
      'https://electionresultsfiles.sos.mn.gov/20261103/local.txt': localBody,
      'https://electionresultsfiles.sos.mn.gov/20261103/SDRace.txt': sdBody,
    });
    expect(SOURCE.status).toBe('export');
    expect(SOURCE.severalPerDate).toBe(true);
    expect(SOURCE.expectedExportUrls?.('2026-11-03')).toEqual([
      'https://electionresultsfiles.sos.mn.gov/20261103/allracesbycounty.txt',
      'https://electionresultsfiles.sos.mn.gov/20261103/local.txt',
      'https://electionresultsfiles.sos.mn.gov/20261103/SDRace.txt',
      'https://electionresultsfiles.sos.mn.gov/20261103/BallotQuestions.txt',
    ]);
    const stored = await SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(stored).toMatchObject({
      date: '2026-11-03',
      url: 'https://electionresultsfiles.sos.mn.gov/20261103/local.txt',
    });
    expect(fetcher.calls.map((c) => c.url)).toEqual([
      'https://electionresultsfiles.sos.mn.gov/20261103/allracesbycounty.txt',
      'https://electionresultsfiles.sos.mn.gov/20261103/local.txt',
      'https://electionresultsfiles.sos.mn.gov/20261103/SDRace.txt',
      'https://electionresultsfiles.sos.mn.gov/20261103/BallotQuestions.txt',
    ]);
    if (stored === null) throw new Error('expected stored MN export');
    const parsedLocal = await SOURCE.parseStored?.(stored, localBody);
    expect(parsedLocal?.[0]).toMatchObject({
      contestName: 'Mayor (City of Duluth)',
      jurisdictionText: 'City of Duluth',
      districtText: null,
      unitCode: '17000',
    });
    expect(countingFetcher().calls()).toBe(0);
  });

  it('resolves through the inventory and matches its data/sources.yaml entry', async () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({
      state: 'MN',
      resolver: 'inventory',
      severalPerDate: true,
      parserVersion: 7,
    });
    const entry = (await loadSources()).find((source) => source.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'MN', results_host: true });
    expect(SOURCE.certifiedLabel).toBe(entry?.certified_label ?? null);
  });
});

describe('mn-sos-results local, county, school, and precinct files', () => {
  it('builds official Minnesota date folder URLs and lists all five static media files', () => {
    expect(MN_MEDIA_FILES).toEqual([
      'local.txt',
      'cntyRaces.txt',
      'SDRace.txt',
      'PctStats.txt',
      'BallotQuestions.txt',
    ]);
    expect(mnDateFolderUrls('2022-11-08')).toEqual({
      local: 'https://electionresultsfiles.sos.mn.gov/20221108/local.txt',
      cntyRaces: 'https://electionresultsfiles.sos.mn.gov/20221108/cntyRaces.txt',
      sdRace: 'https://electionresultsfiles.sos.mn.gov/20221108/SDRace.txt',
      pctStats: 'https://electionresultsfiles.sos.mn.gov/20221108/PctStats.txt',
      ballotQuestions: 'https://electionresultsfiles.sos.mn.gov/20221108/BallotQuestions.txt',
    });
    expect(() => mnDateFolderUrls('20221108')).toThrow(ResultsFormatError);
  });

  it('extracts (Elect N) seat magnitudes and defaults titles without (Elect N) to 1', () => {
    expect(extractMnMagnitude('School Board Member (ISD #625) (Elect 4)')).toBe(4);
    expect(extractMnMagnitude('City Council Member At Large (Elect up to 3)')).toBe(3);
    expect(extractMnMagnitude('Town Supervisor (Oak Grove Twp) (Elect 2)')).toBe(2);
    expect(extractMnMagnitude('County Commissioner District 5')).toBe(1);
    expect(extractMnMagnitude('Mayor (City of Duluth)')).toBe(1);
    expect(extractMnLocalityFromTitle('Mayor (City of Duluth)')).toBe('City of Duluth');
    expect(extractMnLocalityFromTitle('Town Supervisor Seat A (Oak Grove Twp)')).toBe(
      'Oak Grove Twp',
    );
    expect(extractMnLocalityFromTitle('County Sheriff')).toBeNull();
  });

  it('defaults a title without (Elect N) to magnitude 1 so only the top vote-getter wins even on multi-seat boards', () => {
    const singleSeatLocal = [
      'MN;01;;5101;Town Supervisor Seat A (Aitkin Twp);00478;1001;Hannah Solberg;;;NP;1;1;180;60.00;300',
      'MN;01;;5101;Town Supervisor Seat A (Aitkin Twp);00478;2001;Caleb Lind;;;NP;1;1;120;40.00;300',
    ].join('\n');
    const [tally] = parseMnMediaFile(singleSeatLocal, {
      date: '2026-11-03',
      fileKind: 'local',
      unitNames: new Map([['01:00478', 'Aitkin township']]),
    });
    expect(tally).toBeDefined();
    if (tally === undefined) return;
    expect(tally.magnitude).toBe(1);
    const resolvedMagnitude = resolveContestMagnitude({
      tally,
      seatsUpNext: 3,
      officeSeats: 5,
    });
    expect(resolvedMagnitude).toBe(1);
    const result = tallyToResult({
      tally,
      officeSlug: 'mn-aitkin-township-board-supervisor',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: resolvedMagnitude,
      electionKey: 'mn-aitkin-township-board-supervisor|2026-11-03|general|',
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: 'https://electionresultsfiles.sos.mn.gov/20261103/local.txt',
      checkedAt: '2026-12-26T00:00:00.000Z',
    });
    expect('skipped' in result).toBe(false);
    if ('skipped' in result) return;
    expect(result.candidates).toEqual([
      { name: 'Hannah Solberg', party: null, votes: 180, winner: true },
      { name: 'Caleb Lind', party: null, votes: 120, winner: false },
    ]);
    expect(mnContestWinners(tally).winners.map((c) => c.name)).toEqual(['Hannah Solberg']);
  });

  it('parses local.txt with city/town MCD code placement and multi-county city aggregation', () => {
    const localTxt = [
      // Multi-county city (same 5-digit MCD code across two counties -> one contest)
      'MN;73;;5001;Mayor (City of St. Cloud);56896;1001;Elena Navarro;;;NP;20;20;9400;58.75;16000',
      'MN;73;;5001;Mayor (City of St. Cloud);56896;2001;Owen Halvorsen;;;NP;20;20;6600;41.25;16000',
      'MN;05;;5001;Mayor (City of St. Cloud);56896;1001;Elena Navarro;;;NP;4;4;1200;60.00;2000',
      'MN;05;;5001;Mayor (City of St. Cloud);56896;2001;Owen Halvorsen;;;NP;4;4;800;40.00;2000',
      // City council multi-seat placed by 5-digit MCD code lookup
      'MN;69;;5011;Council Member At Large (Elect 2);17000;1001;Priya Deshmukh;;;NP;35;35;14200;36.00;39400',
      'MN;69;;5011;Council Member At Large (Elect 2);17000;1002;Marcus Lindqvist;;;NP;35;35;13100;33.25;39400',
      'MN;69;;5011;Council Member At Large (Elect 2);17000;1003;Hannah Okafor;;;NP;35;35;11900;30.20;39400',
      'MN;69;;5011;Council Member At Large (Elect 2);17000;9901;WRITE-IN**;;;WI;35;35;200;0.51;39400',
      // Small township race led by aggregate write-in (no printed winner name)
      'MN;01;;5101;Town Supervisor Seat B (Aitkin Twp);00478;1001;Caleb Solberg;;;NP;1;1;12;24.00;50',
      'MN;01;;5101;Town Supervisor Seat B (Aitkin Twp);00478;9901;WRITE-IN**;;;WI;1;1;38;76.00;50',
      // Local ballot question is skipped
      'MN;69;;5900;City Question 1;17000;1001;YES;;;NP;35;35;21000;55.26;38000',
      'MN;69;;5900;City Question 1;17000;2001;NO;;;NP;35;35;17000;44.74;38000',
    ].join('\n');

    const unitNames = new Map<string, string>([
      ['17000', 'Duluth city'],
      ['56896', 'St. Cloud city'],
      ['01:00478', 'Aitkin township'],
    ]);
    const tallies = parseMnMediaFile(localTxt, {
      date: '2022-11-08',
      fileKind: 'local',
      unitNames,
    });

    expect(
      tallies.map((t) => [
        t.contestName,
        t.jurisdictionText,
        t.districtText,
        t.unitCode,
        t.magnitude,
      ]),
    ).toEqual([
      ['Council Member At Large (Elect 2)', 'Duluth city', null, '17000', 2],
      ['Mayor (City of St. Cloud)', 'St. Cloud city', null, '56896', 1],
      ['Town Supervisor Seat B (Aitkin Twp)', 'Aitkin township', null, '00478', 1],
    ]);

    const mayor = contest(tallies, 'Mayor (City of St. Cloud)', 'St. Cloud city');
    expect(mayor.candidates).toEqual([
      { name: 'Elena Navarro', partyText: null, votes: 10600, writeIn: false },
      { name: 'Owen Halvorsen', partyText: null, votes: 7400, writeIn: false },
    ]);

    const town = contest(tallies, 'Town Supervisor Seat B (Aitkin Twp)', 'Aitkin township');
    expect(town.writeInTotal).toBe(38);
    expect(mnContestWinners(town)).toEqual({
      winners: [],
      openWriteInSeats: 1,
      tieAtCutoff: false,
      writeInLead: true,
    });

    const council = contest(tallies, 'Council Member At Large (Elect 2)', 'Duluth city');
    expect(mnContestWinners(council).winners.map((c) => c.name)).toEqual([
      'Priya Deshmukh',
      'Marcus Lindqvist',
    ]);
  });

  it('parses cntyRaces.txt and SDRace.txt, scoping county races and aggregating multi-county school districts', () => {
    const cntyTxt = [
      'MN;27;;0410;County Sheriff;;1001;Nadia Al-Mansoor;;;NP;410;410;320000;61.54;520000',
      'MN;27;;0410;County Sheriff;;2001;Trevor Bakke;;;NP;410;410;200000;38.46;520000',
      'MN;62;;0410;County Sheriff;;1001;Sonia Delgado;;;NP;180;180;145000;100.00;145000',
      'MN;27;;0501;Soil and Water Supervisor District 2;02;1001;Kieran Walsh;;;NP;50;50;41000;100.00;41000',
    ].join('\n');

    const sdTxt = [
      // Multi-county school district ISD #196 spanning Dakota (19) and Scott (70)
      'MN;19;;6003;School Board Member (ISD #196) (Elect 3);0196;1001;Miriam Kovacs;;;NP;40;40;28000;26.00;107000',
      'MN;19;;6003;School Board Member (ISD #196) (Elect 3);0196;1002;Devon Alvarez;;;NP;40;40;26000;24.00;107000',
      'MN;19;;6003;School Board Member (ISD #196) (Elect 3);0196;1003;Grace Osei;;;NP;40;40;24000;22.00;107000',
      'MN;19;;6003;School Board Member (ISD #196) (Elect 3);0196;1004;Liam Sorensen;;;NP;40;40;22000;20.00;107000',
      'MN;70;;6003;School Board Member (ISD #196) (Elect 3);0196;1001;Miriam Kovacs;;;NP;2;2;1100;27.50;4000',
      'MN;70;;6003;School Board Member (ISD #196) (Elect 3);0196;1002;Devon Alvarez;;;NP;2;2;1000;25.00;4000',
      'MN;70;;6003;School Board Member (ISD #196) (Elect 3);0196;1003;Grace Osei;;;NP;2;2;950;23.75;4000',
      'MN;70;;6003;School Board Member (ISD #196) (Elect 3);0196;1004;Liam Sorensen;;;NP;2;2;950;23.75;4000',
    ].join('\n');

    const pctStats = [
      'MN;19;0010;APPLE VALLEY P-01;1;2400;120;1310;590;4;0;1904',
      'MN;19;0015;EAGAN P-01;1;1800;80;980;420;2;0;1402',
      'MN;27;0005;MINNEAPOLIS W-1 P-01;1;3000;200;1750;810;6;2;2568',
    ].join('\n');

    const folder = parseMnElectionFolder({
      date: '2022-11-08',
      cntyRaces: cntyTxt,
      sdRace: sdTxt,
      pctStats,
      unitNames: new Map([['0196', 'Rosemount-Apple Valley-Eagan ISD 196']]),
    });

    expect(
      folder.tallies.map((t) => [
        t.contestName,
        t.jurisdictionText,
        t.districtText,
        t.unitCode,
        t.magnitude,
      ]),
    ).toEqual([
      ['County Sheriff', 'Hennepin County', null, undefined, 1],
      ['County Sheriff', 'Ramsey County', null, undefined, 1],
      [
        'School Board Member (ISD #196) (Elect 3)',
        'Rosemount-Apple Valley-Eagan ISD 196',
        null,
        '0196',
        3,
      ],
      ['Soil and Water Supervisor District 2', 'Hennepin County', '02', undefined, 1],
    ]);

    const sd = contest(
      folder.tallies,
      'School Board Member (ISD #196) (Elect 3)',
      'Rosemount-Apple Valley-Eagan ISD 196',
    );
    expect(sd.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Devon Alvarez', 27000],
      ['Grace Osei', 24950],
      ['Liam Sorensen', 22950],
      ['Miriam Kovacs', 29100],
    ]);

    expect(folder.precinctStats).toHaveLength(3);
    expect(folder.countyTurnout.get('Dakota County')).toEqual({
      precincts: 2,
      registered7am: 4200,
      electionDayRegistrations: 200,
      totalRegistered: 4400,
      pollingPlaceSignatures: 2290,
      acceptedAbsentee: 1010,
      totalBallotsCast: 3306,
      turnoutPercent: 75.14,
    });
    expect(folder.statewideTurnout).toEqual({
      precincts: 3,
      registered7am: 7200,
      electionDayRegistrations: 400,
      totalRegistered: 7600,
      pollingPlaceSignatures: 4040,
      acceptedAbsentee: 1820,
      totalBallotsCast: 5874,
      turnoutPercent: 77.29,
    });
  });

  it('guards multi-seat ties and rejects malformed PctStats.txt files', () => {
    const tied: ContestTally = {
      contestName: 'Town Supervisor (Elect 2)',
      jurisdictionText: 'Aitkin township',
      districtText: '00478',
      partyText: null,
      electionLabel: 'General Election',
      magnitude: 2,
      candidates: [
        { name: 'First Leader', partyText: null, votes: 250, writeIn: false },
        { name: 'Second Tied', partyText: null, votes: 140, writeIn: false },
        { name: 'Third Tied', partyText: null, votes: 140, writeIn: false },
      ],
      writeInTotal: 5,
    };
    expect(mnContestWinners(tied)).toEqual({
      winners: [{ name: 'First Leader', partyText: null, votes: 250, writeIn: false }],
      openWriteInSeats: 0,
      tieAtCutoff: true,
      writeInLead: false,
    });

    const stats = parseMnPrecinctStats('MN;01;0005;AITKIN;1;1000;50;600;200;0;0;800;');
    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({
      registered7am: 1000,
      electionDayRegistrations: 50,
      totalRegistered: 1050,
      pollingPlaceSignatures: 600,
      acceptedAbsentee: 200,
      federalOnlyAbsentee: 0,
      presidentialOnlyAbsentee: 0,
      totalBallotsCast: 800,
    });
    expect(summarizeMnTurnout(stats).statewide.totalBallotsCast).toBe(800);

    // 11-column rows (missing the reporting-indicator column 5) must be rejected.
    expect(() => parseMnPrecinctStats('MN;01;0005;AITKIN;1000;50;600;200;0;0;800')).toThrow(
      ResultsFormatError,
    );
    expect(() => parseMnPrecinctStats('<html>blocked</html>')).toThrow(ResultsFormatError);
    expect(() => parseMnPrecinctStats('WI;01;0005;AITKIN;1;1000;50;600;200;0;0;800')).toThrow(
      ResultsFormatError,
    );
    expect(() => parseMnPrecinctStats('MN;99;0005;AITKIN;1;1000;50;600;200;0;0;800')).toThrow(
      ResultsFormatError,
    );
    expect(() => parseMnPrecinctStats('MN;01;0005;AITKIN;1;bad;50;600;200;0;0;800')).toThrow(
      ResultsFormatError,
    );
  });

  it('keeps 4-digit school/SWCD codes and 5-digit place codes in unitCode and leaves districtText null', () => {
    expect(isMnUnitCode('0319')).toBe(true);
    expect(isMnUnitCode('0001')).toBe(true);
    expect(isMnUnitCode('3001')).toBe(true);
    expect(isMnUnitCode('00172')).toBe(true);
    expect(isMnUnitCode('43000-01')).toBe(true);
    expect(isMnUnitCode('01')).toBe(false);
    expect(isMnUnitCode('1A')).toBe(false);
    expect(isMnUnitCode('62')).toBe(false);
    expect(isMnUnitCode('WARD 2')).toBe(false);

    const sdAndLocal = [
      'MN;;;5000;School Board Member (ISD #319) (Elect 3);0319;9001;Hannah Solberg;;;NP;10;10;800;100.00;800',
      'MN;;;1010;Council Member (Ada) (Elect 4);00172;9001;Jeff Peacock;;;NP;2;2;357;100.00;357',
      'MN;27;;0431;Soil and Water Supervisor District 1;3001;9001;Kieran Walsh;;;NP;50;50;41000;100.00;41000',
      'MN;27;;0391;County Commissioner District 3;03;9001;Samira Ortiz;;;NP;20;20;900;100.00;900',
    ].join('\n');
    const tallies = parseMnMediaFile(sdAndLocal, { date: '2026-11-03' });
    expect(tallies.map((t) => [t.contestName, t.districtText, t.unitCode])).toEqual([
      ['Council Member (Ada) (Elect 4)', null, '00172'],
      ['County Commissioner District 3', '03', undefined],
      ['School Board Member (ISD #319) (Elect 3)', null, '0319'],
      ['Soil and Water Supervisor District 1', null, '3001'],
    ]);
  });
});

describe('mn-sos-results void township officer elections (Minn. Stat. 367.34 / 367.36)', () => {
  const sampleBallotQuestions = [
    // Amo 2026: Q1 clerk appointed (without printing "Option B"), Q2 treasurer appointed
    '17;4031;01441;;TOWNSHIP QUESTION 1 (Amo Twp);APPOINTING TOWN CLERK;Should Amo Township Board be allowed to make the town clerk an appointed position?',
    '17;4032;01441;;TOWNSHIP QUESTION 2 (Amo Twp);APPOINT TOWN TREASURER;Should Amo Township Board be allowed to make the treasurer an appointed position?',
    // Brunswick 2026: Q1 clerk FAILED (268-270), Q2 treasurer PASSED (274-265)
    '33;4031;08344;;TOWNSHIP QUESTION 1 (Brunswick Twp);Shall the Board Adopt Option B for the Clerk position?;Shall Option B, providing for the appointment of the clerk by the town board, be adopted for the government of the Town of Brunswick?',
    '33;4032;08344;;TOWNSHIP QUESTION 2 (Brunswick Twp);Shall the Board Adopt Option B for the Treasurer position?;Shall Option B, providing for the appointment of the treasurer by the town board, be adopted for the government of the Town of Brunswick?',
    // Clearwater 2026: Q1 clerk Option B with explanatory sentence mentioning treasurer
    '86;4031;11818;;TOWNSHIP QUESTION 1 (Clearwater Twp);Approval of Option B;Shall Option B, providing for the appointment of the clerk by the town board, be adopted for the government of the town? Minnesota Statutes, sections 367.30 and 367.31 provide for optional forms of town government and one of the options (Option B) allows the Town to seek the transition of treasurer position from an elected office to an appointed office',
    // Danielson 2026: nonresident fallback ONLY -> NOT Option B, elected clerk must stay!
    '47;4031;14698;;TOWNSHIP QUESTION 1 (Danielson Twp);Danielson Township Clerk and/or Treasurer Appointment Process;In the event that no one files for and/or no one accepts an appointment for the position(s) of Township Clerk and/or Township Treasurer from within the Township. We the voters of Danielson Township allow/approve the Township Supervisors to appoint an individual from outside the Township of Danielson to serve in these roles.',
    // Dale 2026: abandoning Option D -> NOT voiding treasurer, elected treasurer must stay!
    '17;4031;14608;;TOWNSHIP QUESTION 1 (Dale Twp);Dale Township Board requests abandonment of Clerk/Treasurer position;Shall option D, providing for the combining of the offices of clerk and treasurer as an (elected) position, be abandoned for the government of the town? By voting Yes on this ballot question, you are voting to separate the Clerk and Treasurer positions',
    // Washington 2026: Option D passed -> voids treasurer ONLY, keeps elected clerk!
    '40;4031;68350;;TOWNSHIP QUESTION 1 (Washington Twp);Whether to Combine the Offices of Town Clerk and Treasurer;Shall option D, providing for combining the offices of clerk and treasurer, be adopted for the government of the town?',
    // Windemere 2026: Option B for combined clerk/treasurer
    '58;4032;70780;;TOWNSHIP QUESTION 2 (Windemere Twp);Question 2: Appointment of Clerk/Treasurer;Shall Option B, providing for the appointment of the clerk/treasurer by the town board, be adopted for the government of the town?',
    // Synthetic contingent Q2 whose Q1 failed -> must NOT void clerk
    '11;4031;99999;;TOWNSHIP QUESTION 1 (Fixture Twp);Combine Clerk and Treasurer;Shall Option D, providing for combining the offices of clerk and treasurer, be adopted for the government of the town?',
    '11;4032;99999;;TOWNSHIP QUESTION 2 (Fixture Twp);Appointment of Clerk-Treasurer;If Town Question 1 is approved, shall Option B, providing for the appointment of the clerk-treasurer by the town board, be adopted for the government of the town?',
  ].join('\n');

  const sampleLocal = [
    // Amo: Q1 passed (43-14), clerk contest with named winner -> VOID
    'MN;;;4031;TOWNSHIP QUESTION 1 (Amo Twp);01441;9001;YES;;;NP;1;1;43;75.44;57',
    'MN;;;4031;TOWNSHIP QUESTION 1 (Amo Twp);01441;9002;NO;;;NP;1;1;14;24.56;57',
    'MN;;;4021;Town Clerk (Amo Township);01441;9001;Karla Nelson;;;NP;1;1;54;100.00;54',
    // Brunswick: Q1 failed (268-270), Q2 passed (274-265), treasurer contest -> VOID
    'MN;;;4031;TOWNSHIP QUESTION 1 (Brunswick Twp);08344;9001;YES;;;NP;1;1;268;49.81;538',
    'MN;;;4031;TOWNSHIP QUESTION 1 (Brunswick Twp);08344;9002;NO;;;NP;1;1;270;50.19;538',
    'MN;;;4032;TOWNSHIP QUESTION 2 (Brunswick Twp);08344;9001;YES;;;NP;1;1;274;50.83;539',
    'MN;;;4032;TOWNSHIP QUESTION 2 (Brunswick Twp);08344;9002;NO;;;NP;1;1;265;49.17;539',
    'MN;;;4022;Town Treasurer (Brunswick Township);08344;9001;Shari Hartog;;;NP;1;1;475;100.00;475',
    // Clearwater: Q1 passed (388-238), clerk contest -> VOID
    'MN;;;4031;TOWNSHIP QUESTION 1 (Clearwater Twp);11818;9001;YES;;;NP;1;1;388;61.98;626',
    'MN;;;4031;TOWNSHIP QUESTION 1 (Clearwater Twp);11818;9002;NO;;;NP;1;1;238;38.02;626',
    'MN;;;4021;Town Clerk (Clearwater Township);11818;9001;Jean Just;;;NP;1;1;542;100.00;542',
    // Danielson: Q1 passed (84-46), NOT Option B -> KEEP clerk!
    'MN;;;4031;TOWNSHIP QUESTION 1 (Danielson Twp);14698;9001;YES;;;NP;1;1;84;64.62;130',
    'MN;;;4031;TOWNSHIP QUESTION 1 (Danielson Twp);14698;9002;NO;;;NP;1;1;46;35.38;130',
    'MN;;;4021;Town Clerk (Danielson Township);14698;9001;Russ Peterson;;;NP;1;1;120;100.00;120',
    // Dale: Q1 passed (66-6), abandoning Option D -> KEEP treasurer!
    'MN;;;4031;TOWNSHIP QUESTION 1 (Dale Twp);14608;9001;YES;;;NP;1;1;66;91.67;72',
    'MN;;;4031;TOWNSHIP QUESTION 1 (Dale Twp);14608;9002;NO;;;NP;1;1;6;8.33;72',
    'MN;;;4022;Town Treasurer (Dale Township);14608;9001;Phillip Duerksen;;;NP;1;1;70;100.00;70',
    // Washington: Q1 Option D passed (372-100) -> VOID treasurer (write-in), KEEP clerk (named)!
    'MN;;;4031;TOWNSHIP QUESTION 1 (Washington Twp);68350;9001;YES;;;NP;1;1;372;78.81;472',
    'MN;;;4031;TOWNSHIP QUESTION 1 (Washington Twp);68350;9002;NO;;;NP;1;1;100;21.19;472',
    'MN;;;4021;Special Election for Town Clerk (Washington Township);68350;9001;Rebecca A. Meyer;;;NP;1;1;432;100.00;432',
    'MN;;;4022;Town Treasurer (Washington Township);68350;9901;WRITE-IN;;;WI;1;1;21;100.00;21',
    // Windemere: Q2 Option B passed (644-286) -> VOID combined clerk-treasurer!
    'MN;;;4032;TOWNSHIP QUESTION 2 (Windemere Twp);70780;9001;YES;;;NP;1;1;644;69.25;930',
    'MN;;;4032;TOWNSHIP QUESTION 2 (Windemere Twp);70780;9002;NO;;;NP;1;1;286;30.75;930',
    'MN;;;4023;Special Election for Town Clerk - Treasurer (Windemere Township);70780;9001;Scott Danelski;;;NP;1;1;767;100.00;767',
    // Contingent Q2 whose Q1 failed -> KEEP clerk!
    'MN;;;4031;TOWNSHIP QUESTION 1 (Fixture Twp);99999;9001;YES;;;NP;1;1;10;25.00;40',
    'MN;;;4031;TOWNSHIP QUESTION 1 (Fixture Twp);99999;9002;NO;;;NP;1;1;30;75.00;40',
    'MN;;;4032;TOWNSHIP QUESTION 2 (Fixture Twp);99999;9001;YES;;;NP;1;1;25;62.50;40',
    'MN;;;4032;TOWNSHIP QUESTION 2 (Fixture Twp);99999;9002;NO;;;NP;1;1;15;37.50;40',
    'MN;;;4021;Town Clerk (Fixture Township);99999;9001;Jordan Fixture;;;NP;1;1;35;100.00;35',
  ].join('\n');

  it('parses BallotQuestions.txt and classifies Option B, Option D, abandonment, and nonresident fallback accurately', () => {
    const rows = parseMnBallotQuestions(sampleBallotQuestions);
    expect(rows).toHaveLength(11);
    expect(
      classifyMnTownOptionQuestion({
        questionName: 'TOWNSHIP QUESTION 1 (Danielson Twp)',
        title: 'Danielson Township Clerk and/or Treasurer Appointment Process',
        body: 'In the event that no one files for and/or no one accepts an appointment from within the Township, allow supervisors to appoint an individual from outside the Township.',
      }),
    ).toBeNull();
    expect(
      classifyMnTownOptionQuestion({
        questionName: 'TOWNSHIP QUESTION 1 (Dale Twp)',
        title: 'Abandonment of Clerk/Treasurer position',
        body: 'Shall option D, providing for the combining of the offices of clerk and treasurer as an elected position, be abandoned for the government of the town?',
      }),
    ).toBeNull();
    expect(
      classifyMnTownOptionQuestion({
        questionName: 'TOWNSHIP QUESTION 1 (Adrian Twp)',
        title: 'Approval to Appoint the Position of Treasurer',
        body: 'The Township Board of Adrian has proposed to revoke the election of the position of Treasurer and make this an appointed position. This change would remain permanent until a new request is made to the board to return to an elected position.',
      }),
    ).toEqual({ kind: 'option_b', roles: ['treasurer'], contingentOnQ1: false });
    expect(
      classifyMnTownOptionQuestion({
        questionName: 'TOWNSHIP QUESTION 1 (Washington Twp)',
        title: 'Combine Offices of Town Clerk and Treasurer',
        body: 'Shall option D, providing for combining the offices of clerk and treasurer, be adopted for the government of the town?',
      }),
    ).toEqual({ kind: 'option_d', roles: ['treasurer'], contingentOnQ1: false });

    const votes = extractMnLocalQuestionVotes(sampleLocal);
    expect(votes.find((v) => v.mcdCode === '08344' && v.officeId === '4031')?.passed).toBe(false);
    expect(votes.find((v) => v.mcdCode === '08344' && v.officeId === '4032')?.passed).toBe(true);

    const voided = findMnVoidedTownshipOffices(sampleLocal, sampleBallotQuestions);
    expect([...(voided.get('01441') ?? [])]).toEqual(['clerk']);
    expect([...(voided.get('08344') ?? [])]).toEqual(['treasurer']);
    expect([...(voided.get('11818') ?? [])]).toEqual(['clerk']);
    expect([...(voided.get('68350') ?? [])]).toEqual(['treasurer']);
    expect([...(voided.get('70780') ?? [])]).toEqual(['clerk', 'clerk-treasurer', 'treasurer']);
    expect(voided.has('14698')).toBe(false);
    expect(voided.has('14608')).toBe(false);
    expect(voided.has('99999')).toBe(false);
  });

  it('drops voided contests in parseMnElectionFolder and SOURCE.aggregateDateExports while keeping valid elections', async () => {
    const folder = parseMnElectionFolder({
      date: '2026-11-03',
      local: sampleLocal,
      ballotQuestions: sampleBallotQuestions,
    });
    expect(folder.tallies.map((t) => t.contestName)).toEqual([
      'Special Election for Town Clerk (Washington Township)',
      'Town Clerk (Danielson Township)',
      'Town Clerk (Fixture Township)',
      'Town Treasurer (Dale Township)',
    ]);

    const storedLocal = {
      date: '2026-11-03',
      objectKey: 'datasets/mn-sos-results-20261103/2026-11-03/local.txt',
      url: 'https://electionresultsfiles.sos.mn.gov/20261103/local.txt',
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T00:00:00.000Z',
    };
    const storedBq = {
      date: '2026-11-03',
      objectKey: 'datasets/mn-sos-results-20261103/2026-11-03/BallotQuestions.txt',
      url: 'https://electionresultsfiles.sos.mn.gov/20261103/BallotQuestions.txt',
      sha256: 'b'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T00:00:00.000Z',
    };

    const localTallies =
      (await SOURCE.parseStored?.(storedLocal, new TextEncoder().encode(sampleLocal))) ?? [];
    const bqTallies =
      (await SOURCE.parseStored?.(storedBq, new TextEncoder().encode(sampleBallotQuestions))) ?? [];
    const aggregated = SOURCE.aggregateDateExports?.([
      { stored: storedLocal, tallies: localTallies, certifiedStated: false },
      { stored: storedBq, tallies: bqTallies, certifiedStated: false },
    ]);
    const remainingNames = (aggregated ?? []).flatMap((item) =>
      item.tallies.map((t) => t.contestName),
    );
    expect(remainingNames).toEqual([
      'Special Election for Town Clerk (Washington Township)',
      'Town Clerk (Danielson Township)',
      'Town Clerk (Fixture Township)',
      'Town Treasurer (Dale Township)',
    ]);

    // Fallback without BallotQuestions.txt still blocks verified 2026 void contests and strips internal markers.
    const fallbackAggregated = SOURCE.aggregateDateExports?.([
      { stored: storedLocal, tallies: localTallies, certifiedStated: false },
    ]);
    expect(
      (fallbackAggregated ?? []).flatMap((item) => item.tallies.map((t) => t.contestName)),
    ).toEqual([
      'Special Election for Town Clerk (Washington Township)',
      'Town Clerk (Danielson Township)',
      'Town Clerk (Fixture Township)',
      'Town Treasurer (Dale Township)',
    ]);
  });

  it('tracks exact verified counts of void township contests for 2022, 2024, and 2026', () => {
    const byDate = (date: string) =>
      MN_VERIFIED_VOID_TOWNSHIP_CONTESTS.filter((entry) => entry.date === date);
    expect(byDate('2022-11-08')).toHaveLength(14);
    expect(byDate('2024-11-05')).toHaveLength(18);
    expect(byDate('2026-11-03')).toHaveLength(26);
    expect(MN_VERIFIED_VOID_TOWNSHIP_CONTESTS).toHaveLength(58);
  });

  it('parses localprct.txt by summing precincts before winner selection, holds write-in leads and ties, and deduplicates against summary files', async () => {
    const syntheticLocalPrct = [
      // Multi-precinct mayor race: Candidate Alpha leads precinct 0005 (600 vs 200),
      // but Candidate Beta leads precincts 0010 and 0015 (150 vs 500 and 100 vs 400) -> Beta wins 1100 to 850.
      'MN;55;0005;1001;Mayor (Rochester);54880;1001;Avery Alpha;;;NP;1;1;600;75.00;800',
      'MN;55;0005;1001;Mayor (Rochester);54880;1002;Jordan Beta;;;NP;1;1;200;25.00;800',
      'MN;55;0010;1001;Mayor (Rochester);54880;1001;Avery Alpha;;;NP;1;1;150;23.08;650',
      'MN;55;0010;1001;Mayor (Rochester);54880;1002;Jordan Beta;;;NP;1;1;500;76.92;650',
      'MN;55;0015;1001;Mayor (Rochester);54880;1001;Avery Alpha;;;NP;1;1;100;20.00;500',
      'MN;55;0015;1001;Mayor (Rochester);54880;1002;Jordan Beta;;;NP;1;1;400;80.00;500',
      // Exact tie summed across two counties (Anoka 02 + Ramsey 62): 700+701=1401 vs 701+700=1401
      'MN;02;0005;1001;Mayor (Spring Lake Park);61996;1001;Morgan Gamma;;;NP;1;1;700;49.96;1401',
      'MN;02;0005;1001;Mayor (Spring Lake Park);61996;1002;Riley Delta;;;NP;1;1;701;50.04;1401',
      'MN;62;0010;1001;Mayor (Spring Lake Park);61996;1001;Morgan Gamma;;;NP;1;1;701;50.04;1401',
      'MN;62;0010;1001;Mayor (Spring Lake Park);61996;1002;Riley Delta;;;NP;1;1;700;49.96;1401',
      // Write-in-led contest: unnamed write-ins outvote the only named candidate
      'MN;43;0005;1001;Mayor (Fixture Hamlet);99001;1001;Taylor Epsilon;;;NP;1;1;12;20.00;60',
      'MN;43;0005;1001;Mayor (Fixture Hamlet);99001;9999;WRITE-IN**;;;WI;1;1;48;80.00;60',
      // Special election for unexpired remainder of term
      'MN;19;0005;1001;Special Election for Mayor (Farmington);20618;1001;Casey Zeta;;;NP;1;1;950;100.00;950',
    ].join('\n');

    const storedLocalPrct = {
      date: '2026-11-03',
      objectKey: 'owner-saves/mn/u-00000000-0000-4000-8000-000000000001.txt',
      url: 'https://electionresultsfiles.sos.mn.gov/20261103/localprct.txt',
      sha256: 'c'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-22T20:00:00.000Z',
    };

    const tallies =
      (await SOURCE.parseStored?.(storedLocalPrct, new TextEncoder().encode(syntheticLocalPrct))) ??
      [];
    expect(tallies).toHaveLength(4);

    // 1. Multi-precinct sum: Jordan Beta wins 1100 to 850.
    const rochester = tallies.find((t) => t.contestName === 'Mayor (Rochester)');
    expect(rochester).toBeDefined();
    if (rochester === undefined) throw new Error('missing Rochester mayor tally');
    expect(rochester.unitCode).toBe('54880');
    const rochesterResult = tallyToResult({
      tally: rochester,
      officeSlug: 'mn-rochester-city-mayor',
      officeTypeId: 'mayor',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: resolveContestMagnitude({
        tally: rochester,
        seatsUpNext: 1,
        officeSeats: 1,
      }),
      officeSeats: 1,
      electionKey: 'mn-rochester-city-mayor|2026-11-03|general|',
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: storedLocalPrct.url,
      checkedAt: '2026-12-28T00:00:00.000Z',
    });
    expect('skipped' in rochesterResult).toBe(false);
    if (!('skipped' in rochesterResult)) {
      const winner = rochesterResult.candidates?.find((c) => c.winner);
      expect(winner).toMatchObject({ name: 'Jordan Beta', votes: 1100, winner: true });
    }

    // 2. Tie after summing across both counties: skipped, nobody seated.
    const slp = tallies.find((t) => t.contestName === 'Mayor (Spring Lake Park)');
    expect(slp).toBeDefined();
    if (slp === undefined) throw new Error('missing Spring Lake Park mayor tally');
    expect(mnContestWinners(slp)).toMatchObject({ tieAtCutoff: true, winners: [] });
    const slpResult = tallyToResult({
      tally: slp,
      officeSlug: 'mn-spring-lake-park-city-mayor',
      officeTypeId: 'mayor',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: 1,
      officeSeats: 1,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: storedLocalPrct.url,
      checkedAt: '2026-12-28T00:00:00.000Z',
    });
    expect(slpResult).toEqual({ skipped: 'tie' });

    // 3. Write-in-led contest: zero named winners marked.
    const hamlet = tallies.find((t) => t.contestName === 'Mayor (Fixture Hamlet)');
    expect(hamlet).toBeDefined();
    if (hamlet === undefined) throw new Error('missing Fixture Hamlet mayor tally');
    expect(mnContestWinners(hamlet)).toMatchObject({
      writeInLead: true,
      openWriteInSeats: 1,
      winners: [],
    });
    const hamletResult = tallyToResult({
      tally: hamlet,
      officeSlug: 'mn-fixture-hamlet-city-mayor',
      officeTypeId: 'mayor',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: 1,
      officeSeats: 1,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: storedLocalPrct.url,
      checkedAt: '2026-12-28T00:00:00.000Z',
    });
    expect('skipped' in hamletResult).toBe(false);
    if (!('skipped' in hamletResult)) {
      expect(hamletResult.candidates?.some((c) => c.winner)).toBe(false);
    }

    // 4. Special election for unexpired remainder carries Special Election label.
    const farmington = tallies.find(
      (t) => t.contestName === 'Special Election for Mayor (Farmington)',
    );
    expect(farmington?.electionLabel).toBe('Special Election');

    // 5. Deduplication when both summary local.txt and localprct.txt exist on the same date.
    const summaryLocal =
      'MN;55;;1001;Mayor (Rochester);54880;1002;Jordan Beta;;;NP;3;3;1100;56.41;1950\n';
    const storedSummary = {
      date: '2026-11-03',
      objectKey: 'datasets/mn-sos-results-20261103/2026-11-03/local.txt',
      url: 'https://electionresultsfiles.sos.mn.gov/20261103/local.txt',
      sha256: 'd'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-22T20:00:00.000Z',
    };
    const summaryTallies =
      (await SOURCE.parseStored?.(storedSummary, new TextEncoder().encode(summaryLocal))) ?? [];
    const aggregated = SOURCE.aggregateDateExports?.([
      { stored: storedSummary, tallies: summaryTallies, certifiedStated: false },
      { stored: storedLocalPrct, tallies, certifiedStated: false },
    ]);
    const rochesterEntries = (aggregated ?? [])
      .flatMap((item) => item.tallies)
      .filter((t) => t.contestName === 'Mayor (Rochester)');
    expect(rochesterEntries).toHaveLength(1);
  });

  it('applies 2 * seats advancement limit for nonpartisan primaries vs 1 * seats for partisan primaries in classifyMnContest and mnContestWinners', () => {
    const nonpartisanUnopposed = classifyMnContest({
      contestName: 'Mayor (City of Pinewood)',
      jurisdictionText: 'Pinewood',
      districtText: null,
      partyText: null,
      electionLabel: 'State Primary',
      magnitude: 1,
      candidates: [
        { name: 'Robin Solberg', partyText: null, votes: 540, writeIn: false },
        { name: 'Kerry Lindholm', partyText: null, votes: 410, writeIn: false },
      ],
      writeInTotal: 0,
    });
    expect(nonpartisanUnopposed.advancementLimit).toBe(2);
    expect(nonpartisanUnopposed.winners.map((w) => w.name)).toEqual([
      'Robin Solberg',
      'Kerry Lindholm',
    ]);
    expect(nonpartisanUnopposed.contested).toBe(false);
    expect(nonpartisanUnopposed.unopposed).toBe(true);

    const nonpartisanContested = classifyMnContest({
      contestName: 'Mayor (City of Pinewood)',
      jurisdictionText: 'Pinewood',
      districtText: null,
      partyText: null,
      electionLabel: 'State Primary',
      magnitude: 1,
      candidates: [
        { name: 'Robin Solberg', partyText: null, votes: 540, writeIn: false },
        { name: 'Kerry Lindholm', partyText: null, votes: 410, writeIn: false },
        { name: 'Drew Halvorson', partyText: null, votes: 190, writeIn: false },
      ],
      writeInTotal: 0,
    });
    expect(nonpartisanContested.advancementLimit).toBe(2);
    expect(nonpartisanContested.winners.map((w) => w.name)).toEqual([
      'Robin Solberg',
      'Kerry Lindholm',
    ]);
    expect(nonpartisanContested.contested).toBe(true);
    expect(nonpartisanContested.unopposed).toBe(false);

    const partisanContested = classifyMnContest({
      contestName: 'State Senator District 14',
      jurisdictionText: null,
      districtText: '14',
      partyText: 'DFL',
      electionLabel: 'State Primary',
      magnitude: 1,
      candidates: [
        { name: 'Robin Solberg', partyText: 'DFL', votes: 540, writeIn: false },
        { name: 'Kerry Lindholm', partyText: 'DFL', votes: 410, writeIn: false },
      ],
      writeInTotal: 0,
    });
    expect(partisanContested.advancementLimit).toBe(1);
    expect(partisanContested.winners.map((w) => w.name)).toEqual(['Robin Solberg']);
    expect(partisanContested.contested).toBe(true);
    expect(partisanContested.unopposed).toBe(false);
  });

  it('classifies real 4xxx township and 1xxx municipal IDs and preserves county on duplicate township names', () => {
    const townResults2024 = [
      // Duplicate township name in two counties: Fillmore (23) and Roseau (68)
      'MN;23;0005;4010;Town Supervisor Seat A (Beaver Township);04492;1001;Avery Linden;;;NP;1;1;92;100.00;92',
      'MN;68;0005;4010;Town Supervisor Seat A (Beaver Township);04510;1001;Jordan Birch;;;NP;1;1;44;100.00;44',
      // Separate seat on the same board plus combined clerk-treasurer (4023)
      'MN;23;0005;4012;Town Supervisor Seat B (Beaver Township);04492;1001;Casey Alder;;;NP;1;1;88;100.00;88',
      'MN;23;0005;4023;Town Clerk - Treasurer (Beaver Township);04492;1001;Morgan Cedar;;;NP;1;1;95;100.00;95',
    ].join('\n');

    const tallies = parseMnMediaFile(townResults2024, { date: '2024-11-05', fileKind: 'local' });
    expect(tallies).toHaveLength(4);
    expect(
      tallies.map((t) => [t.contestName, t.jurisdictionText, t.unitCode, t.magnitude]),
    ).toEqual([
      ['Town Clerk - Treasurer (Beaver Township)', 'Beaver Township, Fillmore County', '04492', 1],
      ['Town Supervisor Seat A (Beaver Township)', 'Beaver Township, Fillmore County', '04492', 1],
      ['Town Supervisor Seat A (Beaver Township)', 'Beaver Township, Roseau County', '04510', 1],
      ['Town Supervisor Seat B (Beaver Township)', 'Beaver Township, Fillmore County', '04492', 1],
    ]);
  });
});
