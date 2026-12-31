import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  AL_DATA_URL,
  SOURCE,
  SOURCE_IDS,
  alCountyElectorate,
  alResults,
  alYearDates,
  alZips,
  parseAlElectorateZip,
  readBiffWorkbook,
} from './al.ts';
import { tallyToResult } from './aggregate.ts';
import { decodeText, withZip } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-3/al');
const GENERAL = '2024-11-05';
const RUNOFF = '2020-07-14';

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(
  list: readonly ContestTally[],
  name: string,
  party: string | null = null,
): ContestTally {
  const found = list.find((t) => t.contestName === name && t.partyText === party);
  if (found === undefined) throw new Error(`no contest ${name} ${party ?? ''}`);
  return found;
}

function votes(t: ContestTally): [string, string | null, number][] {
  return t.candidates.map((c) => [c.name, c.partyText, c.votes]);
}

describe('al-sos-results workbooks', () => {
  it('reads a county workbook’s cells', async () => {
    const { bytes } = await sample('2024-General-Precinct-Level-Results.zip');
    const sheets = await withZip('al-sos-results', bytes, async (zip) =>
      readBiffWorkbook(new Uint8Array(await zip.read('2024-General-Autauga.xls'))),
    );
    expect(sheets.map((s) => s.name)).toEqual(['Precinct Results']);
    const rows = sheets[0]?.rows ?? [];
    expect(rows[0]?.slice(0, 4)).toEqual([
      'Contest Title',
      'Party',
      'Candidate',
      '10 JONES COMM_ CTR_',
    ]);
    const harris = rows.find(
      (r) => typeof r[2] === 'string' && r[2].startsWith('Kamala D. Harris'),
    );
    // Hand-checked: Harris's precinct, absentee and provisional counts in Autauga.
    expect(harris?.slice(3)).toEqual([
      127, 440, 156, 323, 251, 1502, 497, 253, 633, 285, 188, 685, 38, 721, 140, 84, 298, 173, 166,
      469, 10,
    ]);
  });

  it('a file that is not a binary workbook fails', () => {
    expect(() => readBiffWorkbook(new TextEncoder().encode('Contest Title,Party\n'))).toThrow(
      ResultsFormatError,
    );
    expect(() => readBiffWorkbook(new Uint8Array(1024))).toThrow(ResultsFormatError);
  });
});

describe('al-sos-results parse', () => {
  it('reads a general: county parts of a contest joined, county offices with their county', async () => {
    const { bytes } = await sample('2024-General-Precinct-Level-Results.zip');
    const list = await alResults.parse(bytes, GENERAL);
    // Hand-checked: the two counties' rows summed; `Write-In` is the write-in total and
    // `Over Votes` and `Under Votes` are no candidates.
    const president = find(list, 'PRESIDENT AND VICE PRESIDENT OF THE UNITED STATES');
    expect(president).toMatchObject({
      jurisdictionText: null,
      districtText: null,
      electionLabel: '2024-General',
      magnitude: null,
      writeInTotal: 94,
    });
    expect(votes(president)).toEqual([
      ['Chase Oliver', 'IND', 70],
      ['Donald J. Trump', 'REP', 22242],
      ['Jill Stein', 'IND', 54],
      ['Kamala D. Harris', 'DEM', 11306],
      ['Robert F. Kennedy Jr.', 'IND', 170],
    ]);
    const commission = find(list, 'MEMBER, AUTAUGA COUNTY COMMISSION, DISTRICT NO. 5');
    expect(commission).toMatchObject({ jurisdictionText: 'Autauga', writeInTotal: 11 });
    expect(votes(commission)).toEqual([
      ['Henry Lanier', 'IND', 391],
      ['Larry Stoudemire', 'DEM', 2016],
      ['Terry Tanner', 'REP', 2268],
    ]);
    expect(find(list, 'MEMBER, LOWNDES COUNTY COMMISSION, DISTRICT NO. 2')).toMatchObject({
      jurisdictionText: 'Lowndes',
      writeInTotal: 440,
      candidates: [{ name: 'Charlie King, Jr.', partyText: 'DEM', votes: 695, writeIn: false }],
    });
    // Turnout lines, the straight-party line and ballot questions are no contests.
    expect(list.some((t) => /^(?:BALLOTS CAST|REGISTERED|STRAIGHT)/u.test(t.contestName))).toBe(
      false,
    );
    expect(list.some((t) => /AMENDMENT/u.test(t.contestName))).toBe(false);
  });

  it('reads a primary runoff: each party’s contest, a county’s other title joined', async () => {
    const { bytes } = await sample('2020-Primary-Runoff-Precinct-Results.zip');
    const list = await alResults.parse(bytes, RUNOFF);
    expect(votes(find(list, 'UNITED STATES SENATOR', 'REP'))).toEqual([
      ['Jeff Sessions', 'REP', 4043],
      ['Tommy Tuberville', 'REP', 7057],
    ]);
    // The parties' rows of one title are interleaved in Clarke's workbook.
    const house = 'UNITED STATES REPRESENTATIVE, 1ST CONGRESSIONAL DISTRICT';
    expect(find(list, house, 'DEM')).toMatchObject({
      jurisdictionText: 'Clarke',
      electionLabel: '2020-Primary-Runoff',
    });
    expect(votes(find(list, house, 'DEM'))).toEqual([
      ['James Averhart', 'DEM', 150],
      ['Kiani A. Gardner', 'DEM', 190],
    ]);
    expect(votes(find(list, house, 'REP'))).toEqual([
      ['Bill Hightower', 'REP', 702],
      ['Jerry Carl', 'REP', 566],
    ]);
    // Sumter titles the statewide judgeship `FOR COURT CRIMINAL APPEALS JUDGE, PLACE NO. 2`.
    const judge = find(list, 'COURT OF CRIMINAL APPEALS JUDGE, PLACE 2', 'REP');
    expect(judge.jurisdictionText).toBeNull();
    expect(votes(judge)).toEqual([
      ['Beth Kellum', 'REP', 5691],
      ['Will Smith', 'REP', 4155],
    ]);
    expect(list.some((t) => t.contestName.startsWith('FOR COURT'))).toBe(false);
  });
});

describe('al-sos-results data page and downloads', () => {
  it('is the registered shape', () => {
    expect(SOURCE_IDS).toEqual(['al-sos-results']);
    expect(SOURCE).toMatchObject({
      id: 'al-sos-results',
      state: 'AL',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
  });

  it('reads the data page’s zips and a year page’s dated headings', async () => {
    const zips = alZips(decodeText((await sample('election-data.html')).bytes));
    expect(zips).toContainEqual({
      year: 2020,
      name: 'Primary Runoff Election',
      url: (await sample('2020-Primary-Runoff-Precinct-Results.zip')).url,
    });
    expect(zips.filter((z) => z.year === 2020).map((z) => z.name)).toEqual([
      'General Election',
      'Special Primary Election House District 49',
      'Primary Runoff Election',
      'Primary Election',
    ]);
    const dates = alYearDates(decodeText((await sample('election-information-2020.html')).bytes));
    expect(dates.get('primary runoff')).toBe(RUNOFF);
    expect(dates.get('special primary house district 49')).toBe('2020-08-04');
    expect(dates.get('general')).toBe('2020-11-03');
  });

  it('lists the dates of the zips its year pages date, and downloads one', async () => {
    const data = await sample('election-data.html');
    const y2020 = await sample('election-information-2020.html');
    const y2024 = await sample('election-information-2024.html');
    const runoff = await sample('2020-Primary-Runoff-Precinct-Results.zip');
    const pages = new Map([
      [data.url, data.bytes],
      [y2020.url, y2020.bytes],
      [y2024.url, y2024.bytes],
    ]);
    const { ctx, fetcher } = scriptedRun((url) => {
      const page = pages.get(url);
      if (page !== undefined) return { kind: 'body', contentType: 'text/html', body: page };
      if (url === runoff.url)
        return { kind: 'body', contentType: 'application/zip', body: runoff.bytes };
      // zz: the 2018, 2022 and 2026 year pages are not saved; their zips are then not listed.
      return undefined;
    });
    expect(await alResults.listDates(ctx)).toEqual([
      '2020-03-03',
      RUNOFF,
      '2020-08-04',
      '2020-11-03',
      '2024-03-05',
      '2024-04-16',
      GENERAL,
    ]);
    expect(await alResults.fetchDate(ctx, RUNOFF, null)).toMatchObject({
      date: RUNOFF,
      url: runoff.url,
    });
    expect(await alResults.fetchDate(ctx, '2020-07-15', null)).toBeNull();
    const requests = fetcher.requests.map((r) => [r.mode, r.url]);
    expect(requests[0]).toEqual(['fetch', AL_DATA_URL]);
    expect(requests.at(-1)).toEqual(['download', runoff.url]);
    // The data page and each year's page once.
    expect(requests.filter(([mode]) => mode === 'fetch')).toHaveLength(6);
  });

  it('parses .xlsx county workbooks with string vote totals, blank rows, and unlabelled filenames', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Results');
    ws.addRow(['Contest Title', 'Party', 'Candidate', 'Precinct 1', 'Precinct 2']);
    ws.addRow(['   ', '', '', '', '']);
    ws.addRow(['AUTAUGA COUNTY SHERIFF', 'REP', 'Synthetic Alpha', '1,200', '350']);
    ws.addRow(['AUTAUGA COUNTY SHERIFF', 'DEM', 'Synthetic Beta', '450', '-']);
    ws.addRow(['AUTAUGA COUNTY SHERIFF', '', 'Write-In', '12', '3']);
    const xlsxBytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const zipBytes = storedZip([{ name: 'Autauga.xlsx', data: xlsxBytes }]);
    const list = await alResults.parse(zipBytes, '2026-11-03');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      contestName: 'AUTAUGA COUNTY SHERIFF',
      jurisdictionText: 'Autauga',
      electionLabel: null,
      writeInTotal: 15,
      candidates: [
        { name: 'Synthetic Alpha', partyText: 'REP', votes: 1550, writeIn: false },
        { name: 'Synthetic Beta', partyText: 'DEM', votes: 450, writeIn: false },
      ],
    });
  });

  it('keeps write-in-only constable contests separate by county and leaves write-in-beaten printed candidates unseated', async () => {
    const mkBook = async (rows: readonly (readonly (string | number)[])[]) => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Precinct Results');
      ws.addRow(['Contest Title', 'Party', 'Candidate', 'Precinct 1']);
      for (const r of rows) ws.addRow([...r]);
      return new Uint8Array(await wb.xlsx.writeBuffer());
    };
    const barbour = await mkBook([['CONSTABLE, PRECINCT 1', '', 'Write-In', 5]]);
    const wilcox = await mkBook([
      ['CONSTABLE, PRECINCT 1', '', 'Write-In', 9],
      ['CONSTABLE, WILCOX COUNTY, PRECINCT 3, BOX 6', 'DEM', 'Printed Candidate', 44],
      ['CONSTABLE, WILCOX COUNTY, PRECINCT 3, BOX 6', '', 'Write-In', 109],
    ]);
    const zipBytes = storedZip([
      { name: '2024-General-Barbour.xlsx', data: barbour },
      { name: '2024-General-Wilcox.xlsx', data: wilcox },
    ]);
    const list = await alResults.parse(zipBytes, GENERAL);
    const barePrecinct1 = list.filter((t) => t.contestName === 'CONSTABLE, PRECINCT 1');
    expect(barePrecinct1.map((t) => [t.jurisdictionText, t.writeInTotal]).sort()).toEqual([
      ['Barbour', 5],
      ['Wilcox', 9],
    ]);
    const beaten = list.find(
      (t) => t.contestName === 'CONSTABLE, WILCOX COUNTY, PRECINCT 3, BOX 6',
    );
    expect(beaten).toBeDefined();
    if (beaten === undefined) return;
    const result = tallyToResult({
      tally: beaten,
      officeSlug: 'al-wilcox-county-constable-precinct-3-box-6',
      officeTypeId: 'county-row-other',
      electionKey: 'al-wilcox-county-constable-precinct-3-box-6|2024-11-05|general',
      electionDate: GENERAL,
      kind: 'general',
      party: null,
      magnitude: 1,
      officeSeats: 1,
      turnoutClass: 'presidential_general',
      certified: true,
      sourceUrl: AL_DATA_URL,
      checkedAt: '2026-12-27T00:00:00.000Z',
    });
    expect('skipped' in result).toBe(false);
    if ('skipped' in result) return;
    expect(result.winner_votes).toBeNull();
    expect(result.candidates).toEqual([
      { name: 'Printed Candidate', party: 'democratic', votes: 44, winner: false },
    ]);
  });

  it('preserves REGISTERED VOTERS and BALLOTS CAST rows for local districts, nulls zero-reporting counties, and excludes statewide/legislative contests', async () => {
    const makeXlsx = async (rows: (string | number | null)[][]): Promise<Uint8Array> => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Precinct Results');
      for (const r of rows) ws.addRow(r);
      return new Uint8Array(await wb.xlsx.writeBuffer());
    };

    const mapleXlsx = await makeXlsx([
      ['Contest Title', 'Party', 'Candidate', 'Precinct 1', 'Precinct 2', 'Precinct 3'],
      ['REGISTERED VOTERS - TOTAL', '', '', 500, 700, 800],
      ['BALLOTS CAST - TOTAL', '', '', 300, 420, 480],
      ['STRAIGHT PARTY', 'DEM', 'Democratic Party', 100, 120, 140],
      ['PRESIDENT AND VICE PRESIDENT', 'DEM', 'Avery Federal', 150, 210, 240],
      ['STATE REPRESENTATIVE, DISTRICT 12', 'REP', 'Blair Legis', 140, 200, 220],
      ['MEMBER, MAPLE COUNTY COMMISSION, DISTRICT 1', 'REP', 'Casey Comm', 180, 250, null],
      ['MEMBER, MAPLE COUNTY COMMISSION, DISTRICT 1', 'DEM', 'Dana Comm', 110, 160, null],
      [
        'MEMBER, MAPLE COUNTY BOARD OF EDUCATION, DISTRICT 3',
        'NON',
        'Ellis Board',
        null,
        null,
        410,
      ],
      ['LOCAL AMENDMENT NO. 1', '', 'Yes', 100, 150, 200],
    ]);

    const zeroRegXlsx = await makeXlsx([
      ['Contest Title', 'Party', 'Candidate', 'Precinct A', 'Precinct B'],
      ['REGISTERED VOTERS - TOTAL', '', '', 0, 0],
      ['BALLOTS CAST - TOTAL', '', '', 260, 340],
      ['MEMBER, CEDAR COUNTY COMMISSION, DISTRICT 2', 'REP', 'Finley ZeroReg', 210, null],
    ]);

    const mapleSummary = alCountyElectorate('2026-General-Maple.xlsx', mapleXlsx);
    expect(mapleSummary.hasRegisteredRow).toBe(true);
    expect(mapleSummary.hasBallotsCastRow).toBe(true);
    expect(mapleSummary.countyRegistered).toBe(2000);
    expect(mapleSummary.countyBallotsCast).toBe(1200);
    expect(mapleSummary.contests).toEqual([
      {
        county: 'Maple',
        contestName: 'MEMBER, MAPLE COUNTY BOARD OF EDUCATION, DISTRICT 3',
        registeredVoters: 800,
        ballotsCast: 480,
        countyRegistered: 2000,
        countyBallotsCast: 1200,
        precinctCount: 1,
        totalPrecincts: 3,
        isSubCounty: true,
        basis: 'at_most',
      },
      {
        county: 'Maple',
        contestName: 'MEMBER, MAPLE COUNTY COMMISSION, DISTRICT 1',
        registeredVoters: 1200,
        ballotsCast: 720,
        countyRegistered: 2000,
        countyBallotsCast: 1200,
        precinctCount: 2,
        totalPrecincts: 3,
        isSubCounty: true,
        basis: 'at_most',
      },
    ]);

    const zipBytes = storedZip([
      { name: '2026-General-Maple.xlsx', data: Buffer.from(mapleXlsx) },
      { name: '2026-General-Cedar.xlsx', data: Buffer.from(zeroRegXlsx) },
    ]);
    const zipContests = await parseAlElectorateZip(new Uint8Array(zipBytes));
    expect(zipContests).toHaveLength(3);
    // County reporting 0 registered voters emits registeredVoters: null while keeping ballotsCast.
    const cedar = zipContests.find((c) => c.county === 'Cedar');
    expect(cedar).toEqual({
      county: 'Cedar',
      contestName: 'MEMBER, CEDAR COUNTY COMMISSION, DISTRICT 2',
      registeredVoters: null,
      ballotsCast: 260,
      countyRegistered: null,
      countyBallotsCast: 600,
      precinctCount: 1,
      totalPrecincts: 2,
      isSubCounty: true,
      basis: 'at_most',
    });
    // Statewide, federal, legislative, straight-party, and ballot-question rows are excluded.
    expect(
      zipContests.some((c) =>
        /PRESIDENT|STATE REPRESENTATIVE|AMENDMENT|STRAIGHT/iu.test(c.contestName),
      ),
    ).toBe(false);
  });
});
