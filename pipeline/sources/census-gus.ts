// The Census Government Units Listing, 2026 edition (D-310): four tabs read with their headers
// checked, codes padded, and the unit office address columns dropped at parse.
import type { Readable } from 'node:stream';
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  buildContactPoint,
  canonicalHttpsUrl,
  hasPublicBuildingBeforeStreet,
  isElectedRecipientTitle,
  isPoBoxAddress,
  isWithheldContactRole,
  privateOrCampaignProblem,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';
import type { RunContext } from '../lib/runner.ts';
import { readXlsxSheets } from '../lib/xlsx.ts';
import type { XlsxValue } from '../lib/xlsx.ts';
import { openZipEntry } from '../lib/zip.ts';
import {
  datasetTempFile,
  ensureDatasetFile,
  readDatasetRows,
  writeDatasetRows,
} from './dataset.ts';
import type { DatasetFileResult } from './dataset.ts';

export const SOURCE_IDS = ['census-gus'] as const;

export const LISTING_DATASET = 'census-gus';
export const LISTING_EDITION = '2026';
export const LISTING_URL =
  'https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip';
export const LISTING_ZIP = 'gov_units_2026.zip';
export const LISTING_FILE = 'Govt_Units_2026_Final.xlsx';
export const PARSED_LISTING_FILE = 'parsed.ndjson.gz';

export type ListingTab =
  'General Purpose' | 'Special District' | 'School District' | 'DEP School Dist';
export const LISTING_TABS: readonly ListingTab[] = [
  'General Purpose',
  'Special District',
  'School District',
  'DEP School Dist',
];
/** The listing's fifth tab, which is not loaded (D-310). */
export const PENSION_TAB = 'Public Pension Sys';

/** Each tab's header row, in the order the 2026 file holds it. */
export const LISTING_HEADERS: Readonly<Record<ListingTab, readonly string[]>> = Object.freeze({
  'General Purpose': [
    'CENSUS_ID_PID6',
    'UNIT_NAME',
    'UNIT_TYPE',
    'TITLE',
    'ADDRESS1',
    'ADDRESS2',
    'CITY',
    'STATE',
    'ZIP',
    'ZIP4',
    'WEB_ADDRESS',
    'POLITICAL_CODE_DESCRIPTION',
    'POPULATION',
    'POPULATION_SOURCE_YEAR',
    'FIPS_STATE',
    'FIPS_COUNTY',
    'FIPS_PLACE',
    'COUNTY_AREA_NAME',
    'ACTIVE',
  ],
  'Special District': [
    'CENSUS_ID_PID6',
    'UNIT_NAME',
    'UNIT_TYPE',
    'FUNCTION_NAME',
    'TITLE',
    'ADDRESS1',
    'ADDRESS2',
    'CITY',
    'STATE',
    'ZIP',
    'ZIP4',
    'WEB_ADDRESS',
    'FIPS_STATE',
    'FIPS_COUNTY',
    'COUNTY_AREA_NAME',
    'ACTIVE',
  ],
  'School District': [
    'CENSUS_ID_PID6',
    'UNIT_NAME',
    'UNIT_TYPE',
    'TITLE',
    'ADDRESS1',
    'ADDRESS2',
    'CITY',
    'STATE',
    'ZIP',
    'ZIP4',
    'WEB_ADDRESS',
    'SCHOOL_ENROLLMENT',
    'ENROLLMENT_YEAR',
    'SCHOOL_LEVEL_DESCRIPTION',
    'FIPS_STATE',
    'FIPS_COUNTY',
    'COUNTY_AREA_NAME',
    'ACTIVE',
  ],
  'DEP School Dist': [
    'CENSUS_ID_PID6',
    'UNIT_NAME',
    'UNIT_TYPE',
    'TITLE',
    'ADDRESS1',
    'ADDRESS2',
    'CITY',
    'STATE',
    'ZIP',
    'ZIP4',
    'WEB_ADDRESS',
    'SCHOOL_ENROLLMENT',
    'ENROLLMENT_YEAR',
    'SCHOOL_LEVEL_DESCRIPTION',
    'FIPS_STATE',
    'FIPS_COUNTY',
    'COUNTY_AREA_NAME',
    'ACTIVE',
    'PARENT_CENSUS_ID_PID6',
    'PARENT_UNIT_NAME',
  ],
});

const digits = (width: number) => z.string().regex(new RegExp(`^\\d{${String(width)}}$`));
const optionalText = z.string().min(1).max(500).nullable();
const count = z.int().min(0).nullable();
const year = z.int().min(1900).max(2100).nullable();

export const ParsedListingRowSchema = z.strictObject({
  tab: z.enum(['General Purpose', 'Special District', 'School District', 'DEP School Dist']),
  pid6: digits(6),
  unit_name: z.string().min(1).max(500),
  unit_type: optionalText,
  title: optionalText,
  city: optionalText,
  state: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  zip: digits(5).nullable(),
  web_address: z.string().min(1).max(2000).nullable(),
  political_code_description: optionalText,
  population: count,
  population_source_year: year,
  fips_state: digits(2),
  fips_county: digits(3).nullable(),
  fips_place: digits(5).nullable(),
  county_area_name: optionalText,
  active: z.boolean(),
  function_name: optionalText,
  school_enrollment: count,
  enrollment_year: year,
  school_level_description: optionalText,
  parent_pid6: digits(6).nullable(),
  parent_unit_name: optionalText,
});
export type ParsedListingRow = z.infer<typeof ParsedListingRowSchema>;

/** A tab whose header row is not the expected one, or a tab the workbook lacks. */
export class ListingHeaderError extends Error {
  override readonly name = 'ListingHeaderError';
  readonly tab: string;
  readonly column: string | null;

  constructor(tab: string, column: string | null, detail: string) {
    super(`listing tab "${tab}": ${detail}`);
    this.tab = tab;
    this.column = column;
  }
}

/** A data row with a value that cannot be read: names the tab, the row number and the column. */
export class ListingRowError extends Error {
  override readonly name = 'ListingRowError';

  constructor(tab: string, rowNumber: number, column: string) {
    super(`listing tab "${tab}" row ${String(rowNumber)}: unreadable ${column}`);
  }
}

function isListingTab(sheet: string): sheet is ListingTab {
  return (LISTING_TABS as readonly string[]).includes(sheet);
}

function trimTrailingNulls(values: readonly XlsxValue[]): readonly XlsxValue[] {
  let end = values.length;
  while (end > 0 && (values[end - 1] === null || values[end - 1] === '')) {
    end -= 1;
  }
  return values.slice(0, end);
}

function checkHeader(tab: ListingTab, values: readonly XlsxValue[]): void {
  const expected = LISTING_HEADERS[tab];
  const found = trimTrailingNulls(values).map((value) =>
    typeof value === 'string' ? value.trim() : value,
  );
  const width = Math.max(expected.length, found.length);
  for (let i = 0; i < width; i += 1) {
    if (found[i] !== expected[i]) {
      const column = expected[i] ?? String(found[i]);
      throw new ListingHeaderError(
        tab,
        column,
        `header column ${String(i + 1)} is ${JSON.stringify(found[i] ?? null)}, expected ${JSON.stringify(expected[i] ?? null)}`,
      );
    }
  }
}

type Cells = {
  readonly tab: ListingTab;
  readonly rowNumber: number;
  get(column: string): XlsxValue;
};

/** A cell as text: trimmed, with an empty string read as null. */
function text(cells: Cells, column: string): string | null {
  const value = cells.get(column);
  if (value === null) return null;
  const out = String(value).trim();
  return out === '' ? null : out;
}

/** A fixed-width code: a numeric cell loses its leading zeros, so every code is padded. */
function code(cells: Cells, column: string, width: number): string | null {
  const value = cells.get(column);
  if (value === null) return null;
  const raw =
    typeof value === 'number'
      ? Number.isInteger(value)
        ? String(value)
        : ''
      : String(value).trim();
  if (raw === '') {
    if (typeof value === 'number') throw new ListingRowError(cells.tab, cells.rowNumber, column);
    return null;
  }
  if (!/^\d+$/.test(raw) || raw.length > width) {
    throw new ListingRowError(cells.tab, cells.rowNumber, column);
  }
  return raw.padStart(width, '0');
}

function requiredCode(cells: Cells, column: string, width: number): string {
  const value = code(cells, column, width);
  if (value === null) throw new ListingRowError(cells.tab, cells.rowNumber, column);
  return value;
}

/** A whole number, written with or without thousands separators. */
function wholeNumber(cells: Cells, column: string): number | null {
  const value = cells.get(column);
  if (value === null) return null;
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value >= 0) return value;
    throw new ListingRowError(cells.tab, cells.rowNumber, column);
  }
  const raw = String(value).trim();
  if (raw === '') return null;
  if (!/^(\d{1,3}(,\d{3})+|\d+)$/.test(raw)) {
    throw new ListingRowError(cells.tab, cells.rowNumber, column);
  }
  return Number.parseInt(raw.replaceAll(',', ''), 10);
}

function state(cells: Cells): string | null {
  const value = text(cells, 'STATE');
  if (value === null) return null;
  if (!/^[A-Z]{2}$/.test(value)) throw new ListingRowError(cells.tab, cells.rowNumber, 'STATE');
  return value;
}

function active(cells: Cells): boolean {
  const value = text(cells, 'ACTIVE');
  if (value === 'Y') return true;
  if (value === 'N') return false;
  throw new ListingRowError(cells.tab, cells.rowNumber, 'ACTIVE');
}

function parseRow(cells: Cells): ParsedListingRow {
  const unitName = text(cells, 'UNIT_NAME');
  if (unitName === null) throw new ListingRowError(cells.tab, cells.rowNumber, 'UNIT_NAME');
  return {
    tab: cells.tab,
    pid6: requiredCode(cells, 'CENSUS_ID_PID6', 6),
    unit_name: unitName,
    unit_type: text(cells, 'UNIT_TYPE'),
    title: text(cells, 'TITLE'),
    city: text(cells, 'CITY'),
    state: state(cells),
    zip: code(cells, 'ZIP', 5),
    web_address: text(cells, 'WEB_ADDRESS'),
    political_code_description: text(cells, 'POLITICAL_CODE_DESCRIPTION'),
    population: wholeNumber(cells, 'POPULATION'),
    population_source_year: wholeNumber(cells, 'POPULATION_SOURCE_YEAR'),
    fips_state: requiredCode(cells, 'FIPS_STATE', 2),
    fips_county: code(cells, 'FIPS_COUNTY', 3),
    fips_place: code(cells, 'FIPS_PLACE', 5),
    county_area_name: text(cells, 'COUNTY_AREA_NAME'),
    active: active(cells),
    function_name: text(cells, 'FUNCTION_NAME'),
    school_enrollment: wholeNumber(cells, 'SCHOOL_ENROLLMENT'),
    enrollment_year: wholeNumber(cells, 'ENROLLMENT_YEAR'),
    school_level_description: text(cells, 'SCHOOL_LEVEL_DESCRIPTION'),
    parent_pid6: code(cells, 'PARENT_CENSUS_ID_PID6', 6),
    parent_unit_name: text(cells, 'PARENT_UNIT_NAME'),
  };
}

/**
 * Streams the listing workbook's units. The Public Pension Sys tab is skipped; each of the four
 * tabs must open with its header row exactly (ListingHeaderError names the tab and the first
 * column that differs), and a tab the file lacks throws the same error once the file is read.
 * The columns ADDRESS1, ADDRESS2 and ZIP4 are never read.
 */
export async function* readListing(xlsx: Readable): AsyncIterable<ParsedListingRow> {
  const headed = new Set<ListingTab>();
  for await (const row of readXlsxSheets(xlsx, {})) {
    if (!isListingTab(row.sheet)) {
      continue;
    }
    const tab = row.sheet;
    if (!headed.has(tab)) {
      checkHeader(tab, row.values);
      headed.add(tab);
      continue;
    }
    if (trimTrailingNulls(row.values).length === 0) {
      continue;
    }
    const header = LISTING_HEADERS[tab];
    const values = row.values;
    yield parseRow({
      tab,
      rowNumber: row.rowNumber,
      get(column) {
        const index = header.indexOf(column);
        return index === -1 ? null : (values[index] ?? null);
      },
    });
  }
  for (const tab of LISTING_TABS) {
    if (!headed.has(tab)) {
      throw new ListingHeaderError(tab, null, 'the tab is missing from the workbook');
    }
  }
}

export type ListingDownload =
  | { key: string; fromCache: boolean; openWorkbook(): Promise<Readable> }
  | { needsSeed: true }
  | { failed: string };

/** The workbook inside the listing zip at `zipKey`; its temporary copy is removed when it closes. */
export async function openListingWorkbook(ctx: RunContext, zipKey: string): Promise<Readable> {
  const temp = await datasetTempFile(ctx, zipKey, '.zip');
  try {
    const entry = await openZipEntry(temp.path, LISTING_FILE);
    entry.once('close', () => {
      void temp.remove();
    });
    return entry;
  } catch (error) {
    await temp.remove();
    throw error;
  }
}

/** Downloads (or confirms) the listing zip; on success the workbook opens from the stored zip. */
export async function downloadListing(ctx: RunContext): Promise<ListingDownload> {
  const result: DatasetFileResult = await ensureDatasetFile(ctx, {
    dataset: LISTING_DATASET,
    edition: LISTING_EDITION,
    url: LISTING_URL,
    file: LISTING_ZIP,
    expectContentType: /^application\/(zip|x-zip-compressed|octet-stream)\b/i,
  });
  if (!('key' in result)) {
    return result;
  }
  const { key } = result;
  return { key, fromCache: result.fromCache, openWorkbook: () => openListingWorkbook(ctx, key) };
}

/** Writes the parsed rows as `datasets/census-gus/2026/parsed.ndjson.gz`. */
export async function writeParsedListing(
  ctx: RunContext,
  rows: AsyncIterable<ParsedListingRow> | Iterable<ParsedListingRow>,
): Promise<{ key: string; rows: number; sha256: string }> {
  return writeDatasetRows(
    ctx,
    { dataset: LISTING_DATASET, edition: LISTING_EDITION, file: PARSED_LISTING_FILE },
    rows,
  );
}

/** Reads an edition's parsed rows (the previous edition's when this year's header check failed). */
export function readParsedListing(
  ctx: RunContext,
  edition: string,
): AsyncIterable<ParsedListingRow> {
  return readDatasetRows(
    ctx,
    { dataset: LISTING_DATASET, edition, file: PARSED_LISTING_FILE },
    ParsedListingRowSchema,
  );
}

/** Raw postal-address row read by the opt-in Census GUS address extractor (`ZIP4` is never read). */
export const CensusGusRawAddressRowSchema = z.strictObject({
  tab: z.enum(['General Purpose', 'Special District', 'School District', 'DEP School Dist']),
  pid6: digits(6),
  unit_name: z.string().min(1).max(500),
  title: optionalText,
  address1: optionalText,
  address2: optionalText,
  city: optionalText,
  state: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  zip: digits(5).nullable(),
  web_address: z.string().min(1).max(2000).nullable(),
  active: z.boolean(),
});
export type CensusGusRawAddressRow = z.infer<typeof CensusGusRawAddressRowSchema>;

/** Minimum number of distinct units sharing a street before labelling it "mailing address, care of". */
export const CENSUS_CARE_OF_MIN_SHARED = 8;
/** Lower and upper bounds of a small shared street cluster held when addressed to an elected title. */
export const CENSUS_SMALL_SHARED_MIN = 2;
export const CENSUS_SMALL_SHARED_MAX = 4;

const CARE_OF_OR_ATTN = /^(?:c\/o|care\s+of|attn:?|attention:?)\b/i;

function parseAddressRow(cells: Cells): CensusGusRawAddressRow {
  const unitName = text(cells, 'UNIT_NAME');
  if (unitName === null) throw new ListingRowError(cells.tab, cells.rowNumber, 'UNIT_NAME');
  return {
    tab: cells.tab,
    pid6: requiredCode(cells, 'CENSUS_ID_PID6', 6),
    unit_name: unitName,
    title: text(cells, 'TITLE'),
    address1: text(cells, 'ADDRESS1'),
    address2: text(cells, 'ADDRESS2'),
    city: text(cells, 'CITY'),
    state: state(cells),
    zip: code(cells, 'ZIP', 5),
    web_address: text(cells, 'WEB_ADDRESS'),
    active: active(cells),
  };
}

/**
 * Opt-in workbook stream that reads `ADDRESS1`, `ADDRESS2`, `CITY`, `STATE`, `ZIP`, `TITLE`, and
 * `WEB_ADDRESS` from the four Census listing tabs (skipping the pension tab and never reading
 * `ZIP4`). Leaves `readListing` and `ParsedListingRowSchema` untouched.
 */
export async function* readListingAddressRows(
  xlsx: Readable,
): AsyncIterable<CensusGusRawAddressRow> {
  const headed = new Set<ListingTab>();
  for await (const row of readXlsxSheets(xlsx, {})) {
    if (!isListingTab(row.sheet)) {
      continue;
    }
    const tab = row.sheet;
    if (!headed.has(tab)) {
      checkHeader(tab, row.values);
      headed.add(tab);
      continue;
    }
    if (trimTrailingNulls(row.values).length === 0) {
      continue;
    }
    const header = LISTING_HEADERS[tab];
    const values = row.values;
    yield parseAddressRow({
      tab,
      rowNumber: row.rowNumber,
      get(column) {
        const index = header.indexOf(column);
        return index === -1 ? null : (values[index] ?? null);
      },
    });
  }
  for (const tab of LISTING_TABS) {
    if (!headed.has(tab)) {
      throw new ListingHeaderError(tab, null, 'the tab is missing from the workbook');
    }
  }
}

function normaliseStreetKey(
  address1: string | null,
  address2: string | null,
  city: string,
  st: string,
  zip: string,
): string {
  const parts = [address1, address2]
    .filter((line): line is string => line !== null && line.trim() !== '')
    .map((line) => line.trim());
  const nonCareOf = parts.filter((line) => !CARE_OF_OR_ATTN.test(line));
  const street = (nonCareOf.length > 0 ? nonCareOf : parts)
    .join(' ')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const normCity = city
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${street}|${normCity}|${st.toUpperCase()}|${zip}`;
}

function formatPostalAddress(
  addressLines: readonly string[],
  city: string,
  st: string,
  zip: string,
): string {
  return `${addressLines.join(', ')}, ${city}, ${st} ${zip}`;
}

export type CensusGusAddressOptions = {
  /** ISO date (`YYYY-MM-DD`) stamped on emitted contact points. */
  readonly checkedAt: string;
  /** Optional set of Census PID6s known to have an official website outside the listing's column. */
  readonly knownSitePid6s?: ReadonlySet<string>;
  /** Override source URL (defaults to `LISTING_URL`). */
  readonly sourceUrl?: string;
};

/**
 * Extracts official unit postal addresses from Census GUS rows aligned with schema revision 35:
 *
 * 1. Emits P.O. Box mailing addresses cleanly (never requiring a public building).
 * 2. Refuses EVERY street address shared by 2 or more units (potential manager/home clusters).
 * 3. Refuses street addresses on units with no official website addressed to an elected title.
 * 4. Refuses street addresses that neither sit on a public street nor name a public building
 *    directly before the street (preserving line breaks in the quote).
 * 5. Refuses rows addressed to withheld judicial/prosecutorial roles and never emits `held` rows.
 */
export function extractCensusGusAddresses(
  rows: Iterable<CensusGusRawAddressRow>,
  options: CensusGusAddressOptions,
): readonly ContactPoint[] {
  if (!IsoDateSchema.safeParse(options.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }
  const sourceUrl = canonicalHttpsUrl(options.sourceUrl ?? LISTING_URL);
  if (sourceUrl === null || !SafeUrlSchema.safeParse(sourceUrl).success) {
    throw new RangeError('sourceUrl must be a safe https URL');
  }

  type Prepared = {
    readonly row: CensusGusRawAddressRow;
    readonly addressLines: readonly string[];
    readonly city: string;
    readonly state: string;
    readonly zip: string;
    readonly isPoBox: boolean;
    readonly streetKey: string | null;
  };

  const prepared: Prepared[] = [];
  const streetUnits = new Map<string, Set<string>>();

  for (const row of rows) {
    if (!row.active) continue;
    const addressLines = [row.address1, row.address2]
      .filter((line): line is string => line !== null && line.trim() !== '')
      .map((line) => line.trim());
    if (addressLines.length === 0 || row.city === null || row.state === null || row.zip === null) {
      continue;
    }
    const poBox = isPoBoxAddress(addressLines.join(' '));
    const streetKey = poBox
      ? null
      : normaliseStreetKey(row.address1, row.address2, row.city, row.state, row.zip);
    if (streetKey !== null) {
      let pids = streetUnits.get(streetKey);
      if (pids === undefined) {
        pids = new Set<string>();
        streetUnits.set(streetKey, pids);
      }
      pids.add(row.pid6);
    }
    prepared.push({
      row,
      addressLines,
      city: row.city.trim(),
      state: row.state,
      zip: row.zip,
      isPoBox: poBox,
      streetKey,
    });
  }

  const out: ContactPoint[] = [];
  for (const item of prepared) {
    const { row } = item;
    if (isWithheldContactRole(row.title, row.unit_name)) continue;

    const formatted = formatPostalAddress(item.addressLines, item.city, item.state, item.zip);
    const quote =
      item.addressLines.length > 1
        ? `${item.addressLines.join('\n')}, ${item.city}, ${item.state} ${item.zip}`
        : formatted;
    if (privateOrCampaignProblem(quote, row.unit_name) !== null) continue;

    const hasOfficialSite =
      (row.web_address !== null && row.web_address.trim() !== '') ||
      (options.knownSitePid6s?.has(row.pid6) ?? false);
    const electedTitle = isElectedRecipientTitle(row.title);
    const shareCount = item.streetKey === null ? 0 : (streetUnits.get(item.streetKey)?.size ?? 0);

    if (!item.isPoBox) {
      // Every street shared by two or more units is refused.
      if (shareCount >= 2) continue;
      // Refuse street addresses on unlisted units addressed to an elected title.
      if (electedTitle && !hasOfficialSite) continue;
      // Street addresses from a government directory require a public street or public building
      // directly before the street (separated by a comma or newline).
      const streetPart =
        item.addressLines.length > 1
          ? `${item.addressLines.at(-1) ?? ''}, ${item.city}, ${item.state} ${item.zip}`
          : formatted;
      if (!hasPublicBuildingBeforeStreet(quote, streetPart, 'government')) continue;
    }

    out.push(
      buildContactPoint({
        owner_kind: 'unit',
        owner_key: `census:${row.pid6}`,
        official_role: null,
        kind: 'postal_address',
        value: formatted,
        label: 'mailing address',
        source_id: LISTING_DATASET,
        source_url: sourceUrl,
        quote,
        checked_at: options.checkedAt,
        confirmation: 'single_source',
        agreeing_sources: [LISTING_DATASET],
        recipient_title: null,
      }),
    );
  }

  return out;
}

/** Convenience helper that reads a Census GUS workbook stream and extracts unit postal addresses. */
export async function extractCensusGusAddressesFromWorkbook(
  xlsx: Readable,
  options: CensusGusAddressOptions,
): Promise<readonly ContactPoint[]> {
  const rows: CensusGusRawAddressRow[] = [];
  for await (const row of readListingAddressRows(xlsx)) {
    rows.push(row);
  }
  return extractCensusGusAddresses(rows, options);
}
