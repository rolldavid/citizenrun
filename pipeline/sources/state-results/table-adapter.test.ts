import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dataDir } from '../../lib/paths.ts';
import { writeXlsx } from '../../lib/xlsx.ts';
import { DataFileError } from '../../lib/yaml.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import {
  RESULTS_TABLE_ADAPTERS_DIR,
  ResultsTableAdapterSchema,
  adapterCertified,
  adapterFileName,
  adapterOfStoredExport,
  countyResultsSourceId,
  countyTableSource,
  loadResultsTableAdapters,
  parseResultsTableAdapter,
  parseTableExport,
  statementTallies,
  storedExportName,
} from './table-adapter.ts';
import type { ResultsTableAdapter } from './table-adapter.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const FIXTURES = join(import.meta.dirname, '../__fixtures__/results-table-adapter');

function fixture(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES, file)));
}

async function committed(file: string): Promise<ResultsTableAdapter> {
  const path = join(dataDir(), RESULTS_TABLE_ADAPTERS_DIR, 'ca', file);
  return parseResultsTableAdapter(await readFile(path, 'utf8'), file);
}

function contest(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((tally) => tally.contestName === name);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

function votes(tally: ContestTally): Record<string, number> {
  return Object.fromEntries(tally.candidates.map((candidate) => [candidate.name, candidate.votes]));
}

/** A fixture adapter of a table export; `over` replaces any field. */
function tableAdapter(over: Record<string, unknown> = {}): ResultsTableAdapter {
  return ResultsTableAdapterSchema.parse({
    state: 'CA',
    county_fips: '06999',
    county: 'Fixture County',
    election_date: '2026-11-03',
    kind: 'general',
    election_name: 'Fixture General Election',
    url: 'https://results.example.org/fixture.csv',
    found_on: 'https://results.example.org/',
    found_on_read: '2026-12-14',
    certified: null,
    format: 'csv',
    header: [
      'Contest Name',
      'District',
      'Vote For',
      'Precinct',
      'Candidate',
      'Party',
      'Total Votes',
    ],
    contest_column: 'Contest Name',
    columns: {
      candidate: 'Candidate',
      votes: 'Total Votes',
      party: 'Party',
      district: 'District',
      vote_for: 'Vote For',
    },
    exclude_contests: ['^Governor$'],
    ...over,
  });
}

/** A fixture adapter of a PDF statement's lines. */
function lineAdapter(pdf: Record<string, unknown>): ResultsTableAdapter {
  return ResultsTableAdapterSchema.parse({
    ...tableAdapter(),
    url: 'https://results.example.org/fixture.pdf',
    format: 'pdf',
    header: undefined,
    contest_column: undefined,
    columns: undefined,
    pdf,
  });
}

describe('the adapter files', () => {
  it('every committed adapter validates, sits in its state folder and is named after its county and date', async () => {
    const adapters = await loadResultsTableAdapters();
    expect(adapters.length).toBeGreaterThan(0);
    for (const adapter of adapters) {
      expect(adapter.found_on_read >= adapter.election_date).toBe(true);
      expect(new URL(adapter.url).protocol).toBe('https:');
      // Federal contests are partial in a county's count: every adapter leaves them out.
      expect(adapter.exclude_contests.length).toBeGreaterThan(0);
    }
    const keys = adapters.map((adapter) => `${adapter.county_fips}|${adapter.election_date}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('reads only the folders of the states asked for', async () => {
    expect(await loadResultsTableAdapters(dataDir(), ['WY'])).toEqual([]);
    const ca = await loadResultsTableAdapters(dataDir(), ['CA']);
    expect(ca.every((adapter) => adapter.state === 'CA')).toBe(true);
  });

  it('refuses an adapter whose fields do not fit together', () => {
    const refused = (over: Record<string, unknown>) =>
      ResultsTableAdapterSchema.safeParse({ ...tableAdapter(), ...over }).success;
    expect(refused({ county_fips: '48201' })).toBe(false); // a Texas county in a California adapter
    expect(refused({ contest_column: undefined })).toBe(false);
    expect(refused({ contest_column: null })).toBe(false); // a CSV file names its contest in a column
    expect(refused({ contest_column: 'Office' })).toBe(false); // not a heading of the header
    expect(refused({ columns: { candidate: 'Candidate', votes: 'Candidate' } })).toBe(false);
    expect(refused({ found_on_read: '2026-11-01' })).toBe(false);
    expect(refused({ format: 'pdf' })).toBe(false); // a PDF reads no header and needs its layout
    expect(refused({ candidate_pattern: '^(?<who>.+)$' })).toBe(false); // no `name` group
    expect(refused({ exclude_contests: ['(unclosed'] })).toBe(false);
    expect(
      ResultsTableAdapterSchema.safeParse({
        ...tableAdapter(),
        format: 'pdf',
        header: undefined,
        contest_column: undefined,
        columns: undefined,
        pdf: {
          columns: [0],
          candidate: '^(?<name>.+) (?<votes>\\d+)$',
          contest_end: '^Total \\d+$',
          name_wrap: true,
        },
      }).success,
    ).toBe(false); // a wrapped name needs the closing total that checks it
  });

  describe('a folder of adapters', () => {
    let dir: string | null = null;
    afterEach(async () => {
      if (dir !== null) await rm(dir, { recursive: true, force: true });
      dir = null;
    });

    async function folderWith(
      folder: string,
      name: string,
      adapter: ResultsTableAdapter,
    ): Promise<string> {
      dir = await mkdtemp(join(tmpdir(), 'results-table-adapters-'));
      const target = join(dir, RESULTS_TABLE_ADAPTERS_DIR, folder);
      await mkdir(target, { recursive: true });
      const yaml = (
        await readFile(
          join(dataDir(), RESULTS_TABLE_ADAPTERS_DIR, 'ca', '06073-2022-06-07.yaml'),
          'utf8',
        )
      )
        .replace(/^county_fips: .*$/mu, `county_fips: '${adapter.county_fips}'`)
        .replace(/^election_date: .*$/mu, `election_date: ${adapter.election_date}`);
      await writeFile(join(target, name), yaml);
      return dir;
    }

    it('loads a file named after its county and date', async () => {
      const adapter = tableAdapter({ county_fips: '06073', election_date: '2022-06-07' });
      const root = await folderWith('ca', adapterFileName(adapter), adapter);
      expect((await loadResultsTableAdapters(root)).map((a) => a.county_fips)).toEqual(['06073']);
    });

    it('refuses a file not named after its county and date, or outside its state folder', async () => {
      const adapter = tableAdapter({ county_fips: '06073', election_date: '2022-06-07' });
      const misnamed = await folderWith('ca', '06073-2022-11-08.yaml', adapter);
      await expect(loadResultsTableAdapters(misnamed)).rejects.toBeInstanceOf(DataFileError);
      await rm(misnamed, { recursive: true, force: true });
      const misplaced = await folderWith('nv', '06073-2022-06-07.yaml', adapter);
      await expect(loadResultsTableAdapters(misplaced)).rejects.toThrow(/state's folder/u);
    });
  });
});

describe('a CSV export', () => {
  const csv = fixture('zz-fixture-county.csv');

  it('sums the precinct rows of each contest, finds the header under a title row and leaves excluded contests out', async () => {
    const tallies = await parseTableExport(tableAdapter(), csv);
    expect(tallies.map((tally) => tally.contestName)).toEqual([
      'County Commissioner',
      'Fixture City Council',
    ]);
    const commissioner = contest(tallies, 'County Commissioner');
    expect(votes(commissioner)).toEqual({ 'Avery Fixture': 2004, 'Morgan Tester': 2050 });
    expect(commissioner.candidates.map((c) => c.partyText)).toEqual(['DEM', 'REP']);
    expect(commissioner.writeInTotal).toBe(15); // aggregated write-in lines; undervotes are no one's
    expect(commissioner.districtText).toBe('District 3');
    expect(commissioner.magnitude).toBe(1);
    expect(commissioner.jurisdictionText).toBe('Fixture County');
    expect(commissioner.electionLabel).toBe('Fixture General Election');
    const council = contest(tallies, 'Fixture City Council');
    // The repeated header inside the file is passed over.
    expect(votes(council)).toEqual({
      'Casey Placeholder': 400,
      'Jordan Sample': 750,
      'Riley Example': 875,
    });
    expect(council.magnitude).toBe(2);
    expect(council.districtText).toBeNull();
  });

  it('gives nothing when the header changed: no column is read by position', async () => {
    const changed = tableAdapter({
      header: ['Contest Name', 'District', 'Vote For', 'Precinct', 'Candidate', 'Party', 'Votes'],
      columns: { candidate: 'Candidate', votes: 'Votes' },
    });
    await expect(parseTableExport(changed, csv)).rejects.toBeInstanceOf(ResultsFormatError);
  });

  it('refuses a votes cell that is not a count', async () => {
    const bad = new TextEncoder().encode(
      'Contest Name,District,Vote For,Precinct,Candidate,Party,Total Votes\nMayor,,1,P-1,Avery Fixture,,12%\n',
    );
    await expect(parseTableExport(tableAdapter(), bad)).rejects.toBeInstanceOf(ResultsFormatError);
  });

  it('refuses an HTML page served where a CSV file was listed', async () => {
    const page = new TextEncoder().encode('<!DOCTYPE html><html><body>Not found</body></html>');
    await expect(parseTableExport(tableAdapter(), page)).rejects.toBeInstanceOf(ResultsFormatError);
  });
});

describe('an XLSX export', () => {
  const adapter = tableAdapter({
    format: 'xlsx',
    url: 'https://results.example.org/fixture.xlsx',
    header: ['Race', 'Choice', 'Votes'],
    contest_column: 'Race',
    columns: { candidate: 'Choice', votes: 'Votes' },
    candidate_pattern: '^(?:(?<party>[A-Z]{3}) - )?(?<name>.+)$',
  });

  it('reads every sheet with the header, under its title rows, and splits a party prefix off the name', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Local',
        rows: [
          ['Fixture County Official Canvass'],
          [],
          ['Race', 'Choice', 'Votes'],
          ['Sheriff', 'DEM - Avery Fixture', 4120],
          ['Sheriff', 'REP - Morgan Tester', '3,977'],
          ['Sheriff', 'Write-In', 21],
        ],
      },
      { name: 'Notes', rows: [['Prepared by the Fixture County elections office']] },
      {
        name: 'Districts',
        rows: [
          ['Race', 'Choice', 'Votes'],
          ['Fixture Water District Director', 'Jordan Sample', 610],
          ['Fixture Water District Director', 'Riley Example', 702],
        ],
      },
    ]);
    const tallies = await parseTableExport(adapter, workbook);
    const sheriff = contest(tallies, 'Sheriff');
    expect(votes(sheriff)).toEqual({ 'Avery Fixture': 4120, 'Morgan Tester': 3977 });
    expect(sheriff.candidates.map((c) => c.partyText)).toEqual(['DEM', 'REP']);
    expect(sheriff.writeInTotal).toBe(21);
    expect(votes(contest(tallies, 'Fixture Water District Director'))).toEqual({
      'Jordan Sample': 610,
      'Riley Example': 702,
    });
  });

  it('refuses a workbook with no sheet holding the header', async () => {
    const workbook = await writeXlsx([
      { name: 'Sheet1', rows: [['Contest', 'Candidate', 'Votes']] },
    ]);
    await expect(parseTableExport(adapter, workbook)).rejects.toBeInstanceOf(ResultsFormatError);
  });
});

describe('an HTML export (Alameda County, 2022 general)', () => {
  const page = fixture('alameda-2022-11-08-cut.html');

  it('names each table by the heading before it and reads its seat count', async () => {
    const adapter = await committed('06001-2022-11-08.yaml');
    const tallies = await parseTableExport(adapter, page);
    // Governor (a state contest), Oakland's ranked-choice mayor and a measure are excluded.
    expect(tallies.map((tally) => tally.contestName)).toEqual([
      'Members, City Council - Alameda',
      'Supervisor, 3rd District',
    ]);
    const supervisor = contest(tallies, 'Supervisor, 3rd District');
    expect(votes(supervisor)).toEqual({ 'Lena Tam': 40232, 'Rebecca Kaplan': 36978 });
    expect(supervisor.magnitude).toBe(1);
    expect(supervisor.jurisdictionText).toBe('Alameda County');
    const council = contest(tallies, 'Members, City Council - Alameda');
    expect(council.magnitude).toBe(2);
    expect(votes(council)).toEqual({
      'Bill Pai': 1575,
      'Hannah Groce': 9226,
      'Jim Oddie': 8488,
      'Paul Beusterien': 7194,
      'Tony Daysog': 14097,
      'Tracy Jensen': 9855,
    });
    expect(await adapterCertified(adapter, page)).toBe(true);
  });

  it('refuses the page when its heading selector misses a heading, so two tables would share one name', async () => {
    const adapter = await committed('06001-2022-11-08.yaml');
    const narrow = ResultsTableAdapterSchema.parse({
      ...adapter,
      html: { ...adapter.html, contest_heading: 'h3.racePanelHeading' },
      exclude_contests: [],
    });
    await expect(parseTableExport(narrow, page)).rejects.toThrow(/two results tables/u);
  });

  it('reads a table whose contest is a column', async () => {
    const html = new TextEncoder().encode(
      '<table><tr><th>Office</th><th>Candidate</th><th>Votes</th></tr>' +
        '<tr><td>Fixture Mayor</td><td>Avery Fixture</td><td>1,500</td></tr>' +
        '<tr><td>Fixture Mayor</td><td>Morgan Tester</td><td>1,499</td></tr></table>',
    );
    const adapter = tableAdapter({
      format: 'html',
      header: ['Office', 'Candidate', 'Votes'],
      contest_column: 'Office',
      columns: { candidate: 'Candidate', votes: 'Votes' },
    });
    expect(votes(contest(await parseTableExport(adapter, html), 'Fixture Mayor'))).toEqual({
      'Avery Fixture': 1500,
      'Morgan Tester': 1499,
    });
  });
});

describe('a PDF statement', () => {
  it("reads San Diego County's two-column statement of 2022, checked against each contest's total line", async () => {
    const adapter = await committed('06073-2022-06-07.yaml');
    const raw = fixture('202206bull.pdf');
    const tallies = await parseTableExport(adapter, raw);
    expect(tallies).toHaveLength(17);
    expect(votes(contest(tallies, 'MEMBER, BOARD OF SUPERVISORS DISTRICT NO. 4'))).toEqual({
      'AMY REICHERT': 35349,
      'NATHAN FLETCHER': 76032,
      'SIDIQA A. HOOKER': 10988,
    });
    expect(votes(contest(tallies, 'SHERIFF'))).toEqual({
      'CHARLES "CHUCK" BATTLE': 13752,
      'DAVE MYERS': 116072,
      'JOHN "GUNDO" GUNDERSON': 41800,
      'JOHN HEMMERLING': 124591,
      'JONATHAN PECK': 43857,
      'JUAN CARLOS "CHARLIE" MERCADO': 41937,
      'KELLY ANNE MARTINEZ': 229193,
    });
    // State and federal contests, and the county's part of a wider district, are not read.
    expect(tallies.some((tally) => /GOVERNOR|UNITED STATES|PORTION/u.test(tally.contestName))).toBe(
      false,
    );
    expect(tallies.every((tally) => tally.jurisdictionText === 'San Diego County')).toBe(true);
    expect(await adapterCertified(adapter, raw)).toBe(true);
    expect(
      await adapterCertified(
        { ...adapter, certified: { where: 'export', label: 'Certified Final' } },
        raw,
      ),
    ).toBe(false);
  });

  it('reads the 2018 layout: the stated total before the candidates and the next heading closing a contest', async () => {
    const adapter = await committed('06073-2018-06-05.yaml');
    const tallies = await parseTableExport(adapter, fixture('201806bull.pdf'));
    expect(tallies).toHaveLength(24);
    expect(votes(contest(tallies, 'BOARD OF SUPERVISORS DISTRICT NO. 4'))).toEqual({
      'BONNIE DUMANIS': 32554,
      'KEN MALBROUGH': 5267,
      'LORI SALDAÑA': 27038,
      'NATHAN FLETCHER': 36513,
      'OMAR PASSONS': 23557,
    });
    expect(votes(contest(tallies, 'DISTRICT ATTORNEY'))).toEqual({
      'G. JONES-WRIGHT': 228020,
      'SUMMER STEPHAN': 383807,
    });
  });

  const wrapped = lineAdapter({
    columns: [0],
    skip: ['^Page \\d+$'],
    candidate:
      '^(?:(?<party>[A-Z]{2,4}) - )?(?<name>.+?) (?<votes>\\d{1,3}(?:,\\d{3})*) \\d+\\.\\d{2}%$',
    vote_for: '^Vote For (?<n>\\d+)$',
    contest_end: '^Total (?<total>\\d{1,3}(?:,\\d{3})*)$',
    name_wrap: true,
  });

  it('joins a wrapped name and a heading of two lines', () => {
    const tallies = statementTallies(wrapped, [
      'FIXTURE WATER DISTRICT MEMBER, BOARD',
      'OF DIRECTORS',
      'Vote For 2',
      'DEM - AVERY QUINN FIXTURE- 1,200 50.00%',
      'Page 3',
      'TESTER',
      'MORGAN TESTER 700 29.17%',
      'JORDAN SAMPLE 500 20.83%',
      'Total 2,400',
      'COUNTY ASSESSOR',
      'RILEY EXAMPLE 900 100.00%',
      'Total 900',
    ]);
    const board = contest(tallies, 'FIXTURE WATER DISTRICT MEMBER, BOARD OF DIRECTORS');
    expect(board.magnitude).toBe(2);
    expect(board.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['AVERY QUINN FIXTURE- TESTER', 'DEM', 1200],
      ['JORDAN SAMPLE', null, 500],
      ['MORGAN TESTER', null, 700],
    ]);
    expect(votes(contest(tallies, 'COUNTY ASSESSOR'))).toEqual({ 'RILEY EXAMPLE': 900 });
  });

  it('refuses a contest whose candidates do not sum to its total line', () => {
    expect(() =>
      statementTallies(wrapped, ['COUNTY ASSESSOR', 'RILEY EXAMPLE 900 90.00%', 'Total 1,000']),
    ).toThrow(ResultsFormatError);
  });

  it('refuses a heading longer than the layout allows, and a candidate before any heading', () => {
    expect(() =>
      statementTallies(wrapped, [
        'ONE',
        'TWO',
        'THREE',
        'FOUR',
        'RILEY EXAMPLE 900 100.00%',
        'Total 900',
      ]),
    ).toThrow(/heading runs longer/u);
    expect(() => statementTallies(wrapped, ['RILEY EXAMPLE 900 100.00%'])).toThrow(
      /before any contest/u,
    );
  });

  it('holds candidates under a stated total that also counts unlisted write-ins', () => {
    const stated = lineAdapter({
      columns: [0],
      candidate: '^(?<name>.+?) (?<votes>\\d+) \\d+\\.\\d{2}%$',
      total_line: '^Total Votes (?<total>\\d+)$',
    });
    const read = statementTallies(stated, [
      'COUNTY ASSESSOR',
      'Total Votes 1000',
      'RILEY EXAMPLE 600 60.00%',
      'CASEY PLACEHOLDER 380 38.00%',
      'COUNTY SHERIFF',
      'Total Votes 50',
      'JORDAN SAMPLE 50 100.00%',
    ]);
    expect(votes(contest(read, 'COUNTY ASSESSOR'))).toEqual({
      'CASEY PLACEHOLDER': 380,
      'RILEY EXAMPLE': 600,
    });
    expect(votes(contest(read, 'COUNTY SHERIFF'))).toEqual({ 'JORDAN SAMPLE': 50 });
    expect(() =>
      statementTallies(stated, ['COUNTY ASSESSOR', 'Total Votes 100', 'RILEY EXAMPLE 600 100.00%']),
    ).toThrow(ResultsFormatError);
  });

  it('refuses bytes that are not a PDF', async () => {
    const adapter = await committed('06073-2022-06-07.yaml');
    await expect(
      parseTableExport(adapter, new TextEncoder().encode('<html></html>')),
    ).rejects.toBeInstanceOf(ResultsFormatError);
  });
});

describe('the county results source', () => {
  const csv = fixture('zz-fixture-county.csv');
  const page = fixture('alameda-2022-11-08-cut.html');
  const first = tableAdapter({ url: 'https://results.example.org/first.csv' });
  const second = tableAdapter({
    county_fips: '06998',
    county: 'Second Fixture County',
    url: 'https://results.example.org/second.csv',
  });
  const later = tableAdapter({
    county_fips: '06998',
    county: 'Second Fixture County',
    election_date: '2026-12-01',
    found_on_read: '2026-12-14',
    kind: 'special',
    url: 'https://results.example.org/later.csv',
  });

  it("lists the state's dates with no request and reads a date with one adapter", async () => {
    const source = countyTableSource('CA', () => Promise.resolve([first, second, later]));
    expect(source.id).toBe('ca-county-results');
    expect(source.backfillListedDates).toBe(true);
    expect(countyResultsSourceId('NV')).toBe('nv-county-results');
    expect(source.resolver).toBe('inventory');
    const { ctx, fetcher } = tableContext({});
    expect(await source.listDates(ctx)).toEqual(['2026-11-03', '2026-12-01']);
    expect(fetcher.calls).toEqual([]);
    const tallies = await source.parse(csv, '2026-12-01');
    expect(contest(tallies, 'County Commissioner').jurisdictionText).toBe('Second Fixture County');
  });

  it("downloads every county's export of a date and reads each stored one by its county code", async () => {
    const source = countyTableSource('CA', () => Promise.resolve([first, second, later]));
    const { ctx, fetcher } = tableContext({
      'https://results.example.org/first.csv': csv,
      'https://results.example.org/second.csv': csv,
    });
    const stored = await source.fetchDate(ctx, '2026-11-03', null);
    expect(fetcher.calls.map((call) => call.url)).toEqual([
      'https://results.example.org/second.csv',
      'https://results.example.org/first.csv',
    ]);
    expect(stored?.objectKey).toMatch(
      /datasets\/ca-county-results-20261103\/2026-12-14\/06998-second\.csv$/u,
    );
    if (stored === null) throw new Error('nothing stored');
    expect(adapterOfStoredExport([first, second], stored)?.county_fips).toBe('06998');
    const tallies = await source.parseStored(stored, csv);
    expect(contest(tallies, 'County Commissioner').jurisdictionText).toBe('Second Fixture County');
    expect(await source.certifiedStored(stored, csv)).toBe(false);
    expect(storedExportName(first)).toBe('06999-first.csv');
  });

  it('refuses to read an export two adapters of its date would both read', async () => {
    const source = countyTableSource('CA', () => Promise.resolve([first, second]));
    await expect(source.parse(csv, '2026-11-03')).rejects.toThrow(/several adapters/u);
  });

  it('reads an export of a shared date with the one adapter whose layout it matches', async () => {
    const alameda = await committed('06001-2022-11-08.yaml');
    const sanDiego = await committed('06073-2022-11-08.yaml');
    const source = countyTableSource('CA', () => Promise.resolve([alameda, sanDiego]));
    const tallies = await source.parse(page, '2022-11-08');
    expect(tallies.every((tally) => tally.jurisdictionText === 'Alameda County')).toBe(true);
  });
});
