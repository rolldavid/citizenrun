// ACS 5-year 2020-2024 demographic profiles from the table-based Summary File (D-312): median
// household income (B19013), educational attainment (B15003), housing tenure (B25003) and race
// and ethnicity (B03002) per geography, at the summary levels the B01001 reader keeps.
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { assertNever } from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readDelimited } from '../lib/csv.ts';
import type { RunContext } from '../lib/runner.ts';
import { stateByCode } from '../lib/states.ts';
import { ACS_DATASET, ACS_DIRECTORY, ACS_EDITION, ACS_SUMMARY_LEVELS } from './acs.ts';
import {
  DatasetUnavailableError,
  DirectoryPageError,
  fetchDirectoryLinks,
  openDatasetFile,
  readDatasetRows,
  readEditionRecord,
  requireDatasetFile,
  writeDatasetRows,
} from './dataset.ts';

export const SOURCE_IDS = ['acs5'] as const;

/** The year the 2020-2024 estimates describe; incomes are in 2024 inflation-adjusted dollars. */
export const DEMOGRAPHICS_YEAR = 2024;

export const DEMOGRAPHIC_TABLES = ['b19013', 'b15003', 'b25003', 'b03002'] as const;
export type DemographicTable = (typeof DEMOGRAPHIC_TABLES)[number];

/** The largest of the four national files is about 90 MB; the B01001 reader's limit is kept. */
const DEMOGRAPHICS_MAX_BYTES = 500_000_000;

/** The parsed profiles, named by a digest of the four source files so a new file is re-read. */
const PARSED_PREFIX = 'demographics-';
const PARSED_SUFFIX = '.ndjson.gz';

/** A directory with no file of a table, or with more than one. */
export class DemographicsFileError extends Error {
  override readonly name = 'DemographicsFileError';
}

/** A table file whose header lacks a column, or a kept row whose estimate cannot be read. */
export class DemographicsFormatError extends Error {
  override readonly name = 'DemographicsFormatError';
  readonly table: DemographicTable;
  readonly line: number;

  constructor(table: DemographicTable, line: number, detail: string) {
    super(`${table.toUpperCase()} line ${String(line)}: ${detail}`);
    this.table = table;
    this.line = line;
  }
}

/** How a median relates to its value: the Census writes 250001 for "250,000+" and 2499 for "2,500-". */
export type IncomeBound = 'exact' | 'at_least' | 'at_most';

/**
 * One geography's profile. A table the geography has no row in leaves its fields null; a median
 * the Census could not compute (a negative jam value) is null.
 */
export type DemographicsRow = {
  geo_id: string;
  sumlev: string;
  geoid: string;
  /** B19013_E001 in cents; at a top or bottom code the code's bound, with `median_household_income_bound`. */
  median_household_income_cents: number | null;
  median_household_income_bound: IncomeBound | null;
  /** B15003: persons 25 and over (E001); a high school diploma, GED or more (E017 to E025). */
  population_25_count: number | null;
  high_school_count: number | null;
  /** A bachelor's degree or more (E022 to E025); a master's, professional or doctoral degree (E023 to E025). */
  bachelors_count: number | null;
  graduate_count: number | null;
  /** B25003: occupied housing units (E001), owner occupied (E002), renter occupied (E003). */
  households_count: number | null;
  owner_households_count: number | null;
  renter_households_count: number | null;
  /** B03002: total (E001), Hispanic or Latino of any race (E012), and the not Hispanic groups E003 to E009. */
  race_total_count: number | null;
  hispanic_count: number | null;
  white_count: number | null;
  black_count: number | null;
  native_count: number | null;
  asian_count: number | null;
  pacific_count: number | null;
  other_race_count: number | null;
  multiracial_count: number | null;
};

const count = z.int().min(0).nullable();

export const DemographicsRowSchema = z.strictObject({
  geo_id: z.string().min(1).max(60),
  sumlev: z.string().regex(/^\d{3}$/),
  geoid: z.string().regex(/^\d{1,40}$/),
  median_household_income_cents: count,
  median_household_income_bound: z.enum(['exact', 'at_least', 'at_most']).nullable(),
  population_25_count: count,
  high_school_count: count,
  bachelors_count: count,
  graduate_count: count,
  households_count: count,
  owner_households_count: count,
  renter_households_count: count,
  race_total_count: count,
  hispanic_count: count,
  white_count: count,
  black_count: count,
  native_count: count,
  asian_count: count,
  pacific_count: count,
  other_race_count: count,
  multiracial_count: count,
}) satisfies z.ZodType<DemographicsRow>;

/** The value fields of a profile, by the table they come from. */
export const TABLE_FIELDS = {
  b19013: ['median_household_income_cents', 'median_household_income_bound'],
  b15003: ['population_25_count', 'high_school_count', 'bachelors_count', 'graduate_count'],
  b25003: ['households_count', 'owner_households_count', 'renter_households_count'],
  b03002: [
    'race_total_count',
    'hispanic_count',
    'white_count',
    'black_count',
    'native_count',
    'asian_count',
    'pacific_count',
    'other_race_count',
    'multiracial_count',
  ],
} as const satisfies Record<DemographicTable, readonly (keyof DemographicsRow)[]>;

type ValueField = (typeof TABLE_FIELDS)[DemographicTable][number];

const tableFile = (table: DemographicTable): RegExp => new RegExp(`(^|[-_])${table}\\.dat$`, 'i');

/** The file of one table the directory page lists: the table itself, not its iterations A to I. */
export function pickTableFile(names: readonly string[], table: DemographicTable): string {
  const pattern = tableFile(table);
  const found = names.filter((name) => pattern.test(name));
  if (found.length !== 1 || found[0] === undefined) {
    throw new DemographicsFileError(
      `the ACS directory lists ${String(found.length)} ${table.toUpperCase()} files, not one`,
    );
  }
  return found[0];
}

export type TableFile = {
  readonly table: DemographicTable;
  readonly name: string;
  readonly url: string;
};

/**
 * Fetches the 5YRData directory page once and picks the four table files. When the page cannot be
 * read or does not list a table's single file (the host has answered a rejection page), the file
 * the edition record already lists is used for that table, so its own address is still asked for
 * with a conditional request. A table with neither is left out and logged.
 */
export async function listDemographicFiles(ctx: RunContext): Promise<readonly TableFile[]> {
  let names: readonly string[] | null = null;
  try {
    names = await fetchDirectoryLinks(ctx, ACS_DIRECTORY);
  } catch (error) {
    if (!(error instanceof DirectoryPageError)) throw error;
  }
  let recorded: readonly { name: string; url: string | null }[] | null = null;
  const out: TableFile[] = [];
  for (const table of DEMOGRAPHIC_TABLES) {
    if (names !== null) {
      try {
        const name = pickTableFile(names, table);
        out.push({ table, name, url: `${ACS_DIRECTORY}${name}` });
        continue;
      } catch (error) {
        if (!(error instanceof DemographicsFileError)) throw error;
      }
    }
    recorded ??= (await readEditionRecord(ctx, ACS_DATASET, ACS_EDITION))?.files ?? [];
    const pattern = tableFile(table);
    const listed = recorded.filter((file) => pattern.test(file.name));
    const known = listed.length === 1 ? listed[0] : undefined;
    if (known === undefined) {
      ctx.log.warn('acs_demographics.file_unlisted', { table });
      continue;
    }
    ctx.log.warn('acs_demographics.listing_unread', { table, file: known.name });
    out.push({ table, name: known.name, url: known.url ?? `${ACS_DIRECTORY}${known.name}` });
  }
  return out;
}

/** Downloads (or confirms) one table file into `datasets/acs5/2020-2024/`; returns its key. */
export function ensureTableFile(ctx: RunContext, file: TableFile): Promise<string> {
  return requireDatasetFile(ctx, {
    dataset: ACS_DATASET,
    edition: ACS_EDITION,
    url: file.url,
    file: file.name,
    sourceUrl: ACS_DIRECTORY,
    maxBytes: DEMOGRAPHICS_MAX_BYTES,
    // The host sends the .dat files with no Content-Type.
    expectContentType: /^$|^(application\/octet-stream|text\/plain)\b/i,
  });
}

/** The cells each table is read for. */
const TABLE_CELLS: Readonly<Record<DemographicTable, readonly number[]>> = {
  b19013: [1],
  b15003: [1, 17, 18, 19, 20, 21, 22, 23, 24, 25],
  b25003: [1, 2, 3],
  b03002: [1, 3, 4, 5, 6, 7, 8, 9, 12],
};

const estimate = (table: DemographicTable, n: number): string =>
  `${table.toUpperCase()}_E${String(n).padStart(3, '0')}`;

/** The geographic component of a GEO_ID: `00` is the whole geography; others are its parts. */
const WHOLE_GEOGRAPHY = /^\d{3}0000US\d+$/;
/** The Census's annotation values in an estimate cell (-666666666 and the other jam values). */
const JAM = /^-\d{9}$/;
const INCOME_TOP_CODE = 250_001;
const INCOME_BOTTOM_CODE = 2_499;

/** One kept row of one table: its geography and its cells, null where the estimate is a jam value. */
export type TableRow = {
  readonly table: DemographicTable;
  readonly geo_id: string;
  readonly sumlev: string;
  readonly geoid: string;
  readonly cells: ReadonlyMap<number, number | null>;
};

/**
 * Streams the kept rows of one table file. Only whole geographies (component `00`) of
 * ACS_SUMMARY_LEVELS are kept. A short or long line fails with its line number (CsvFormatError).
 * A median (B19013) may be a jam value, read as null; a count of the other tables that is not a
 * count, and any other estimate that is not a number, throws DemographicsFormatError.
 */
export async function* readDemographicTable(
  table: DemographicTable,
  body: Readable,
): AsyncIterable<TableRow> {
  const cells = TABLE_CELLS[table];
  let geoIndex = -1;
  let indexes: number[] = [];
  let headed = false;
  for await (const { line, record } of readDelimited(body, {
    delimiter: '|',
    header: true,
    encoding: 'utf8',
  })) {
    if (!headed) {
      const at = (name: string): number => {
        const index = record.indexOf(name);
        if (index === -1) {
          throw new DemographicsFormatError(table, line, `the header has no ${name} column`);
        }
        return index;
      };
      geoIndex = at('GEO_ID');
      indexes = cells.map((n) => at(estimate(table, n)));
      headed = true;
      continue;
    }
    const geoId = record[geoIndex] ?? '';
    if (!WHOLE_GEOGRAPHY.test(geoId)) continue;
    const sumlev = geoId.slice(0, 3);
    if (!ACS_SUMMARY_LEVELS.has(sumlev)) continue;
    const values = new Map<number, number | null>();
    indexes.forEach((index, i) => {
      const n = cells[i] ?? 0;
      const raw = record[index] ?? '';
      if (/^\d+$/.test(raw)) {
        values.set(n, Number.parseInt(raw, 10));
      } else if (table === 'b19013' && JAM.test(raw)) {
        values.set(n, null);
      } else {
        throw new DemographicsFormatError(table, line, `${estimate(table, n)} is not a count`);
      }
    });
    yield {
      table,
      geo_id: geoId,
      sumlev,
      geoid: geoId.slice(geoId.indexOf('US') + 2),
      cells: values,
    };
  }
}

function emptyRow(geoId: string, sumlev: string, geoid: string): DemographicsRow {
  return { geo_id: geoId, sumlev, geoid, ...emptyValues() };
}

function emptyValues(): DemographicsValues {
  return {
    median_household_income_cents: null,
    median_household_income_bound: null,
    population_25_count: null,
    high_school_count: null,
    bachelors_count: null,
    graduate_count: null,
    households_count: null,
    owner_households_count: null,
    renter_households_count: null,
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
}

function valuesOf(row: DemographicsRow): DemographicsValues {
  return {
    median_household_income_cents: row.median_household_income_cents,
    median_household_income_bound: row.median_household_income_bound,
    population_25_count: row.population_25_count,
    high_school_count: row.high_school_count,
    bachelors_count: row.bachelors_count,
    graduate_count: row.graduate_count,
    households_count: row.households_count,
    owner_households_count: row.owner_households_count,
    renter_households_count: row.renter_households_count,
    race_total_count: row.race_total_count,
    hispanic_count: row.hispanic_count,
    white_count: row.white_count,
    black_count: row.black_count,
    native_count: row.native_count,
    asian_count: row.asian_count,
    pacific_count: row.pacific_count,
    other_race_count: row.other_race_count,
    multiracial_count: row.multiracial_count,
  };
}

function sum(cells: ReadonlyMap<number, number | null>, from: number, to: number): number | null {
  let total = 0;
  for (let n = from; n <= to; n += 1) {
    const value = cells.get(n);
    if (value === null || value === undefined) return null;
    total += value;
  }
  return total;
}

const cell = (cells: ReadonlyMap<number, number | null>, n: number): number | null =>
  cells.get(n) ?? null;

/** Sets the fields one table row gives. */
export function applyTableRow(row: DemographicsRow, table: TableRow): void {
  const { cells } = table;
  switch (table.table) {
    case 'b19013': {
      const median = cell(cells, 1);
      if (median === null) {
        row.median_household_income_cents = null;
        row.median_household_income_bound = null;
      } else if (median >= INCOME_TOP_CODE) {
        row.median_household_income_cents = (INCOME_TOP_CODE - 1) * 100;
        row.median_household_income_bound = 'at_least';
      } else if (median <= INCOME_BOTTOM_CODE) {
        row.median_household_income_cents = INCOME_BOTTOM_CODE * 100;
        row.median_household_income_bound = 'at_most';
      } else {
        row.median_household_income_cents = median * 100;
        row.median_household_income_bound = 'exact';
      }
      return;
    }
    case 'b15003':
      row.population_25_count = cell(cells, 1);
      row.high_school_count = sum(cells, 17, 25);
      row.bachelors_count = sum(cells, 22, 25);
      row.graduate_count = sum(cells, 23, 25);
      return;
    case 'b25003':
      row.households_count = cell(cells, 1);
      row.owner_households_count = cell(cells, 2);
      row.renter_households_count = cell(cells, 3);
      return;
    case 'b03002':
      row.race_total_count = cell(cells, 1);
      row.hispanic_count = cell(cells, 12);
      row.white_count = cell(cells, 3);
      row.black_count = cell(cells, 4);
      row.native_count = cell(cells, 5);
      row.asian_count = cell(cells, 6);
      row.pacific_count = cell(cells, 7);
      row.other_race_count = cell(cells, 8);
      row.multiracial_count = cell(cells, 9);
      return;
    default:
      return assertNever(table.table);
  }
}

/** The state FIPS codes of a `--state` scope; null for `all`. */
export function scopeFips(states: readonly string[] | 'all'): ReadonlySet<string> | null {
  return states === 'all' ? null : new Set(states.map((code) => stateByCode(code).fips));
}

const inScope = (geoid: string, fips: ReadonlySet<string> | null): boolean =>
  fips === null || fips.has(geoid.slice(0, 2));

/**
 * Joins the rows of the four tables by GEO_ID into one profile per geography, in GEO_ID order,
 * keeping only the geographies of the states in scope (a GEOID begins with its state's FIPS code).
 */
export async function mergeDemographics(
  tables: Iterable<AsyncIterable<TableRow> | Iterable<TableRow>>,
  fips: ReadonlySet<string> | null = null,
): Promise<DemographicsRow[]> {
  const byGeo = new Map<string, DemographicsRow>();
  for (const rows of tables) {
    for await (const tableRow of rows) {
      if (!inScope(tableRow.geoid, fips)) continue;
      let row = byGeo.get(tableRow.geo_id);
      if (row === undefined) {
        row = emptyRow(tableRow.geo_id, tableRow.sumlev, tableRow.geoid);
        byGeo.set(tableRow.geo_id, row);
      }
      applyTableRow(row, tableRow);
    }
  }
  return [...byGeo.values()].sort((a, b) =>
    a.geo_id < b.geo_id ? -1 : a.geo_id > b.geo_id ? 1 : 0,
  );
}

/** The parsed file's name for a set of source files: a digest of their names and SHA-256s. */
export function parsedDemographicsFile(
  files: readonly { readonly name: string; readonly sha256: string }[],
): string {
  const hash = createHash('sha256');
  for (const file of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    hash.update(`${file.name}\n${file.sha256}\n`);
  }
  return `${PARSED_PREFIX}${hash.digest('hex').slice(0, 16)}${PARSED_SUFFIX}`;
}

/** Writes profiles as `datasets/acs5/2020-2024/<file>`. */
export function writeParsedDemographics(
  ctx: RunContext,
  file: string,
  rows: AsyncIterable<DemographicsRow> | Iterable<DemographicsRow>,
): Promise<{ key: string; rows: number; sha256: string }> {
  return writeDatasetRows(ctx, { dataset: ACS_DATASET, edition: ACS_EDITION, file }, rows);
}

/** Reads `datasets/acs5/2020-2024/<file>`. */
export function readParsedDemographics(
  ctx: RunContext,
  file: string,
): AsyncIterable<DemographicsRow> {
  return readDatasetRows(
    ctx,
    { dataset: ACS_DATASET, edition: ACS_EDITION, file },
    DemographicsRowSchema,
  );
}

export type DemographicsLoad = {
  /** The profiles of the states in scope; empty when no table could be read. */
  readonly rows: readonly DemographicsRow[];
  /** The address of each table file read; a table that could not be read is absent. */
  readonly fileUrls: Readonly<Partial<Record<DemographicTable, string>>>;
  /** Tables that met a terms gate or an error page with no earlier copy (OI-local-fetches). */
  readonly needsSeed: readonly DemographicTable[];
};

/**
 * Makes sure the four national table files are stored, then reads them once (or the parsed file
 * of the same four files) and returns the profiles of the states in scope. A table that is
 * unavailable leaves its fields null in every profile and is reported in `needsSeed` when it
 * met a terms gate; any other failure of a table is logged and the table is left out.
 */
export async function loadDemographics(
  ctx: RunContext,
  states: readonly string[] | 'all',
): Promise<DemographicsLoad> {
  const fips = scopeFips(states);
  const listed = await listDemographicFiles(ctx);
  const ready: { file: TableFile; key: string }[] = [];
  const needsSeed: DemographicTable[] = [];
  for (const file of listed) {
    try {
      ready.push({ file, key: await ensureTableFile(ctx, file) });
    } catch (error) {
      if (!(error instanceof DatasetUnavailableError)) throw error;
      if (error.reason === 'needs_seed') needsSeed.push(file.table);
      ctx.log.warn('acs_demographics.table_unavailable', {
        table: file.table,
        reason: error.reason,
      });
    }
  }
  const fileUrls: Partial<Record<DemographicTable, string>> = {};
  for (const { file } of ready) fileUrls[file.table] = file.url;
  if (ready.length === 0) return { rows: [], fileUrls, needsSeed };

  const record = await readEditionRecord(ctx, ACS_DATASET, ACS_EDITION);
  const stored: { name: string; sha256: string }[] = [];
  for (const { file } of ready) {
    const entry = record?.files.find((listed) => listed.name === file.name);
    if (entry !== undefined) stored.push(entry);
  }
  // Only a profile file read from all four tables is kept for later runs.
  const parsed =
    ready.length === DEMOGRAPHIC_TABLES.length && stored.length === ready.length
      ? parsedDemographicsFile(stored)
      : null;

  if (
    parsed !== null &&
    (await ctx.bucket.head(bucketKeys.dataset(ACS_DATASET, ACS_EDITION, parsed))) !== null
  ) {
    const rows: DemographicsRow[] = [];
    for await (const row of readParsedDemographics(ctx, parsed)) {
      if (inScope(row.geoid, fips)) rows.push(row);
    }
    return { rows, fileUrls, needsSeed };
  }

  const opened: AsyncIterable<TableRow>[] = [];
  for (const { file, key } of ready) {
    opened.push(readDemographicTable(file.table, await openDatasetFile(ctx, key)));
  }
  // The national profiles are written whole, so a later run of other states reads the parsed file.
  const national = await mergeDemographics(opened, null);
  if (parsed !== null) await writeParsedDemographics(ctx, parsed, national);
  return { rows: national.filter((row) => inScope(row.geoid, fips)), fileUrls, needsSeed };
}

export type DemographicsIndex = ReadonlyMap<string, DemographicsRow>;

const indexKey = (sumlev: string, geoid: string): string => `${sumlev}:${geoid}`;

/** The profiles of one state (GEOIDs that begin with its FIPS code), by summary level and GEOID. */
export function demographicsIndex(
  rows: Iterable<DemographicsRow>,
  stateFips: string,
): DemographicsIndex {
  const out = new Map<string, DemographicsRow>();
  for (const row of rows) {
    if (row.geoid.startsWith(stateFips)) out.set(indexKey(row.sumlev, row.geoid), row);
  }
  return out;
}

export type DemographicsValues = Omit<DemographicsRow, 'geo_id' | 'sumlev' | 'geoid'>;

/** The fields that carry a field_meta entry: every value field but the median's bound. */
type SourcedField = Exclude<ValueField, 'median_household_income_bound'>;

/** A district's profile: the value fields with one field_meta entry for each that is not null. */
export type DistrictDemographics = {
  readonly values: Readonly<DemographicsValues>;
  readonly field_meta: Readonly<Partial<Record<SourcedField, FieldMetaRow>>>;
};

/**
 * The profile of a feature at an ACS summary level (the `ACS_LEVEL` of its layer), or null when
 * the level is null or the geography has no profile. Each value cites the table file it was read
 * from; a value whose table was not read is null and has no entry.
 */
export function districtDemographics(
  index: DemographicsIndex,
  sumlev: string | null,
  geoid: string,
  fileUrls: Readonly<Partial<Record<DemographicTable, string>>>,
  checkedAt: string,
): DistrictDemographics | null {
  if (sumlev === null) return null;
  const row = index.get(indexKey(sumlev, geoid));
  if (row === undefined) return null;
  const values = valuesOf(row);
  const fieldMeta: Partial<Record<SourcedField, FieldMetaRow>> = {};
  for (const table of DEMOGRAPHIC_TABLES) {
    const url = fileUrls[table];
    const meta: FieldMetaRow | null =
      url === undefined
        ? null
        : {
            source_url: url,
            quote: `GEO_ID ${row.geo_id}: ${table.toUpperCase()}`,
            confidence: 'medium',
            checked_at: checkedAt,
          };
    for (const field of TABLE_FIELDS[table]) {
      if (meta === null) {
        values[field] = null;
      } else if (field !== 'median_household_income_bound' && values[field] !== null) {
        fieldMeta[field] = meta;
      }
    }
  }
  return { values, field_meta: fieldMeta };
}
