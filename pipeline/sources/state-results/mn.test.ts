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
  SOURCE,
  SOURCE_IDS,
  extractMnLocalityFromTitle,
  extractMnMagnitude,
  mnContestWinners,
  mnCountyName,
  mnDateFolderUrls,
  mnExportFilesForDate,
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
      list.map((t) => [t.contestName, t.jurisdictionText, t.districtText, t.magnitude]),
    ).toEqual([
      ['County Commissioner District 1', 'Aitkin County', '01', 1],
      ['County Commissioner District 1', 'Anoka County', '01', 1],
      ['School Board Member (ISD #1) (Elect 4)', 'Aitkin County', '0001', 4],
      ['State Representative District 1A', 'Aitkin County', '1A', 1],
      ['U.S. Senator', null, null, 1],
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
  it('lists November 2022–2026 and August election dates and fetches their static media files', async () => {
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
      '2025-08-12',
      '2025-11-04',
      '2026-08-11',
      '2026-11-03',
    ]);
    expect(await SOURCE.listDates(ctx)).toEqual(
      MN_ELECTION_DATES.filter((date) => date <= ctx.today),
    );
    expect(mnExportFilesForDate('2026-11-03')).toEqual([
      'allracesbycounty.txt',
      'local.txt',
      'SDRace.txt',
    ]);
    expect(mnExportFilesForDate('2025-08-12')).toEqual([
      'local.txt',
      'cntyRaces.txt',
      'SDRace.txt',
    ]);
    expect(SOURCE.expectedExportUrls?.('2025-08-12')).toEqual([
      'https://electionresultsfiles.sos.mn.gov/20250812/local.txt',
      'https://electionresultsfiles.sos.mn.gov/20250812/cntyRaces.txt',
      'https://electionresultsfiles.sos.mn.gov/20250812/SDRace.txt',
    ]);

    const stored = await SOURCE.fetchDate(ctx, '2025-08-12', null);
    expect(stored).not.toBeNull();
    expect(stored?.url).toBe('https://electionresultsfiles.sos.mn.gov/20250812/local.txt');
    expect(fetcher.calls.length).toBe(3);
    if (stored !== null) {
      const parsed = await SOURCE.parseStored?.(stored, new TextEncoder().encode(localRow));
      expect(parsed?.map((t) => [t.contestName, t.districtText])).toEqual([
        ['Council Member Ward 4 (City of St. Paul)', '58000'],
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
    ]);
    if (stored === null) throw new Error('expected stored MN export');
    const parsedLocal = await SOURCE.parseStored?.(stored, localBody);
    expect(parsedLocal?.[0]).toMatchObject({
      contestName: 'Mayor (City of Duluth)',
      jurisdictionText: 'City of Duluth',
    });
    expect(countingFetcher().calls()).toBe(0);
  });

  it('resolves through the inventory and matches its data/sources.yaml entry', async () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({
      state: 'MN',
      resolver: 'inventory',
      severalPerDate: true,
      parserVersion: 5,
    });
    const entry = (await loadSources()).find((source) => source.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'MN', results_host: true });
    expect(SOURCE.certifiedLabel).toBe(entry?.certified_label ?? null);
  });
});

describe('mn-sos-results local, county, school, and precinct files', () => {
  it('builds official Minnesota date folder URLs and lists all four static media files', () => {
    expect(MN_MEDIA_FILES).toEqual(['local.txt', 'cntyRaces.txt', 'SDRace.txt', 'PctStats.txt']);
    expect(mnDateFolderUrls('2022-11-08')).toEqual({
      local: 'https://electionresultsfiles.sos.mn.gov/20221108/local.txt',
      cntyRaces: 'https://electionresultsfiles.sos.mn.gov/20221108/cntyRaces.txt',
      sdRace: 'https://electionresultsfiles.sos.mn.gov/20221108/SDRace.txt',
      pctStats: 'https://electionresultsfiles.sos.mn.gov/20221108/PctStats.txt',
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
      tallies.map((t) => [t.contestName, t.jurisdictionText, t.districtText, t.magnitude]),
    ).toEqual([
      ['Council Member At Large (Elect 2)', 'Duluth city', '17000', 2],
      ['Mayor (City of St. Cloud)', 'St. Cloud city', '56896', 1],
      ['Town Supervisor Seat B (Aitkin Twp)', 'Aitkin township', '00478', 1],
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
      folder.tallies.map((t) => [t.contestName, t.jurisdictionText, t.districtText, t.magnitude]),
    ).toEqual([
      ['County Sheriff', 'Hennepin County', null, 1],
      ['County Sheriff', 'Ramsey County', null, 1],
      [
        'School Board Member (ISD #196) (Elect 3)',
        'Rosemount-Apple Valley-Eagan ISD 196',
        '0196',
        3,
      ],
      ['Soil and Water Supervisor District 2', 'Hennepin County', '02', 1],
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
});
