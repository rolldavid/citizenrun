import { Readable } from 'node:stream';
import { FieldMetaRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { CsvFormatError } from '../lib/csv.ts';
import { ACS_DIRECTORY } from './acs.ts';
import {
  DEMOGRAPHIC_TABLES,
  DemographicsFileError,
  DemographicsFormatError,
  demographicsIndex,
  districtDemographics,
  listDemographicFiles,
  loadDemographics,
  mergeDemographics,
  parsedDemographicsFile,
  pickTableFile,
  readDemographicTable,
  readParsedDemographics,
  scopeFips,
  writeParsedDemographics,
} from './acs-demographics.ts';
import type { DemographicTable, DemographicsRow, TableRow } from './acs-demographics.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import { s01Sample, scriptedFetcher, scriptedRun, testContext } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';

// The table files below are fixtures, not Census data. Their geographies use the state codes 98
// and 99, which no state has; the layout (GEO_ID, then an estimate and a margin column per cell,
// pipe-delimited) is the table-based Summary File's, as the saved B01001 sample shows.
const CELLS: Readonly<Record<DemographicTable, number>> = {
  b19013: 1,
  b15003: 25,
  b25003: 3,
  b03002: 21,
};

type FixtureLine = readonly [geoId: string, cells: Readonly<Record<number, string | number>>];

function fixtureFile(table: DemographicTable, lines: readonly FixtureLine[]): string {
  const upper = table.toUpperCase();
  const header = ['GEO_ID'];
  for (let n = 1; n <= CELLS[table]; n += 1) {
    const cell = String(n).padStart(3, '0');
    header.push(`${upper}_E${cell}`, `${upper}_M${cell}`);
  }
  const rows = lines.map(([geoId, cells]) => {
    const fields = [geoId];
    for (let n = 1; n <= CELLS[table]; n += 1) {
      // The margins are jam values in places, which the reader never looks at.
      fields.push(String(cells[n] ?? 0), n % 2 === 0 ? '-555555555' : '12');
    }
    return fields.join('|');
  });
  return `${[header.join('|'), ...rows].join('\n')}\n`;
}

const COUNTY = '0500000US99001';
const STATE = '0400000US99';
const SCHOOL = '9700000US9900030';
const OTHER_STATE = '0400000US98';
const DROPPED = ['1500000US990010001011', '04000A0US99', '5000000US9998'];

const B15003_COUNTY = {
  1: 1000,
  2: 10,
  16: 310,
  17: 200,
  18: 50,
  19: 40,
  20: 60,
  21: 80,
  22: 150,
  23: 70,
  24: 20,
  25: 10,
};

const FIXTURES: Readonly<Record<DemographicTable, string>> = {
  b19013: fixtureFile('b19013', [
    [OTHER_STATE, { 1: 81234 }],
    [STATE, { 1: 250001 }],
    [COUNTY, { 1: 67890 }],
    [SCHOOL, { 1: '-666666666' }],
    ...DROPPED.map((geo): FixtureLine => [geo, { 1: 1 }]),
  ]),
  b15003: fixtureFile('b15003', [
    [OTHER_STATE, { 1: 5 }],
    [STATE, { 1: 3000, 17: 900, 22: 400 }],
    [COUNTY, B15003_COUNTY],
    ...DROPPED.map((geo): FixtureLine => [geo, { 1: 1 }]),
  ]),
  b25003: fixtureFile('b25003', [
    [OTHER_STATE, { 1: 3, 2: 2, 3: 1 }],
    [STATE, { 1: 1200, 2: 700, 3: 500 }],
    [COUNTY, { 1: 400, 2: 250, 3: 150 }],
    [SCHOOL, { 1: 90, 2: 60, 3: 30 }],
  ]),
  b03002: fixtureFile('b03002', [
    [OTHER_STATE, { 1: 9 }],
    [STATE, { 1: 5000, 2: 4000, 3: 2500, 4: 900, 5: 50, 6: 300, 7: 10, 8: 40, 9: 200, 12: 1000 }],
    [COUNTY, { 1: 1500, 2: 1300, 3: 800, 4: 300, 5: 20, 6: 100, 7: 5, 8: 15, 9: 60, 12: 200 }],
  ]),
};

const fileName = (table: DemographicTable): string => `acsdt5y2024-${table}.dat`;
const fileUrl = (table: DemographicTable): string => `${ACS_DIRECTORY}${fileName(table)}`;

async function readTable(table: DemographicTable, text: string): Promise<TableRow[]> {
  const rows: TableRow[] = [];
  for await (const row of readDemographicTable(table, Readable.from([Buffer.from(text)]))) {
    rows.push(row);
  }
  return rows;
}

async function merged(fips: ReadonlySet<string> | null = null): Promise<DemographicsRow[]> {
  const tables = await Promise.all(
    DEMOGRAPHIC_TABLES.map((table) => readTable(table, FIXTURES[table])),
  );
  return mergeDemographics(tables, fips);
}

async function keysUnder(bucket: { list(prefix: string): AsyncIterable<{ key: string }> }) {
  const keys: string[] = [];
  for await (const { key } of bucket.list('datasets/acs5/2020-2024/')) keys.push(key);
  return keys;
}

const EMPTY_RACE = {
  race_total_count: null,
  hispanic_count: null,
  white_count: null,
  black_count: null,
  native_count: null,
  asian_count: null,
  pacific_count: null,
  other_race_count: null,
  multiracial_count: null,
};

function scriptFor(
  page: Uint8Array,
  answers: Partial<Record<DemographicTable, Answer>> = {},
): (url: string) => Answer | undefined {
  return (url) => {
    if (url === ACS_DIRECTORY) {
      return { kind: 'body', contentType: 'text/html;charset=ISO-8859-1', body: page };
    }
    for (const table of DEMOGRAPHIC_TABLES) {
      if (url === fileUrl(table)) {
        return answers[table] ?? { kind: 'body', contentType: '', body: FIXTURES[table] };
      }
    }
    return undefined;
  };
}

describe('acs-demographics', () => {
  it('listDemographicFiles picks the four tables, not their iterations, from the saved listing', async () => {
    const page = await s01Sample('acs/5YRData-index.html');
    const { ctx, fetcher } = scriptedRun(scriptFor(page));
    await expect(listDemographicFiles(ctx)).resolves.toEqual(
      DEMOGRAPHIC_TABLES.map((table) => ({ table, name: fileName(table), url: fileUrl(table) })),
    );
    expect(fetcher.requests).toHaveLength(1);
    expect(() =>
      pickTableFile(['acsdt5y2024-b19013a.dat', 'acsdt5y2024-b19013i.dat'], 'b19013'),
    ).toThrow(DemographicsFileError);
    expect(() => pickTableFile(['acsdt5y2024-b25003.dat', 'other_b25003.dat'], 'b25003')).toThrow(
      DemographicsFileError,
    );
    expect(pickTableFile(['acsdt5y2024-b03002.dat', 'acsdt5y2024-b03003.dat'], 'b03002')).toBe(
      'acsdt5y2024-b03002.dat',
    );
  });

  it('falls back to the recorded files when the listing is a rejection page, and leaves out a table with neither', async () => {
    const rejected = Buffer.from('<html><head><title>Request Rejected</title></head></html>');
    const { ctx, bucket } = scriptedRun((url) =>
      url === ACS_DIRECTORY
        ? { kind: 'body', contentType: 'text/html; charset=utf-8', body: rejected }
        : undefined,
    );
    const recorded = ['b19013', 'b15003', 'b25003'] as const;
    await bucket.putJson(
      bucketKeys.dataset('acs5', '2020-2024', EDITION_RECORD_FILE),
      {
        dataset: 'acs5',
        edition: '2020-2024',
        downloaded_on: '2026-12-01',
        source_url: ACS_DIRECTORY,
        seeded: false,
        files: ['acsdt5y2024-b01001.dat', 'acsdt5y2024-b19013a.dat', ...recorded.map(fileName)].map(
          (name) => ({
            name,
            url: `${ACS_DIRECTORY}${name}`,
            sha256: '0'.repeat(64),
            bytes: 10,
            etag: null,
            last_modified: null,
          }),
        ),
      },
      EditionRecordSchema,
    );
    await expect(listDemographicFiles(ctx)).resolves.toEqual(
      recorded.map((table) => ({ table, name: fileName(table), url: fileUrl(table) })),
    );
  });

  it('keeps only whole geographies of the kept summary levels', async () => {
    const rows = await readTable('b19013', FIXTURES.b19013);
    expect(rows.map((row) => [row.sumlev, row.geoid])).toEqual([
      ['040', '98'],
      ['040', '99'],
      ['050', '99001'],
      ['970', '9900030'],
    ]);
  });

  it('reads the hand-computed sums of educational attainment', async () => {
    const rows = await merged();
    const county = rows.find((row) => row.geo_id === COUNTY);
    // Fixture county 99001, B15003:
    //   E001 (25 and over)                       = 1000
    //   E017 to E025 (diploma, GED or more)      = 200 + 50 + 40 + 60 + 80 + 150 + 70 + 20 + 10 = 680
    //   E022 to E025 (bachelor's or more)        = 150 + 70 + 20 + 10 = 250
    //   E023 to E025 (graduate or professional)  = 70 + 20 + 10 = 100
    expect(county).toMatchObject({
      population_25_count: 1000,
      high_school_count: 680,
      bachelors_count: 250,
      graduate_count: 100,
    });
  });

  it('reads income in cents, with the top code, the bottom code and a jam value', async () => {
    const top = fixtureFile('b19013', [[COUNTY, { 1: 2499 }]]);
    const rows = await merged();
    const byGeo = new Map(rows.map((row) => [row.geo_id, row]));
    expect(byGeo.get(COUNTY)).toMatchObject({
      median_household_income_cents: 6_789_000,
      median_household_income_bound: 'exact',
    });
    // 250001 is the Census's code for "250,000+".
    expect(byGeo.get(STATE)).toMatchObject({
      median_household_income_cents: 25_000_000,
      median_household_income_bound: 'at_least',
    });
    // -666666666: the median could not be computed.
    expect(byGeo.get(SCHOOL)).toMatchObject({
      median_household_income_cents: null,
      median_household_income_bound: null,
    });
    // 2499 is the code for "2,500-".
    const bottom = await mergeDemographics([await readTable('b19013', top)]);
    expect(bottom[0]).toMatchObject({
      median_household_income_cents: 249_900,
      median_household_income_bound: 'at_most',
    });
  });

  it('joins the four tables by GEO_ID; a table without a row leaves its fields null', async () => {
    const rows = await merged();
    expect(rows.map((row) => row.geo_id)).toEqual([OTHER_STATE, STATE, COUNTY, SCHOOL]);
    const school = rows.find((row) => row.geo_id === SCHOOL);
    expect(school).toEqual({
      geo_id: SCHOOL,
      sumlev: '970',
      geoid: '9900030',
      median_household_income_cents: null,
      median_household_income_bound: null,
      population_25_count: null,
      high_school_count: null,
      bachelors_count: null,
      graduate_count: null,
      households_count: 90,
      owner_households_count: 60,
      renter_households_count: 30,
      ...EMPTY_RACE,
    });
    expect(rows.find((row) => row.geo_id === COUNTY)).toMatchObject({
      households_count: 400,
      owner_households_count: 250,
      renter_households_count: 150,
      race_total_count: 1500,
      hispanic_count: 200,
      white_count: 800,
      black_count: 300,
      native_count: 20,
      asian_count: 100,
      pacific_count: 5,
      other_race_count: 15,
      multiracial_count: 60,
    });
  });

  it('keeps only the states in scope', async () => {
    const rows = await merged(new Set(['98']));
    expect(rows.map((row) => row.geo_id)).toEqual([OTHER_STATE]);
    expect(scopeFips(['NC', 'DC'])).toEqual(new Set(['37', '11']));
    expect(scopeFips('all')).toBeNull();
  });

  it('a count that is not a count fails with its line number', async () => {
    const text = fixtureFile('b25003', [
      [STATE, { 1: 10, 2: 5, 3: 5 }],
      [COUNTY, { 1: 10, 2: '-666666666', 3: 5 }],
    ]);
    const error = await readTable('b25003', text).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DemographicsFormatError);
    expect((error as DemographicsFormatError).line).toBe(3);
    // A median is a number or a jam value, and nothing else.
    const blank = fixtureFile('b19013', [[COUNTY, { 1: '' }]]);
    await expect(readTable('b19013', blank)).rejects.toBeInstanceOf(DemographicsFormatError);
  });

  it('a header without an estimate column fails, and a short line fails with its line number', async () => {
    const missing = FIXTURES.b03002.replace('B03002_E012', 'B03002_X012');
    await expect(readTable('b03002', missing)).rejects.toBeInstanceOf(DemographicsFormatError);
    const lines = FIXTURES.b25003.split('\n');
    lines[2] = (lines[2] ?? '').slice(0, (lines[2] ?? '').lastIndexOf('|'));
    const error = await readTable('b25003', lines.join('\n')).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CsvFormatError);
    expect((error as CsvFormatError).line).toBe(3);
  });

  it('districtDemographics cites each table file and has no entry for a null value', async () => {
    const index = demographicsIndex(await merged(), '99');
    const checkedAt = '2026-12-14T00:00:00.000Z';
    const urls = Object.fromEntries(DEMOGRAPHIC_TABLES.map((t) => [t, fileUrl(t)]));
    const county = districtDemographics(index, '050', '99001', urls, checkedAt);
    expect(county?.values.median_household_income_cents).toBe(6_789_000);
    expect(county?.field_meta.median_household_income_cents).toEqual({
      source_url: fileUrl('b19013'),
      quote: `GEO_ID ${COUNTY}: B19013`,
      confidence: 'medium',
      checked_at: checkedAt,
    });
    expect(county?.field_meta.bachelors_count?.source_url).toBe(fileUrl('b15003'));
    expect(county?.field_meta.renter_households_count?.quote).toBe(`GEO_ID ${COUNTY}: B25003`);
    expect(county?.field_meta.hispanic_count?.source_url).toBe(fileUrl('b03002'));
    for (const meta of Object.values(county?.field_meta ?? {})) FieldMetaRowSchema.parse(meta);

    const school = districtDemographics(index, '970', '9900030', urls, checkedAt);
    expect(Object.keys(school?.field_meta ?? {}).sort()).toEqual([
      'households_count',
      'owner_households_count',
      'renter_households_count',
    ]);
    // A layer with no ACS level, a geography with no profile, and another state's row.
    expect(districtDemographics(index, null, '99001', urls, checkedAt)).toBeNull();
    expect(districtDemographics(index, '050', '99003', urls, checkedAt)).toBeNull();
    expect(districtDemographics(index, '040', '98', urls, checkedAt)).toBeNull();

    // A table that was not read leaves its values null, with no entry, even when the row has them.
    const withoutRace = Object.fromEntries(
      Object.entries(urls).filter(([table]) => table !== 'b03002'),
    );
    const partial = districtDemographics(index, '050', '99001', withoutRace, checkedAt);
    expect(partial?.values).toMatchObject(EMPTY_RACE);
    expect(partial?.field_meta.hispanic_count).toBeUndefined();
    expect(partial?.values.households_count).toBe(400);
  });

  it('the profiles round-trip through the parsed file', async () => {
    const rows = await merged();
    const { ctx } = scriptedRun(() => undefined);
    const file = parsedDemographicsFile([{ name: 'a.dat', sha256: '1'.repeat(64) }]);
    expect(file).toMatch(/^demographics-[0-9a-f]{16}\.ndjson\.gz$/);
    await expect(writeParsedDemographics(ctx, file, rows)).resolves.toMatchObject({ rows: 4 });
    const back: DemographicsRow[] = [];
    for await (const row of readParsedDemographics(ctx, file)) back.push(row);
    expect(back).toEqual(rows);
    expect(parsedDemographicsFile([{ name: 'a.dat', sha256: '2'.repeat(64) }])).not.toBe(file);
  });

  it('loadDemographics stores the four files, writes the national profiles and returns the scope', async () => {
    const page = await s01Sample('acs/5YRData-index.html');
    const script = scriptFor(page);
    const { ctx, bucket, fetcher } = scriptedRun(script);
    const load = await loadDemographics(ctx, 'all');
    expect(load.needsSeed).toEqual([]);
    expect(load.fileUrls).toEqual(
      Object.fromEntries(DEMOGRAPHIC_TABLES.map((t) => [t, fileUrl(t)])),
    );
    expect(load.rows.map((row) => row.geo_id)).toEqual([OTHER_STATE, STATE, COUNTY, SCHOOL]);
    for (const table of DEMOGRAPHIC_TABLES) {
      expect(
        await bucket.getBytes(bucketKeys.dataset('acs5', '2020-2024', fileName(table))),
      ).not.toBeNull();
    }
    expect(
      fetcher.requests.filter((request) => request.mode === 'download').map((r) => r.url),
    ).toEqual(DEMOGRAPHIC_TABLES.map(fileUrl));
    const parsed = (await keysUnder(bucket)).filter((key) => key.includes('/demographics-'));
    expect(parsed).toHaveLength(1);

    // A later run of one state reads the parsed file of the same four files.
    const file = parsed[0]?.slice(parsed[0].lastIndexOf('/') + 1) ?? '';
    const marked = load.rows.map((row) =>
      row.geo_id === COUNTY ? { ...row, households_count: 401 } : row,
    );
    await writeParsedDemographics(ctx, file, marked);
    const again = await loadDemographics(testContext(bucket, scriptedFetcher(bucket, script)), [
      'NC',
    ]);
    expect(again.rows).toEqual([]);
    const fixtureScope = await loadDemographics(
      testContext(bucket, scriptedFetcher(bucket, script)),
      'all',
    );
    expect(fixtureScope.rows.find((row) => row.geo_id === COUNTY)?.households_count).toBe(401);
  });

  it('a table behind an error page is reported, leaves its fields null and writes no parsed file', async () => {
    const page = await s01Sample('acs/5YRData-index.html');
    const { ctx, bucket } = scriptedRun(
      scriptFor(page, {
        b15003: { kind: 'body', contentType: 'text/html', body: '<html>Please accept</html>' },
      }),
    );
    const load = await loadDemographics(ctx, 'all');
    expect(load.needsSeed).toEqual(['b15003']);
    expect(load.fileUrls.b15003).toBeUndefined();
    expect(load.rows.find((row) => row.geo_id === COUNTY)).toMatchObject({
      population_25_count: null,
      bachelors_count: null,
      households_count: 400,
    });
    expect((await keysUnder(bucket)).some((key) => key.includes('/demographics-'))).toBe(false);
  });
});
