import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { text } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { UnmappedRowSchema } from '../stages/s07-results.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import { datasetEntry } from './dataset.ts';
import type { Answer } from './dataset.fixtures.ts';
import {
  DATAVERSE_SEARCH_URL,
  MEDSL_COLUMNS,
  MEDSL_PARTY_DETAILED_FROM,
  MEDSL_STAGE_ALIASES,
  MedslFormatError,
  MedslHeaderError,
  MedslTruncatedError,
  SPREADSHEET_SHEET_LINES,
  byStateCoverage,
  isByStateRelease,
  loadMedslYear,
  looksLikeMedslFile,
  medslDate,
  medslStage,
  missingMedslColumns,
  MEDSL_FILE_ALIASES,
  pickDataverseFile,
  readMedslRows,
  yearChecked,
} from './medsl.ts';
import type { DataverseDataset, MedslRow, MedslSkip } from './medsl.ts';
import { MEDSL_MIRRORS, mirrorUrl } from './medsl-mirror.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's07');
const MEDSL_FIXTURES = join(import.meta.dirname, '__fixtures__', 'medsl');
const REPAIR_FIXTURES = join(import.meta.dirname, '__fixtures__', 'medsl-repair');
const CODES: ReadonlySet<string> = new Set(['NC', 'WA', 'MD', 'IN']);

function linesOf(text: string): AsyncIterable<string> {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }
  return (async function* () {
    await Promise.resolve();
    yield* lines;
  })();
}

async function sample(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(FIXTURES, name))).bytes).toString('utf8');
}

async function collect(
  text: string,
  state: string,
  year: number | null = null,
): Promise<(MedslRow | MedslSkip)[]> {
  const out: (MedslRow | MedslSkip)[] = [];
  for await (const item of readMedslRows(linesOf(text), state, year)) {
    out.push(item);
  }
  return out;
}

const ROW_KEYS = [
  'candidate',
  'dataverse',
  'date',
  'district',
  'magnitude',
  'mode',
  'office',
  'partyDetailed',
  'partySimplified',
  'precinctKey',
  'special',
  'stage',
  'statePo',
  'votes',
  'writein',
  'year',
];

describe('MEDSL header and rows', () => {
  it('the header check passes on the saved excerpt and names the missing column on the renamed copy', async () => {
    const excerpt = await sample('medsl-2024-nc-house-excerpt.csv');
    const renamed = await sample('medsl-renamed-column.csv');
    expect(missingMedslColumns((excerpt.split('\n')[0] ?? '').split(','))).toEqual([]);
    expect(missingMedslColumns((renamed.split('\n')[0] ?? '').split(','))).toEqual(['votes']);
    const failure = await collect(renamed, 'NC').then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(MedslHeaderError);
    expect((failure as MedslHeaderError).missing).toEqual(['votes']);
  });

  it('rows are parsed with every field typed and other columns dropped', async () => {
    const rows = await collect(await sample('medsl-2024-nc-house-excerpt.csv'), 'NC');
    expect(rows.length).toBe(1184);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(ROW_KEYS);
    }
    const [first] = rows as MedslRow[];
    expect(first).toMatchObject({
      year: 2024,
      stage: 'GEN',
      special: false,
      statePo: 'NC',
      office: 'US HOUSE',
      district: '012',
      writein: false,
      magnitude: 1,
      date: '2024-11-05',
      dataverse: 'HOUSE',
    });
    expect(typeof first?.votes).toBe('number');
    expect(first?.mode).toMatch(/^[A-Z ]+$/);
    expect(first?.precinctKey).toMatch(/^37\d{3}\|37\d{3}\|/);
  });

  it('a row of another state, a bad boolean, a bad date and votes written as NA are skipped with their reasons', async () => {
    const text = await readFile(join(FIXTURES, 'zz-medsl.fixtures.csv'), 'utf8');
    const rows = await collect(text, 'ZZ');
    const skips = rows.flatMap((row) => ('skip' in row ? [row.skip] : []));
    expect(skips.sort()).toEqual(['bad_bool', 'bad_date', 'bad_votes', 'other_state']);
    expect(rows.length).toBe(31);
  });

  it('a date written M/D/YY or M/D/YYYY in the row year is read as YYYY-MM-DD, and any other is bad_date', () => {
    expect(medslDate('2022-11-08', '2022')).toBe('2022-11-08');
    expect(medslDate('11/8/22', '2022')).toBe('2022-11-08');
    expect(medslDate(' 11/08/2022 ', '2022')).toBe('2022-11-08');
    expect(medslDate('11/8/21', '2022')).toBeNull();
    expect(medslDate('11/06/2017', '2018')).toBeNull();
    expect(medslDate('2/30/22', '2022')).toBeNull();
    expect(medslDate('13/1/22', '2022')).toBeNull();
    expect(medslDate('Nov 8 2022', '2022')).toBeNull();
    expect(medslDate('11/8/22', '22')).toBeNull();
  });

  it('a file cut at the spreadsheet sheet limit fails its year as truncated when read', async () => {
    const header = MEDSL_COLUMNS.join(',') + ',party_detailed';
    async function* lines(count: number): AsyncIterable<string> {
      await Promise.resolve();
      yield header;
      for (let i = 1; i < count; i += 1) yield 'row';
    }
    const read = async (count: number): Promise<number> => {
      let seen = 0;
      for await (const line of yearChecked(() => lines(count), 2022)()) {
        if (line !== '') seen += 1;
      }
      return seen;
    };
    expect(await read(1_000)).toBe(1_000);
    await expect(read(SPREADSHEET_SHEET_LINES)).rejects.toBeInstanceOf(MedslTruncatedError);
    await expect(read(SPREADSHEET_SHEET_LINES)).rejects.toBeInstanceOf(MedslFormatError);
    expect(await read(SPREADSHEET_SHEET_LINES + 1)).toBe(SPREADSHEET_SHEET_LINES + 1);
  });

  it('a whole number written with a zero fraction is read and any other fraction is bad_votes', async () => {
    const az = await collect(await sample('medsl-2024-az-state-house-excerpt.csv'), 'AZ');
    expect(az.every((row) => !('skip' in row))).toBe(true);
    expect((az[0] as MedslRow).magnitude).toBe(2);
    const header = MEDSL_COLUMNS.join(',');
    const line = (votes: string) =>
      `2024,GEN,FALSE,ZZ,US HOUSE,001,Fixture Alpha,DEMOCRAT,FALSE,${votes},1,2024-11-05,HOUSE`;
    const rows = await collect([header, line('12.0'), line('12.5'), line('-1')].join('\n'), 'ZZ');
    expect(rows.map((row) => ('skip' in row ? row.skip : row.votes))).toEqual([
      12,
      'bad_votes',
      'bad_votes',
    ]);
  });

  it('votes and magnitude written 198.0 are read as 198 and votes written 1.5 are bad_votes', async () => {
    const header = MEDSL_COLUMNS.join(',');
    const line = (votes: string, magnitude: string) =>
      `2024,GEN,FALSE,ZZ,STATE HOUSE,001,Fixture Alpha,DEMOCRAT,FALSE,${votes},${magnitude},2024-11-05,STATE`;
    const rows = await collect(
      [header, line('198.0', '2.0'), line('198', '1'), line('1.5', '1')].join('\n'),
      'ZZ',
    );
    expect(rows.map((row) => ('skip' in row ? row.skip : [row.votes, row.magnitude]))).toEqual([
      [198, 2],
      [198, 1],
      'bad_votes',
    ]);
  });

  it('a tab-separated file is read like a comma-separated one', async () => {
    const tab = [
      MEDSL_COLUMNS.join('\t'),
      '2024\tGEN\tFALSE\tZZ\tus house\t001\tFixture  Alpha\tDEMOCRAT\tFALSE\t7\t\t2024-11-05\tHOUSE',
    ].join('\n');
    const [row] = (await collect(tab, 'ZZ')) as MedslRow[];
    expect(row).toMatchObject({
      office: 'US HOUSE',
      candidate: 'Fixture Alpha',
      votes: 7,
      magnitude: null,
      mode: null,
      precinctKey: null,
    });
  });
});

describe('the exact party (party_detailed)', () => {
  it('a row with party_detailed WORKING FAMILIES keeps it beside party_simplified', async () => {
    const text = await readFile(join(MEDSL_FIXTURES, 'zz-party-detailed.fixtures.csv'), 'utf8');
    const rows = (await collect(text, 'ZZ', 2024)) as MedslRow[];
    expect(rows.map((row) => [row.candidate, row.partyDetailed, row.partySimplified])).toEqual([
      ['Fixture Hotel', 'WORKING FAMILIES', 'OTHER'],
      ['Fixture India', 'LIBERTARIAN', 'LIBERTARIAN'],
      ['Fixture Juliet', 'DEMOCRAT / WORKING FAMILIES', 'DEMOCRAT'],
      ['Fixture Kilo', '', 'OTHER'],
      ['Fixture Lima', '', 'REPUBLICAN'],
    ]);
  });

  it('the saved 2022 excerpt reads the exact label where party_simplified says OTHER', async () => {
    const rows = (await collect(await sample('medsl-2022-nj-house-1-excerpt.csv'), 'NJ')).filter(
      (row): row is MedslRow => !('skip' in row),
    );
    const labels = new Set(rows.map((row) => `${row.partyDetailed ?? ''}|${row.partySimplified}`));
    expect(labels).toContain('LIBERTARIAN PARTY|OTHER');
    expect(labels).toContain('FOR THE PEOPLE|OTHER');
  });

  it('a 2018-style header without party_detailed parses with partyDetailed null', async () => {
    const text = await readFile(join(MEDSL_FIXTURES, 'zz-2018-layout.fixtures.csv'), 'utf8');
    for (const year of [null, 2018, 2020, 2022]) {
      const rows = (await collect(text, 'ZZ', year)) as MedslRow[];
      expect(rows.map((row) => [row.candidate, row.partyDetailed, row.partySimplified])).toEqual([
        ['Fixture Hotel', null, 'OTHER'],
        ['Fixture India', null, 'LIBERTARIAN'],
      ]);
    }
  });

  it('a 2024 header without party_detailed fails with the column named', async () => {
    expect(MEDSL_PARTY_DETAILED_FROM).toBe(2024);
    const text = await readFile(join(MEDSL_FIXTURES, 'zz-2018-layout.fixtures.csv'), 'utf8');
    const header = (text.split('\n')[0] ?? '').split(',');
    expect(missingMedslColumns(header)).toEqual([]);
    expect(missingMedslColumns(header, 2022)).toEqual([]);
    expect(missingMedslColumns(header, 2024)).toEqual(['party_detailed']);
    const failure = await collect(text, 'ZZ', 2024).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(MedslHeaderError);
    expect((failure as MedslHeaderError).missing).toEqual(['party_detailed']);
  });
});

describe('the body check', () => {
  it('the body check refuses an HTML page and accepts a zip or a CSV with the header', async () => {
    const excerpt = await sample('medsl-2024-nc-house-excerpt.csv');
    expect(
      looksLikeMedslFile(Buffer.from('<!DOCTYPE html><html><form>Guestbook</form></html>')),
    ).toBe(false);
    expect(looksLikeMedslFile(Buffer.from('{"status":"ERROR","message":"guestbook"}'))).toBe(false);
    expect(looksLikeMedslFile(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]))).toBe(true);
    expect(looksLikeMedslFile(Buffer.from(`${excerpt.split('\n')[0] ?? ''}\n`))).toBe(true);
    expect(looksLikeMedslFile(Buffer.from(`"${MEDSL_COLUMNS.join('"\t"')}"\n`))).toBe(true);
  });
});

describe('picking a file', () => {
  const dataset = (
    doi: string,
    title: string,
    names: readonly string[],
    guestbook = false,
  ): DataverseDataset => ({
    doi,
    title,
    releaseDate: '2022-11-03',
    version: '1.1',
    guestbook,
    files: names.map((name, i) => ({ id: i + 1, name, md5: null, originalName: null })),
  });
  const TITLE_2024 = 'Precinct-Level Returns 2024 by Individual State';

  it('the 2024 file is picked from a Dataverse file list by state token', () => {
    const release = dataset('doi:10.7910/DVN/FIXTURE0', TITLE_2024, [
      '2024-nc-precinct-general.csv',
      '2024-nc-local.csv',
      'README.md',
      '2024-wa-precinct-general.csv',
      '2024-wa-precinct-general-sorted.csv',
    ]);
    expect(isByStateRelease(release, CODES)).toBe(true);
    expect(pickDataverseFile([release], 2024, 'NC', CODES)).toMatchObject({
      file: { name: '2024-nc-precinct-general.csv' },
    });
    expect(pickDataverseFile([release], 2024, 'WA', CODES)).toMatchObject({
      file: { name: '2024-wa-precinct-general.csv' },
    });
  });

  it('README.md and codebook.md are ignored', () => {
    const release = dataset('doi:10.7910/DVN/FIXTURE0', TITLE_2024, [
      'README.md',
      'codebook.md',
      'Codebook-2024.pdf',
      '2024-precincts-codebook.md',
      '2024-nc-precinct-general.csv',
    ]);
    expect(isByStateRelease(release, CODES)).toBe(true);
    expect(pickDataverseFile([release], 2024, 'MD', CODES)).toEqual({
      notFound: 'no_file:doi:10.7910/DVN/FIXTURE0',
    });
    const documentsOnly = dataset('doi:10.7910/DVN/FIXTURE1', TITLE_2024, [
      'README.md',
      'codebook.md',
    ]);
    expect(isByStateRelease(documentsOnly, CODES)).toBe(false);
  });

  it('a state token is read on the name without its extension and may carry a two-digit year', () => {
    const codes: ReadonlySet<string> = new Set([...CODES, 'CO', 'AK']);
    const release = dataset(
      'doi:10.7910/DVN/FIXTURE0',
      'Precinct-Level Returns 2022 by Individual State',
      [
        'ak22_cleaned.tab',
        'NC-cleaned-final3.tab',
        'colorado_cleaned.tab',
        '2022-wa-local-precinct-general.tab',
        'codebook.md',
      ],
    );
    expect(isByStateRelease(release, codes)).toBe(true);
    expect(pickDataverseFile([release], 2022, 'AK', codes)).toMatchObject({
      file: { name: 'ak22_cleaned.tab' },
    });
    expect(pickDataverseFile([release], 2022, 'NC', codes)).toMatchObject({
      file: { name: 'NC-cleaned-final3.tab' },
    });
    // A state's whole name is its token (D-1016), and a state whose only file is named `local`
    // reads that file: the 2022 release publishes eight states' one file so.
    expect(pickDataverseFile([release], 2022, 'CO', codes)).toMatchObject({
      file: { name: 'colorado_cleaned.tab' },
    });
    expect(pickDataverseFile([release], 2022, 'WA', codes)).toMatchObject({
      file: { name: '2022-wa-local-precinct-general.tab' },
    });
    expect(pickDataverseFile([release], 2022, 'MD', codes)).toEqual({
      notFound: 'no_file:doi:10.7910/DVN/FIXTURE0',
    });
    const zipped = dataset('doi:10.7910/DVN/FIXTURE1', TITLE_2024, [
      'nc24.zip',
      'ncx24.zip',
      'nc2024.zip',
      'Nc24.zip',
    ]);
    expect(pickDataverseFile([zipped], 2024, 'NC', CODES)).toMatchObject({
      file: { name: 'nc24.zip' },
    });
    expect(isByStateRelease(dataset('doi:x', TITLE_2024, ['2024-in.csv']), CODES)).toBe(true);
    expect(isByStateRelease(dataset('doi:x', TITLE_2024, ['2024-ncx.csv']), CODES)).toBe(false);
  });

  it('a whole state name is read once, so a two-word name is never also a one-word state', () => {
    const codes: ReadonlySet<string> = new Set([...CODES, 'SC', 'WV', 'VA', 'LA']);
    const release = dataset(
      'doi:10.7910/DVN/FIXTURE0',
      'Precinct-Level Returns 2022 by Individual State',
      [
        'south_carolina_cleaned.tab',
        'West_Virginia-2022.csv',
        'louisiana_20240306.csv',
        'nc22_cleaned.tab',
      ],
    );
    expect(isByStateRelease(release, codes)).toBe(true);
    expect(pickDataverseFile([release], 2022, 'SC', codes)).toMatchObject({
      file: { name: 'south_carolina_cleaned.tab' },
    });
    expect(pickDataverseFile([release], 2022, 'WV', codes)).toMatchObject({
      file: { name: 'West_Virginia-2022.csv' },
    });
    expect(pickDataverseFile([release], 2022, 'LA', codes)).toMatchObject({
      file: { name: 'louisiana_20240306.csv' },
    });
    expect(pickDataverseFile([release], 2022, 'VA', codes)).toEqual({
      notFound: 'no_file:doi:10.7910/DVN/FIXTURE0',
    });
  });

  it('a state with a file of its own and a local file reads its own file', () => {
    const release = dataset('doi:10.7910/DVN/FIXTURE0', TITLE_2024, [
      '2024-nc-precinct-general.csv',
      '2024-nc-local.csv',
      '2024-md-local-precinct-general.zip',
    ]);
    expect(pickDataverseFile([release], 2024, 'NC', CODES)).toMatchObject({
      file: { name: '2024-nc-precinct-general.csv' },
    });
    expect(pickDataverseFile([release], 2024, 'MD', CODES)).toMatchObject({
      file: { name: '2024-md-local-precinct-general.zip' },
    });
  });

  it('a state with two files takes the uniquely shortest name and the dataset stays qualified', () => {
    const release = dataset(
      'doi:10.7910/DVN/FIXTURE0',
      'Precinct-Level Returns 2020 by Individual State',
      [
        '2020-nc-precinct-general-sorted.csv',
        '2020-nc-precinct-general.csv',
        '2020-wa-precinct-general.tab',
      ],
    );
    expect(isByStateRelease(release, CODES)).toBe(true);
    expect(pickDataverseFile([release], 2020, 'NC', CODES)).toMatchObject({
      file: { name: '2020-nc-precinct-general.csv' },
    });
    expect(pickDataverseFile([release], 2020, 'WA', CODES)).toMatchObject({
      file: { name: '2020-wa-precinct-general.tab' },
    });
  });

  it('two files of one state with names as short leave that state alone not_found', () => {
    const release = dataset(
      'doi:10.7910/DVN/FIXTURE0',
      'Precinct-Level Returns 2020 by Individual State',
      [
        '2020-nc-precinct-general.csv',
        '2020-nc-precinct-general.zip',
        '2020-nc-precinct-general-sorted.csv',
        '2020-wa-precinct-general.tab',
      ],
    );
    expect(isByStateRelease(release, CODES)).toBe(true);
    expect(pickDataverseFile([release], 2020, 'NC', CODES)).toEqual({
      notFound:
        'several:2020-nc-precinct-general.csv,2020-nc-precinct-general.zip,2020-nc-precinct-general-sorted.csv',
    });
    expect(pickDataverseFile([release], 2020, 'WA', CODES)).toMatchObject({
      file: { name: '2020-wa-precinct-general.tab' },
    });
  });

  it('the year dataset is a by-state release, and of several the one covering the most states', () => {
    const byState = dataset(
      'doi:10.7910/DVN/FIXTURE1',
      'Precinct-Level Returns 2018 by Individual State',
      [
        '2018-nc-precinct-general.csv',
        '2018-wa-precinct-general.tab',
        '2018-wa-local-precinct-general.tab',
        'STATE_precinct_general.csv',
      ],
    );
    const national = dataset('doi:10.7910/DVN/FIXTURE2', 'State Precinct-Level Returns 2018', [
      'STATE_precinct_general.csv',
    ]);
    expect(isByStateRelease(byState, CODES)).toBe(true);
    expect(isByStateRelease(national, CODES)).toBe(false);
    expect(pickDataverseFile([byState, national], 2018, 'WA', CODES)).toMatchObject({
      file: { name: '2018-wa-precinct-general.tab' },
    });
    expect(pickDataverseFile([byState, national], 2018, 'MD', CODES)).toEqual({
      notFound: 'no_file:doi:10.7910/DVN/FIXTURE1',
    });
    expect(pickDataverseFile([byState, national], 2020, 'NC', CODES)).toEqual({
      notFound: 'no_dataset',
    });
    const twoStates = dataset(
      'doi:10.7910/DVN/FIXTURE3',
      'Precinct-Level Returns 2018 by Individual State',
      ['2018-nc-wa-precinct-general.csv', '2018-md-precinct-general.csv'],
    );
    expect(isByStateRelease(twoStates, CODES)).toBe(false);
    const smaller = dataset('doi:10.7910/DVN/FIXTURE5', 'U.S. House Precinct-Level Returns 2018', [
      '2018-nc-house.csv',
    ]);
    expect(isByStateRelease(smaller, CODES)).toBe(true);
    expect(pickDataverseFile([smaller, byState], 2018, 'NC', CODES)).toMatchObject({
      dataset: { doi: 'doi:10.7910/DVN/FIXTURE1' },
      file: { name: '2018-nc-precinct-general.csv' },
    });
    const again = { ...byState, doi: 'doi:10.7910/DVN/FIXTURE4' };
    expect(pickDataverseFile([byState, again, smaller], 2018, 'NC', CODES)).toEqual({
      notFound: 'several:doi:10.7910/DVN/FIXTURE1,doi:10.7910/DVN/FIXTURE4',
    });
  });
});

const DATAVERSE = 'https://dataverse.harvard.edu';
const DOI = 'doi:10.7910/DVN/FIXTURE';
const FILE_ID = 4242;
const FILE_NAME = '2024-zz-precinct-general.csv';
const FILE_URL = `${DATAVERSE}/api/access/datafile/${String(FILE_ID)}`;
const TITLE_2024_RELEASE = 'Precinct-Level Returns 2024 by Individual State';

function json(value: unknown): Answer {
  return { kind: 'body', contentType: 'application/json', body: JSON.stringify(value) };
}

/** A Dataverse holding one 2024 by-state release with the ZZ file; `file` answers its download. */
function dataverse(
  file: Answer,
  opts: { md5?: string | null; guestbookId?: number | null; originalFileName?: string } = {},
) {
  return (url: string): Answer | undefined => {
    if (url === DATAVERSE_SEARCH_URL) {
      return json({
        status: 'OK',
        data: {
          items: [
            { name: TITLE_2024_RELEASE, global_id: DOI },
            { name: 'State Precinct-Level Returns 2024', global_id: `${DOI}2` },
          ],
        },
      });
    }
    if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${DOI}`) {
      return json({
        status: 'OK',
        data: {
          ...(opts.guestbookId === undefined ? {} : { guestbookId: opts.guestbookId }),
          latestVersion: {
            releaseTime: '2026-05-01T14:12:59Z',
            versionNumber: 1,
            versionMinorNumber: 0,
            ...(opts.guestbookId === undefined ? {} : { guestbookId: opts.guestbookId }),
            files: [
              { dataFile: { id: 1, filename: 'README.md' } },
              { dataFile: { id: 2, filename: '2024-precincts-codebook.md' } },
              {
                dataFile: {
                  id: FILE_ID,
                  filename:
                    opts.originalFileName === undefined
                      ? FILE_NAME
                      : '2024-zz-precinct-general.tab',
                  ...(opts.originalFileName === undefined
                    ? {}
                    : { originalFileName: opts.originalFileName, tabularData: true }),
                  ...(opts.md5 === undefined || opts.md5 === null ? {} : { md5: opts.md5 }),
                },
              },
            ],
          },
        },
      });
    }
    if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${DOI}2`) {
      return json({
        status: 'OK',
        data: {
          latestVersion: {
            releaseTime: '2026-05-01T14:12:59Z',
            files: [
              { dataFile: { id: 3, filename: 'README.md' } },
              { dataFile: { id: 4, filename: 'STATE_precinct_general.csv' } },
            ],
          },
        },
      });
    }
    if (url === (opts.originalFileName === undefined ? FILE_URL : `${FILE_URL}?format=original`)) {
      return file;
    }
    if (url === FILE_URL) {
      // Dataverse's `.tab` conversion of an ingested table: never the file read.
      return { kind: 'body', contentType: 'text/tab-separated-values', body: 'converted\n' };
    }
    return undefined;
  };
}

async function linesFrom(source: { lines: () => AsyncIterable<string> }): Promise<string[]> {
  const out: string[] = [];
  for await (const line of source.lines()) {
    out.push(line);
  }
  return out;
}

describe('loadMedslYear', () => {
  it('the 2024 file is read from the Dataverse by-state release', async () => {
    const csv = await readFile(join(FIXTURES, 'zz-medsl.fixtures.csv'), 'utf8');
    const md5 = createHash('md5').update(csv).digest('hex');
    const { ctx, fetcher } = scriptedRun(
      dataverse({ kind: 'body', contentType: 'text/csv', body: csv }, { md5 }),
    );
    const year = await loadMedslYear(ctx, 2024, 'ZZ');
    expect(year).toMatchObject({
      status: 'ok',
      datasetId: 'medsl-precinct-2024',
      edition: '2026-05-01',
      sourceUrl: 'https://doi.org/10.7910/DVN/FIXTURE',
    });
    expect(fetcher.requests.map((request) => new URL(request.url).host)).toEqual([
      'dataverse.harvard.edu',
      'dataverse.harvard.edu',
      'dataverse.harvard.edu',
      'dataverse.harvard.edu',
    ]);
    expect(fetcher.requests.at(-1)).toMatchObject({
      url: FILE_URL,
      mode: 'download',
      key: `datasets/medsl-precinct-2024/2026-05-01/${FILE_NAME}.part-${ctx.runId}`,
    });
    expect(datasetEntry(ctx, 'medsl-precinct-2024', '2026-05-01')).toMatchObject({
      edition: '2026-05-01',
      source_url: 'https://doi.org/10.7910/DVN/FIXTURE',
    });
    if (year.status !== 'ok') throw new Error('not ok');
    const lines = await linesFrom(year);
    expect(lines[0]).toBe(csv.split('\n')[0]);
    expect(lines).toHaveLength(32);
  });

  it('a 2024 file without party_detailed fails its header check when read', async () => {
    const csv = await readFile(join(MEDSL_FIXTURES, 'zz-2018-layout.fixtures.csv'), 'utf8');
    const md5 = createHash('md5').update(csv).digest('hex');
    const { ctx } = scriptedRun(
      dataverse({ kind: 'body', contentType: 'text/csv', body: csv }, { md5 }),
    );
    const year = await loadMedslYear(ctx, 2024, 'ZZ');
    expect(year).toMatchObject({ status: 'ok' });
    if (year.status !== 'ok') throw new Error('not ok');
    const failure = await linesFrom(year).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(MedslHeaderError);
    expect((failure as MedslHeaderError).missing).toEqual(['party_detailed']);
    const rows = await (async () => {
      const out: unknown[] = [];
      for await (const row of readMedslRows(year.lines(), 'ZZ')) out.push(row);
      return out;
    })().then(
      () => null,
      (error: unknown) => error,
    );
    expect(rows).toBeInstanceOf(MedslHeaderError);
  });

  it('an ingested table is downloaded in its original format, stored under its original name and checked against its MD5', async () => {
    const csv = await readFile(join(FIXTURES, 'zz-medsl.fixtures.csv'), 'utf8');
    const md5 = createHash('md5').update(csv).digest('hex');
    const { ctx, fetcher, bucket } = scriptedRun(
      dataverse(
        { kind: 'body', contentType: 'text/csv', body: csv },
        { md5, originalFileName: FILE_NAME },
      ),
    );
    const year = await loadMedslYear(ctx, 2024, 'ZZ');
    expect(year).toMatchObject({ status: 'ok', edition: '2026-05-01' });
    const downloads = fetcher.requests.filter((request) => request.mode === 'download');
    expect(downloads.map((request) => request.url)).toEqual([`${FILE_URL}?format=original`]);
    const stored = await bucket.getBytes(`datasets/medsl-precinct-2024/2026-05-01/${FILE_NAME}`);
    expect(stored === null ? null : createHash('md5').update(stored).digest('hex')).toBe(md5);
    expect(
      await bucket.getBytes('datasets/medsl-precinct-2024/2026-05-01/2024-zz-precinct-general.tab'),
    ).toBeNull();
    if (year.status !== 'ok') throw new Error('not ok');
    expect(await linesFrom(year)).toHaveLength(32);
    const otherMd5 = scriptedRun(
      dataverse(
        { kind: 'body', contentType: 'text/csv', body: csv },
        { md5: 'f'.repeat(32), originalFileName: FILE_NAME },
      ),
    );
    await expect(loadMedslYear(otherMd5.ctx, 2024, 'ZZ')).resolves.toMatchObject({
      status: 'needs_seed',
      detail: `not_the_file;file=${FILE_NAME};doi=${DOI};url=${FILE_URL}?format=original`,
    });
  });

  it('a body that is not the file is needs_seed, and a refused request is failed', async () => {
    const page = json({ status: 'ERROR' });
    const gated = scriptedRun(dataverse(page));
    await expect(loadMedslYear(gated.ctx, 2024, 'ZZ')).resolves.toMatchObject({
      status: 'needs_seed',
      detail: `not_the_file;file=${FILE_NAME};doi=${DOI};url=${FILE_URL}`,
    });
    const refused = scriptedRun(() => ({ kind: 'disallowed', reason: 'blocked_host' }));
    await expect(loadMedslYear(refused.ctx, 2024, 'ZZ')).resolves.toEqual({
      status: 'failed',
      datasetId: 'medsl-precinct-2024',
      detail: 'blocked_host',
    });
  });

  it('a 400 on a file of a dataset with a guestbook is needs_seed and without one is failed', async () => {
    const refused: Answer = { kind: 'error', status: 400, reason: 'http_status' };
    const gated = scriptedRun(dataverse(refused, { guestbookId: 458 }));
    await expect(loadMedslYear(gated.ctx, 2024, 'ZZ')).resolves.toEqual({
      status: 'needs_seed',
      datasetId: 'medsl-precinct-2024',
      detail: `guestbook;file=${FILE_NAME};doi=${DOI};url=${FILE_URL}`,
    });
    expect(gated.fetcher.requests.filter((request) => request.req.method === 'POST')).toEqual([]);
    const open = scriptedRun(dataverse(refused, { guestbookId: null }));
    await expect(loadMedslYear(open.ctx, 2024, 'ZZ')).resolves.toEqual({
      status: 'failed',
      datasetId: 'medsl-precinct-2024',
      detail: `http_status;file=${FILE_NAME};doi=${DOI};url=${FILE_URL}`,
    });
    const missing = scriptedRun(
      dataverse({ kind: 'error', status: 404, reason: 'http_status' }, { guestbookId: 458 }),
    );
    await expect(loadMedslYear(missing.ctx, 2024, 'ZZ')).resolves.toMatchObject({
      status: 'failed',
    });
  });

  it('a Dataverse year with no by-state release is not_found', async () => {
    const { ctx } = scriptedRun((url) =>
      url.startsWith('https://dataverse.harvard.edu/api/search')
        ? {
            kind: 'body',
            contentType: 'application/json',
            body: '{"status":"OK","data":{"items":[]}}',
          }
        : undefined,
    );
    await expect(loadMedslYear(ctx, 2018, 'NC')).resolves.toEqual({
      status: 'not_found',
      datasetId: 'medsl-precinct-2018',
      detail: 'no_dataset',
    });
  });
});

describe('file aliases', () => {
  const ALIAS_NAME = 'precinct-general-fixture.csv';
  const ALIAS_ID = 4343;

  /** A 2024 release whose ZZ file is named with no state token; `csv` answers its download. */
  function aliasedDataverse(csv: string) {
    const md5 = createHash('md5').update(csv).digest('hex');
    return (url: string): Answer | undefined => {
      if (url === DATAVERSE_SEARCH_URL) {
        return json({
          status: 'OK',
          data: { items: [{ name: TITLE_2024_RELEASE, global_id: DOI }] },
        });
      }
      if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${DOI}`) {
        return json({
          status: 'OK',
          data: {
            latestVersion: {
              releaseTime: '2026-05-01T14:12:59Z',
              versionNumber: 1,
              versionMinorNumber: 0,
              files: [
                { dataFile: { id: 1, filename: 'README.md' } },
                { dataFile: { id: 2, filename: '2024-wa-precinct-general.tab' } },
                { dataFile: { id: ALIAS_ID, filename: ALIAS_NAME, md5 } },
              ],
            },
          },
        });
      }
      if (url === `${DATAVERSE}/api/access/datafile/${String(ALIAS_ID)}`) {
        return { kind: 'body', contentType: 'text/csv', body: csv };
      }
      return undefined;
    };
  }
  const aliases = { 2024: { ZZ: ALIAS_NAME } };

  it('an alias picks an irregular file', () => {
    const release: DataverseDataset = {
      doi: DOI,
      title: TITLE_2024_RELEASE,
      releaseDate: '2026-05-01',
      version: '1.0',
      guestbook: false,
      files: [
        { id: 2, name: '2024-wa-precinct-general.tab', md5: null, originalName: null },
        { id: 3, name: 'cleaned_final_v3.csv', md5: null, originalName: null },
      ],
    };
    expect(pickDataverseFile([release], 2024, 'MD', CODES)).toEqual({
      notFound: `no_file:${DOI}`,
    });
    expect(
      pickDataverseFile([release], 2024, 'MD', CODES, { 2024: { MD: 'cleaned_final_v3.csv' } }),
    ).toMatchObject({ file: { name: 'cleaned_final_v3.csv' }, alias: true });
    // An alias of another year or state names nothing here.
    expect(
      pickDataverseFile([release], 2024, 'MD', CODES, { 2022: { MD: 'cleaned_final_v3.csv' } }),
    ).toEqual({ notFound: `no_file:${DOI}` });
    // A state the pick rules find never reads its alias.
    expect(
      pickDataverseFile([release], 2024, 'WA', CODES, { 2024: { WA: 'cleaned_final_v3.csv' } }),
    ).toMatchObject({ file: { name: '2024-wa-precinct-general.tab' } });
    expect(MEDSL_FILE_ALIASES).toEqual({});
  });

  it('an alias file whose rows all carry the state is read', async () => {
    const csv = (await readFile(join(FIXTURES, 'zz-medsl.fixtures.csv'), 'utf8'))
      .split('\n')
      .filter((line, i) => i === 0 || line === '' || line.split(',')[3] === 'ZZ')
      .join('\n');
    const { ctx } = scriptedRun(aliasedDataverse(csv));
    const year = await loadMedslYear(ctx, 2024, 'ZZ', aliases);
    expect(year).toMatchObject({ status: 'ok', datasetId: 'medsl-precinct-2024' });
    if (year.status !== 'ok') throw new Error('not ok');
    expect((await linesFrom(year))[0]).toBe(csv.split('\n')[0]);
    // Without the alias the same release has no ZZ file.
    const plain = scriptedRun(aliasedDataverse(csv));
    await expect(loadMedslYear(plain.ctx, 2024, 'ZZ')).resolves.toMatchObject({
      status: 'not_found',
      detail: `no_file:${DOI}`,
    });
  });

  it("an alias with another state's rows is refused", async () => {
    // The fixture file holds one row of another state.
    const csv = await readFile(join(FIXTURES, 'zz-medsl.fixtures.csv'), 'utf8');
    expect(csv.split('\n').some((line) => /^[^,]*,[^,]*,[^,]*,(?!ZZ,)[A-Z]{2},/.test(line))).toBe(
      true,
    );
    const { ctx } = scriptedRun(aliasedDataverse(csv));
    await expect(loadMedslYear(ctx, 2024, 'ZZ', aliases)).resolves.toEqual({
      status: 'not_found',
      datasetId: 'medsl-precinct-2024',
      detail: 'alias_other_state',
    });
  });
});

describe("New Mexico's files", () => {
  // The 2022 and 2024 runs failed with a ZodError on the unmapped file's `office` field, then text
  // of at most 400 characters: New Mexico writes its ballot questions' whole text as the office.
  it("New Mexico's rows parse", async () => {
    for (const [name, year] of [
      ['medsl-2022-nm-long-office-excerpt.csv', 2022],
      ['medsl-2024-nm-long-office-excerpt.csv', 2024],
    ] as const) {
      const body = Buffer.from((await readSavedSample(join(REPAIR_FIXTURES, name))).bytes).toString(
        'utf8',
      );
      const rows = await collect(body, 'NM', year);
      expect(rows).toHaveLength(20);
      const parsed = rows.flatMap((row) => ('skip' in row ? [] : [row]));
      expect(parsed).toHaveLength(20);
      expect(parsed.every((row) => row.office.length > 400 && row.statePo === 'NM')).toBe(true);
      for (const row of parsed) {
        expect(text(400).safeParse(row.office).success).toBe(false);
        const unmapped = UnmappedRowSchema.safeParse({
          source_key: `${String(row.year)}|${row.dataverse}|${row.office}|${row.district}|office_string`,
          year: row.year,
          dataverse: row.dataverse,
          office: row.office,
          district: row.district,
          reason: 'office_string',
          rows: 1,
        });
        expect(unmapped.success).toBe(true);
      }
    }
  });
});

// --- the by-state releases of 2018, 2020 and 2022 as Dataverse lists them ---

const HISTORY = join(import.meta.dirname, '__fixtures__', 'medsl-history');
const ALL_CODES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((row) => row.code));
const RELEASE_DOIS = {
  2018: 'doi:10.7910/DVN/NVQYMG',
  2020: 'doi:10.7910/DVN/NT66Z3',
  2022: 'doi:10.7910/DVN/UYQIEP',
} as const;

type SavedMetadata = {
  data: {
    guestbookId?: number | null;
    latestVersion: {
      releaseTime: string;
      versionNumber: number;
      versionMinorNumber: number;
      guestbookId?: number | null;
      files: {
        dataFile: { id: number; filename: string; originalFileName?: string; md5: string };
      }[];
    };
  };
};

async function savedText(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(HISTORY, name))).bytes).toString('utf8');
}

async function savedMetadata(year: keyof typeof RELEASE_DOIS): Promise<SavedMetadata> {
  return JSON.parse(await savedText(`dataverse-${String(year)}.json`)) as SavedMetadata;
}

/** The saved search's title of a DOI. */
async function savedTitle(doi: string): Promise<string> {
  const search = JSON.parse(await savedText('dataverse-search.json')) as {
    data: { items: { name: string; global_id: string }[] };
  };
  const item = search.data.items.find((entry) => entry.global_id === doi);
  if (item === undefined) throw new Error(`no search item ${doi}`);
  return item.name;
}

/** A saved release as the catalog reads it. */
async function savedRelease(year: keyof typeof RELEASE_DOIS): Promise<DataverseDataset> {
  const doi = RELEASE_DOIS[year];
  const meta = await savedMetadata(year);
  const version = meta.data.latestVersion;
  return {
    doi,
    title: await savedTitle(doi),
    releaseDate: version.releaseTime.slice(0, 10),
    version: `${String(version.versionNumber)}.${String(version.versionMinorNumber)}`,
    guestbook: (meta.data.guestbookId ?? null) !== null,
    files: version.files.map(({ dataFile }) => ({
      id: dataFile.id,
      name: dataFile.filename,
      originalName: dataFile.originalFileName ?? null,
      md5: dataFile.md5,
    })),
  };
}

/** The file 2022's release names for each state, as Dataverse lists it on 2026-12-14. */
const FILES_2022: Readonly<Record<string, string>> = {
  AL: 'al22_cleaned.tab',
  AK: 'ak22_cleaned.tab',
  AZ: '2022-az-local-precinct-general.tab',
  AR: '2022-ar-local-precinct-general.zip',
  CA: 'CA_2022_final.csv',
  CO: 'colorado_cleaned.tab',
  CT: 'ct22_cleaned.tab',
  DE: 'de22_cleaned.tab',
  DC: 'dc22_cleaned.tab',
  FL: 'fl22_cleaned.tab',
  GA: 'ga22_cleaned.tab',
  HI: 'HI-cleaned.tab',
  ID: '2022-id-local-precinct-general.tab',
  IL: 'il22_cleaned.csv',
  IN: '2022-in-local-precinct-general.tab',
  IA: 'IA_cleaned.tab',
  KS: 'ks22_cleaned.tab',
  KY: 'ky22_cleaned.tab',
  LA: 'louisiana_20240306.csv',
  ME: 'me_final.tab',
  MD: '2022-md-local-precinct-general.tab',
  MA: 'ma22_cleaned.tab',
  MI: '2022-mi-local-precinct-general.zip',
  MN: 'mn22_cleaned.tab',
  MS: 'ms_cleaned22.tab',
  MO: 'mo22_cleaned.tab',
  MT: 'mt22.tab',
  NE: 'ne22_cleaned.tab',
  NV: 'NV-cleaned-final.tab',
  NH: 'nh22_cleaned.tab',
  NJ: 'nj22_cleaned.tab',
  NM: 'nm22_cleaned.tab',
  NY: 'ny22_cleaned.tab',
  NC: 'NC-cleaned-final3.tab',
  ND: '2022-nd-local-precinct-general.tab',
  OH: 'oh22_cleaned.tab',
  OK: 'ok22_cleaned.tab',
  OR: 'or22_clean.tab',
  PA: 'pa22_cleaned.tab',
  RI: 'RI-cleaned.tab',
  SC: 'south_carolina_cleaned.tab',
  SD: 'sd22_cleaned.tab',
  TN: 'tn22_cleaned.tab',
  TX: 'TX-cleaned.tab',
  UT: 'UT-cleaned.tab',
  VT: 'vt22_cleaned.tab',
  VA: 'va22_cleaned.tab',
  WA: '2022-wa-local-precinct-general.tab',
  WV: 'wv_2022_cleaned.tab',
  WI: 'wi22_cleaned.tab',
  WY: 'WY-cleaned.tab',
};

describe('the saved by-state releases', () => {
  it('every state of 2022 takes its file whatever its name', async () => {
    const release = await savedRelease(2022);
    expect(byStateCoverage(release, ALL_CODES)?.size).toBe(51);
    expect(Object.keys(FILES_2022).sort()).toEqual([...ALL_CODES].sort());
    for (const [state, name] of Object.entries(FILES_2022)) {
      expect(pickDataverseFile([release], 2022, state, ALL_CODES), state).toMatchObject({
        dataset: { doi: RELEASE_DOIS[2022] },
        file: { name },
      });
    }
  });

  it('every state of 2018 and 2020 takes its precinct-general file', async () => {
    for (const year of [2018, 2020] as const) {
      const release = await savedRelease(year);
      expect(release.guestbook).toBe(true);
      expect(byStateCoverage(release, ALL_CODES)?.size).toBe(51);
      for (const state of ALL_CODES) {
        const picked = pickDataverseFile([release], year, state, ALL_CODES);
        if (!('file' in picked)) throw new Error(`${String(year)} ${state}: ${picked.notFound}`);
        // 2020 names Indiana's file with underscores and keeps a second, sorted copy for NC.
        expect(picked.file.name, `${String(year)} ${state}`).toMatch(
          new RegExp(
            `^${String(year)}[-_]${state.toLowerCase()}[-_]precinct[-_]general\\.(csv|tab)$`,
          ),
        );
      }
    }
  });
});

describe('a state named in its file name', () => {
  const release = (names: readonly string[]): DataverseDataset => ({
    doi: 'doi:10.7910/DVN/FIXTURE0',
    title: 'Precinct-Level Returns 2022 by Individual State',
    releaseDate: '2026-09-18',
    version: '5.0',
    guestbook: false,
    files: names.map((name, i) => ({ id: i + 1, name, md5: null, originalName: null })),
  });

  it('a spelled-out name of one or more words in any case is the state', () => {
    const dataset = release([
      'south_carolina_cleaned.tab',
      'louisiana_20240306.csv',
      'West-Virginia.csv',
      'virginia_cleaned.tab',
      'district_of_columbia.csv',
      'NEW YORK final.csv',
    ]);
    expect([...(byStateCoverage(dataset, ALL_CODES) ?? [])].sort()).toEqual([
      'DC',
      'LA',
      'NY',
      'SC',
      'VA',
      'WV',
    ]);
    expect(pickDataverseFile([dataset], 2022, 'WV', ALL_CODES)).toMatchObject({
      file: { name: 'West-Virginia.csv' },
    });
    expect(pickDataverseFile([dataset], 2022, 'VA', ALL_CODES)).toMatchObject({
      file: { name: 'virginia_cleaned.tab' },
    });
    expect(pickDataverseFile([dataset], 2022, 'NY', ALL_CODES)).toMatchObject({
      file: { name: 'NEW YORK final.csv' },
    });
    // A word that only starts a state's name, or a name run into another word, is no state.
    expect(
      byStateCoverage(release(['carolina_cleaned.csv', 'coloradocleaned.csv']), ALL_CODES),
    ).toBe(null);
  });

  it('a file naming two states disqualifies the release, the same state twice does not', () => {
    expect(byStateCoverage(release(['nc-virginia.csv']), ALL_CODES)).toBe(null);
    expect([...(byStateCoverage(release(['nc22-north_carolina.csv']), ALL_CODES) ?? [])]).toEqual([
      'NC',
    ]);
  });

  it('a local-named file is the state file only when the state has no other', () => {
    const dataset = release([
      '2022-wa-local-precinct-general.tab',
      '2022-nc-local-precinct-general.tab',
      'NC-cleaned-final3.tab',
      '2022-md-local.csv',
      '2022-md-local-precinct-general.zip',
    ]);
    expect(pickDataverseFile([dataset], 2022, 'WA', ALL_CODES)).toMatchObject({
      file: { name: '2022-wa-local-precinct-general.tab' },
    });
    expect(pickDataverseFile([dataset], 2022, 'NC', ALL_CODES)).toMatchObject({
      file: { name: 'NC-cleaned-final3.tab' },
    });
    expect(pickDataverseFile([dataset], 2022, 'MD', ALL_CODES)).toMatchObject({
      file: { name: '2022-md-local.csv' },
    });
  });
});

describe('loadMedslYear over the saved releases', () => {
  const RELEASE_TITLES = {
    2018: 'Precinct-Level Returns 2018 by Individual State',
    2022: 'Precinct-Level Returns 2022 by Individual State',
  } as const;

  /** A Dataverse holding one saved release; `file` answers every file request. */
  function savedDataverse(year: 2018 | 2022, meta: SavedMetadata, file: () => Answer) {
    const doi = RELEASE_DOIS[year];
    return (url: string): Answer | undefined => {
      if (url === DATAVERSE_SEARCH_URL) {
        return json({
          status: 'OK',
          data: { items: [{ name: RELEASE_TITLES[year], global_id: doi }] },
        });
      }
      if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${doi}`) {
        return json({ status: 'OK', ...meta });
      }
      return url.startsWith(`${DATAVERSE}/api/access/datafile/`) ? file() : undefined;
    };
  }

  it("2022's North Dakota file is its local-named table, read in its original format", async () => {
    const body = await savedText('medsl-2022-ut-local-excerpt.csv');
    const md5 = createHash('md5').update(body).digest('hex');
    const meta = await savedMetadata(2022);
    for (const { dataFile } of meta.data.latestVersion.files) {
      if (dataFile.filename === '2022-nd-local-precinct-general.tab') dataFile.md5 = md5;
    }
    const { ctx, fetcher, bucket } = scriptedRun(
      savedDataverse(2022, meta, () => ({ kind: 'body', contentType: 'text/csv', body })),
    );
    const year = await loadMedslYear(ctx, 2022, 'ND');
    expect(year).toMatchObject({
      status: 'ok',
      datasetId: 'medsl-precinct-2022',
      edition: '2026-09-18',
      sourceUrl: 'https://doi.org/10.7910/DVN/UYQIEP',
    });
    expect(
      fetcher.requests
        .filter((request) => request.mode === 'download')
        .map((request) => request.url),
    ).toEqual([`${DATAVERSE}/api/access/datafile/13996910?format=original`]);
    expect(
      await bucket.getBytes(
        'datasets/medsl-precinct-2022/2026-09-18/2022-nd-local-precinct-general.csv',
      ),
    ).not.toBeNull();
    if (year.status !== 'ok') throw new Error('not ok');
    expect(await linesFrom(year)).toHaveLength(43);
  });

  it('2018 is needs_seed behind the guestbook with no GitHub copy, naming the file, DOI, file id and copy', async () => {
    const meta = await savedMetadata(2018);
    const refused: Answer = { kind: 'error', status: 400, reason: 'http_status' };
    const { ctx, fetcher } = scriptedRun(savedDataverse(2018, meta, () => refused));
    const mirror = MEDSL_MIRRORS[2018];
    if (mirror === undefined) {
      throw new Error('2018 has a GitHub copy');
    }
    await expect(loadMedslYear(ctx, 2018, 'NC')).resolves.toEqual({
      status: 'needs_seed',
      datasetId: 'medsl-precinct-2018',
      detail: `guestbook;mirror_missing;file=2018-nc-precinct-general.csv;doi=doi:10.7910/DVN/NVQYMG;url=${DATAVERSE}/api/access/datafile/6692617;mirror=${mirrorUrl(mirror, 2018, 'NC')}`,
    });
    await expect(loadMedslYear(ctx, 2018, 'AK')).resolves.toEqual({
      status: 'needs_seed',
      datasetId: 'medsl-precinct-2018',
      detail: `guestbook;mirror_missing;file=2018-ak-precinct-general.csv;doi=doi:10.7910/DVN/NVQYMG;url=${DATAVERSE}/api/access/datafile/6692597?format=original;mirror=${mirrorUrl(mirror, 2018, 'AK')}`,
    });
    expect(fetcher.requests.filter((request) => request.req.method === 'POST')).toEqual([]);
  });
});

describe('stages and layouts the history files write', () => {
  it("Georgia's GEN RUNOFF is a runoff and any other stage is kept as written", async () => {
    expect(MEDSL_STAGE_ALIASES).toEqual({ 'GEN RUNOFF': 'RUNOFF' });
    expect(medslStage(' gen  runoff ')).toBe('RUNOFF');
    expect(medslStage('GEN RECOUNT')).toBe('GEN RECOUNT');
    const header = MEDSL_COLUMNS.join(',');
    const line = (stage: string) =>
      `2022,${stage},FALSE,ZZ,US SENATE,,Fixture Alpha,DEMOCRAT,FALSE,7,1,2022-12-06,SENATE`;
    const rows = (await collect(
      [header, line('GEN RUNOFF'), line('GEN'), line('GEN RECOUNT')].join('\n'),
      'ZZ',
      2022,
    )) as MedslRow[];
    expect(rows.map((row) => row.stage)).toEqual(['RUNOFF', 'GEN', 'GEN RECOUNT']);
  });

  it("a header with a leading unnamed index column and quoted values (Louisiana's 2022 layout) is read", async () => {
    const text = [
      '"","precinct","office","votes","candidate","magnitude","year","state","state_po","state_fips","state_ic","state_cen","dataverse","special","stage","county_name","county_fips","jurisdiction_name","jurisdiction_fips","date","party_simplified","party_detailed","mode","writein","readme_check","district"',
      '"1","01 01","US SENATE",40,"FIXTURE ALPHA",1,2022,"FIXTURE STATE","ZZ",99,99,99,"SENATE",FALSE,"GEN","FIXTURE",99001,"FIXTURE",99001,"2022-11-08","DEMOCRAT","DEMOCRAT","TOTAL",FALSE,FALSE,""',
      '"2","01 01","ALDERMAN, CITY OF FIXTURE",29,"FIXTURE ""BRAVO"" CHARLIE",1,2022,"FIXTURE STATE","ZZ",99,99,99,"",FALSE,"GEN","FIXTURE",99001,"FIXTURE",99001,"2022-11-08","OTHER","INDEPENDENT","TOTAL",FALSE,FALSE,"003"',
    ].join('\n');
    expect(looksLikeMedslFile(Buffer.from(text))).toBe(true);
    const rows = (await collect(text, 'ZZ', 2022)) as MedslRow[];
    expect(
      rows.map((row) => [row.office, row.candidate, row.votes, row.dataverse, row.district]),
    ).toEqual([
      ['US SENATE', 'FIXTURE ALPHA', 40, 'SENATE', ''],
      ['ALDERMAN, CITY OF FIXTURE', 'FIXTURE "BRAVO" CHARLIE', 29, '', '003'],
    ]);
    expect(rows[0]?.precinctKey).toBe('99001|99001|01 01');
  });
});

describe('Dataverse catalog bucket cache and outage fallback', () => {
  it('reuses a fresh cached catalog across runs without re-querying Dataverse', async () => {
    const body = await savedText('medsl-2022-ut-local-excerpt.csv');
    const md5 = createHash('md5').update(body).digest('hex');
    const meta = await savedMetadata(2022);
    for (const { dataFile } of meta.data.latestVersion.files) {
      if (dataFile.filename === '2022-nd-local-precinct-general.tab') dataFile.md5 = md5;
    }
    const doi = RELEASE_DOIS[2022];
    const first = scriptedRun((url) => {
      if (url === DATAVERSE_SEARCH_URL) {
        return json({
          status: 'OK',
          data: {
            items: [{ name: 'Precinct-Level Returns 2022 by Individual State', global_id: doi }],
          },
        });
      }
      if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${doi}`) {
        return json({ status: 'OK', ...meta });
      }
      return url.startsWith(`${DATAVERSE}/api/access/datafile/`)
        ? { kind: 'body', contentType: 'text/csv', body }
        : undefined;
    });
    expect((await loadMedslYear(first.ctx, 2022, 'ND')).status).toBe('ok');

    const second = scriptedRun(() => ({ kind: 'error', status: 504, reason: 'http_status' }));
    // Share the bucket state written by the first run into a fresh CI RunContext.
    const secondCtx = { ...second.ctx, bucket: first.bucket, isCi: true };
    const reused = await loadMedslYear(secondCtx, 2022, 'ND');
    expect(reused.status).toBe('ok');
    expect(second.fetcher.requests).toEqual([]);
  });

  it('falls back to a stale cached catalog when Dataverse returns 504', async () => {
    const body = await savedText('medsl-2022-ut-local-excerpt.csv');
    const md5 = createHash('md5').update(body).digest('hex');
    const meta = await savedMetadata(2022);
    for (const { dataFile } of meta.data.latestVersion.files) {
      if (dataFile.filename === '2022-nd-local-precinct-general.tab') dataFile.md5 = md5;
    }
    const doi = RELEASE_DOIS[2022];
    const first = scriptedRun((url) => {
      if (url === DATAVERSE_SEARCH_URL) {
        return json({
          status: 'OK',
          data: {
            items: [{ name: 'Precinct-Level Returns 2022 by Individual State', global_id: doi }],
          },
        });
      }
      if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${doi}`) {
        return json({ status: 'OK', ...meta });
      }
      return url.startsWith(`${DATAVERSE}/api/access/datafile/`)
        ? { kind: 'body', contentType: 'text/csv', body }
        : undefined;
    });
    expect((await loadMedslYear(first.ctx, 2022, 'ND')).status).toBe('ok');

    const stale = scriptedRun(() => ({ kind: 'error', status: 504, reason: 'http_status' }));
    const laterCtx = {
      ...stale.ctx,
      bucket: first.bucket,
      now: new Date(first.ctx.now.getTime() + 48 * 60 * 60 * 1000),
    };
    const recovered = await loadMedslYear(laterCtx, 2022, 'ND');
    expect(recovered.status).toBe('ok');
    expect(stale.fetcher.requests.map((r) => r.url)).toEqual([DATAVERSE_SEARCH_URL]);
  });

  it('falls back to an already-stored bucket edition when Dataverse is blocked and no catalog cache exists', async () => {
    const body = await savedText('medsl-2022-ut-local-excerpt.csv');
    const md5 = createHash('md5').update(body).digest('hex');
    const meta = await savedMetadata(2022);
    for (const { dataFile } of meta.data.latestVersion.files) {
      if (dataFile.filename === '2022-nd-local-precinct-general.tab') dataFile.md5 = md5;
    }
    const doi = RELEASE_DOIS[2022];
    const first = scriptedRun((url) => {
      if (url === DATAVERSE_SEARCH_URL) {
        return json({
          status: 'OK',
          data: {
            items: [{ name: 'Precinct-Level Returns 2022 by Individual State', global_id: doi }],
          },
        });
      }
      if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${doi}`) {
        return json({ status: 'OK', ...meta });
      }
      return url.startsWith(`${DATAVERSE}/api/access/datafile/`)
        ? { kind: 'body', contentType: 'text/csv', body }
        : undefined;
    });
    const initial = await loadMedslYear(first.ctx, 2022, 'ND');
    expect(initial.status).toBe('ok');
    // Remove the catalog cache so only the stored dataset edition remains in the bucket.
    await first.bucket.delete(['datasets/medsl-dataverse-catalog.json']);

    const blocked = scriptedRun(() => ({ kind: 'disallowed', reason: 'blocked_host' }));
    const blockedCtx = { ...blocked.ctx, bucket: first.bucket };
    const recovered = await loadMedslYear(blockedCtx, 2022, 'ND');
    expect(recovered.status).toBe('ok');
    if (recovered.status === 'ok' && initial.status === 'ok') {
      expect(recovered.edition).toBe(initial.edition);
      expect(recovered.datasetId).toBe('medsl-precinct-2022');
    }
  });

  it('discovers an unlisted stored file in the bucket when passing MEDSL header checks', async () => {
    const body = await savedText('medsl-2022-ut-local-excerpt.csv');
    const blocked = scriptedRun(() => ({ kind: 'disallowed', reason: 'blocked_host' }));
    const edition = '2026-09-18';
    const fileKey = bucketKeys.dataset(
      'medsl-precinct-2022',
      edition,
      '2022-ut-precinct-general.csv',
    );
    // Write only the raw file directly into the bucket without listing it in _edition.json or _files/.
    await blocked.bucket.putBytes(fileKey, Buffer.from(body, 'utf8'), 'text/csv');

    const recovered = await loadMedslYear(blocked.ctx, 2022, 'UT');
    expect(recovered.status).toBe('ok');
    if (recovered.status !== 'ok')
      throw new Error('expected unlisted stored file to be discovered');
    expect(recovered.edition).toBe(edition);
    expect(recovered.datasetId).toBe('medsl-precinct-2022');
    expect(await linesFrom(recovered)).toHaveLength(43);
    // The fallback also populates run provenance so datasetEntry works cleanly.
    expect(datasetEntry(blocked.ctx, 'medsl-precinct-2022', edition)).toMatchObject({
      edition,
    });
  });

  it('rejects an unlisted stored file that fails MEDSL header checks', async () => {
    const blocked = scriptedRun(() => ({ kind: 'disallowed', reason: 'blocked_host' }));
    const fileKey = bucketKeys.dataset(
      'medsl-precinct-2022',
      '2026-09-18',
      '2022-nc-precinct-general.csv',
    );
    await blocked.bucket.putBytes(
      fileKey,
      Buffer.from('<html><body>504 Gateway Timeout</body></html>', 'utf8'),
      'text/html',
    );

    const result = await loadMedslYear(blocked.ctx, 2022, 'NC');
    expect(result).toEqual({
      status: 'failed',
      datasetId: 'medsl-precinct-2022',
      detail: 'blocked_host',
    });
  });
});
