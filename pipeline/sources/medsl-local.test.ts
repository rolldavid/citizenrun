import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseSync } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../testing/saved-sample.ts';
import { MEDSL_LOCAL_COLUMNS, SOURCE_IDS, readMedslLocalRows } from './medsl-local.ts';
import type { MedslLocalRow } from './medsl-local.ts';
import { MedslHeaderError, SOURCE_IDS as MEDSL_SOURCE_IDS } from './medsl.ts';
import type { MedslSkip } from './medsl.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'medsl-local');
const VA = 'medsl-2024-va-local-excerpt.csv';
const AZ = 'medsl-2024-az-local-excerpt.csv';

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
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

async function collect(text: string, state: string): Promise<(MedslLocalRow | MedslSkip)[]> {
  const out: (MedslLocalRow | MedslSkip)[] = [];
  for await (const item of readMedslLocalRows(linesOf(text), state)) {
    out.push(item);
  }
  return out;
}

function rowsOnly(items: readonly (MedslLocalRow | MedslSkip)[]): MedslLocalRow[] {
  return items.filter((item): item is MedslLocalRow => !('skip' in item));
}

/** The `dataverse` column of every data line. */
function dataverses(text: string): string[] {
  const records: Record<string, string>[] = parseSync(text, { columns: true });
  return records.map((record) => record['dataverse'] ?? '');
}

describe('MEDSL LOCAL rows', () => {
  it('the two saved excerpts match their sidecars and hold rows of several dataverses', async () => {
    for (const name of [VA, AZ]) {
      const kinds = new Set(dataverses(await sample(name)));
      expect(kinds.has('LOCAL')).toBe(true);
      expect(kinds.size).toBeGreaterThan(1);
    }
  });

  it('only LOCAL rows are yielded', async () => {
    const va = await sample(VA);
    const az = await sample(AZ);
    expect(new Set(dataverses(va))).toEqual(new Set(['LOCAL', 'HOUSE', 'PRESIDENT', 'SENATE']));
    expect(new Set(dataverses(az))).toEqual(new Set(['LOCAL', 'STATE']));
    const vaRows = await collect(va, 'VA');
    const azRows = await collect(az, 'AZ');
    // Hand-counted: 31 of the Virginia excerpt's 61 rows and 51 of the Arizona excerpt's 66.
    expect(vaRows).toHaveLength(31);
    expect(azRows).toHaveLength(51);
    for (const row of rowsOnly([...vaRows, ...azRows])) {
      expect(row.dataverse).toBe('LOCAL');
    }
    expect(rowsOnly(vaRows)).toHaveLength(31);
    expect(rowsOnly(azRows)).toHaveLength(51);
    const offices = new Set(rowsOnly([...vaRows, ...azRows]).map((row) => row.office));
    for (const office of ['US SENATE', 'US HOUSE', 'US PRESIDENT', 'CORPORATION COMMISSIONER']) {
      expect(offices.has(office)).toBe(false);
    }
  });

  it('the place columns are read', async () => {
    const rows = rowsOnly(await collect(await sample(VA), 'VA'));
    const ward = rows.find(
      (row) =>
        row.office === 'VIRGINIA BEACH CITY COUNCIL MEMBER' && row.candidate === 'L G SHAW III',
    );
    expect(ward).toMatchObject({
      countyFips: '51810',
      countyName: 'VIRGINIA BEACH CITY',
      jurisdictionFips: '51810',
      jurisdictionName: 'VIRGINIA BEACH CITY',
      district: '005',
      magnitude: 1,
      votes: 790,
      special: false,
      writein: false,
      stage: 'GEN',
      date: '2024-11-05',
      year: 2024,
      statePo: 'VA',
      mode: 'TOTAL',
    });
    // An at-large seat names its city in the district column; a mayor's is blank.
    const atLarge = rows.filter((row) => row.office === 'MARTINSVILLE CITY COUNCIL MEMBER');
    expect(atLarge).toHaveLength(6);
    expect(new Set(atLarge.map((row) => `${row.district}|${String(row.magnitude)}`))).toEqual(
      new Set(['MARTINSVILLE CITY|3']),
    );
    expect(rows.find((row) => row.office === 'MANASSAS PARK CITY MAYOR')?.district).toBe('');
    // A school board of the same office string in a ward and at large.
    const board = rows.filter((row) => row.office === 'SCHOOL BOARD MEMBER');
    expect(new Set(board.map((row) => row.district))).toEqual(
      new Set(['005', 'VIRGINIA BEACH CITY']),
    );
  });

  it('a zero fraction is accepted', async () => {
    const rows = rowsOnly(await collect(await sample(AZ), 'AZ'));
    const board = rows.filter((row) => row.office === 'BOARD MEMBER - KAYENTA USD #27');
    // The file writes `1595.0` and a magnitude of `3.0`.
    expect(board.find((row) => row.candidate === 'KURT CLAW')).toMatchObject({
      votes: 1595,
      magnitude: 3,
      countyFips: '04017',
      jurisdictionFips: '04017',
      district: '',
    });
    // The under-vote and write-in total lines stay rows here; the aggregation decides their role.
    expect(board.map((row) => row.candidate)).toEqual(
      expect.arrayContaining(['UNDERVOTES', 'OVERVOTES', 'WRITE-IN']),
    );
    expect(board.find((row) => row.candidate === 'WRITE-IN')).toMatchObject({
      writein: true,
      votes: 42,
    });
    const edited = (await sample(AZ)).replace(',1595.0,', ',198.0,');
    const changed = rowsOnly(await collect(edited, 'AZ')).find(
      (row) => row.candidate === 'KURT CLAW',
    );
    expect(changed?.votes).toBe(198);
  });

  it('a value that breaks a rule is a skip and another state is other_state', async () => {
    const va = await sample(VA);
    const bad = va.replace(',790,', ',7.5,');
    const items = await collect(bad, 'VA');
    expect(items.filter((item) => 'skip' in item)).toEqual([{ skip: 'bad_votes' }]);
    expect(
      (await collect(va, 'NC')).every((item) => 'skip' in item && item.skip === 'other_state'),
    ).toBe(true);
  });

  it('a missing place column fails the file', async () => {
    const text = await readFile(join(DIR, 'zz-missing-column.csv'), 'utf8');
    const error = await collect(text, 'ZZ').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MedslHeaderError);
    expect((error as MedslHeaderError).missing).toEqual(['jurisdiction_fips']);
    expect((error as Error).message).toContain('jurisdiction_fips');
  });

  it('reads the same datasets and the place columns it names', () => {
    expect(SOURCE_IDS).toEqual(MEDSL_SOURCE_IDS);
    expect(MEDSL_LOCAL_COLUMNS).toEqual([
      'county_fips',
      'county_name',
      'jurisdiction_fips',
      'jurisdiction_name',
    ]);
  });

  it('a short county code is zero-padded and a town code keeps ten digits', async () => {
    const header =
      'year,stage,special,state_po,office,district,candidate,party_simplified,writein,votes,magnitude,date,dataverse,county_fips,county_name,jurisdiction_fips,jurisdiction_name';
    const line = (county: string, place: string) =>
      `2024,GEN,FALSE,ZZ,FIXTURE BOARD,,Fixture Alpha,NONPARTISAN,FALSE,5,1,2024-11-05,LOCAL,${county},FIXTURE COUNTY,${place},FIXTURE TOWN`;
    const rows = rowsOnly(
      await collect(
        [header, line('9001', '900112345'), line('', '9001.0'), line('x', '')].join('\n'),
        'ZZ',
      ),
    );
    expect(rows.map((row) => [row.countyFips, row.jurisdictionFips])).toEqual([
      ['09001', '0900112345'],
      [null, '09001'],
      [null, null],
    ]);
  });
});
