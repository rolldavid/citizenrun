// Verified dated table of elected county row-office ballot titles (`data/county-combined-offices.csv`).
// Used to distinguish genuinely combined elected county titles from fixed roster labels (such as
// `Sheriff-Coroner` or `Treasurer/Tax Collector`) when an office is separate or appointed.
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema, text } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import { dataFileLabel } from './data-files-yaml.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

export const COUNTY_COMBINED_OFFICES_FILE = 'county-combined-offices.csv';

const EXPECTED_HEADERS = ['state', 'county', 'title', 'offices', 'from', 'to', 'source'] as const;

/** Canonical county row-officer families governed by the verified county ballot-title table. */
export const COUNTY_COMBINED_OFFICE_FAMILIES = [
  'sheriff',
  'coroner',
  'treasurer',
  'tax_collector',
  'auditor',
  'comptroller',
  'assessor',
  'county_clerk',
  'register_of_deeds',
  'public_administrator',
  'prosecutor',
  'surveyor',
  'elections_supervisor',
  'prothonotary',
  'court_clerk',
  'register_of_wills',
] as const;

export type CountyCombinedOfficeFamily = (typeof COUNTY_COMBINED_OFFICE_FAMILIES)[number];

export const COUNTY_COMBINED_OFFICE_FAMILY_SET: ReadonlySet<string> = new Set(
  COUNTY_COMBINED_OFFICE_FAMILIES,
);

export const CountyCombinedOfficeFamilySchema = z.enum(COUNTY_COMBINED_OFFICE_FAMILIES);

export const CountyCombinedOfficeRowSchema = z
  .strictObject({
    state: StateCodeSchema,
    county: text(120),
    title: text(160),
    offices: z.array(CountyCombinedOfficeFamilySchema).min(1).max(8),
    from: IsoDateSchema,
    to: IsoDateSchema.nullable(),
    source: SafeUrlSchema,
  })
  .superRefine((row, ctx) => {
    if (new Set(row.offices).size !== row.offices.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['offices'],
        message: 'duplicate office family in ballot title',
      });
    }
    if (row.to !== null && row.to < row.from) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'end date precedes start date',
      });
    }
  });

export type CountyCombinedOfficeRow = z.infer<typeof CountyCombinedOfficeRowSchema>;

/** Normalizes a county name (with or without `County`/`Parish`/`Borough` suffix) into a lookup key. */
export function normalizeCountyCombinedKey(countyName: string): string {
  return countyName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/\bst\.(?=\S)/gu, 'saint ')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bste\.(?=\S)/gu, 'sainte ')
    .replace(/\bste\.?\s+/gu, 'sainte ')
    .replace(/\bmt\.(?=\S)/gu, 'mount ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/\bft\.(?=\S)/gu, 'fort ')
    .replace(/\bft\.?\s+/gu, 'fort ')
    .replace(/^(?:the\s+)?(?:county|parish|borough)\s+of\s+/u, '')
    .replace(/\s+(?:county|parish|borough)$/u, '')
    .replace(/[^a-z0-9]+/gu, '')
    .trim();
}

export type CountyCombinedOfficeIndex = {
  readonly rows: readonly CountyCombinedOfficeRow[];
  readonly byStateCounty: ReadonlyMap<string, readonly CountyCombinedOfficeRow[]>;
};

function countyMapKey(state: string, countyName: string): string {
  return `${state.toUpperCase()}|${normalizeCountyCombinedKey(countyName)}`;
}

/** Builds a pure lookup index over validated county ballot-title rows. */
export function buildCountyCombinedOfficeIndex(
  rows: readonly CountyCombinedOfficeRow[],
): CountyCombinedOfficeIndex {
  const mutable = new Map<string, CountyCombinedOfficeRow[]>();
  for (const row of rows) {
    const key = countyMapKey(row.state, row.county);
    const list = mutable.get(key) ?? [];
    list.push(row);
    mutable.set(key, list);
  }
  const byStateCounty = new Map<string, readonly CountyCombinedOfficeRow[]>();
  for (const [key, list] of mutable) {
    byStateCounty.set(key, Object.freeze([...list]));
  }
  return Object.freeze({
    rows: Object.freeze([...rows]),
    byStateCounty,
  });
}

/** Returns true when the verified table contains ballot-title rows for `(state, countyName)`. */
export function hasCountyCombinedCoverage(
  index: CountyCombinedOfficeIndex,
  state: string,
  countyName: string,
): boolean {
  const key = countyMapKey(state, countyName);
  const rows = index.byStateCounty.get(key);
  return rows !== undefined && rows.length > 0;
}

/** Returns all verified ballot-title rows for `(state, countyName)` active on `asOfDate`. */
export function activeCountyCombinedRows(
  index: CountyCombinedOfficeIndex,
  state: string,
  countyName: string,
  asOfDate: string,
): readonly CountyCombinedOfficeRow[] {
  const rows = index.byStateCounty.get(countyMapKey(state, countyName));
  if (rows === undefined || rows.length === 0) return [];
  return rows.filter((row) => row.from <= asOfDate && (row.to === null || asOfDate <= row.to));
}

function deepFreezeRow(row: CountyCombinedOfficeRow): CountyCombinedOfficeRow {
  Object.freeze(row.offices);
  return Object.freeze(row);
}

/**
 * Parses and strictly validates `data/county-combined-offices.csv`.
 * Rejects malformed headers, invalid dates/URLs/families, duplicate keys, and overlapping active
 * date ranges for the same office family within the same county.
 */
export function parseCountyCombinedOfficesCsv(
  csvText: string,
  label: string = `data/${COUNTY_COMBINED_OFFICES_FILE}`,
): readonly CountyCombinedOfficeRow[] {
  let rawRows: unknown;
  try {
    rawRows = parseCsv(csvText, {
      columns: false,
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'invalid CSV';
    throw new DataFileError([`${label}: ${msg}`]);
  }
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new DataFileError([`${label}: file is empty`]);
  }
  const rows: readonly unknown[] = rawRows;
  const header: unknown = rows[0];
  if (
    !Array.isArray(header) ||
    header.length !== EXPECTED_HEADERS.length ||
    EXPECTED_HEADERS.some((col, idx) => header[idx] !== col)
  ) {
    throw new DataFileError([`${label}: header must be ${EXPECTED_HEADERS.join(',')}`]);
  }

  const problems: string[] = [];
  const parsed: CountyCombinedOfficeRow[] = [];
  const seenKeys = new Set<string>();

  for (let i = 1; i < rows.length; i += 1) {
    const lineNum = i + 1;
    const cells: unknown = rows[i];
    if (!Array.isArray(cells) || cells.length !== EXPECTED_HEADERS.length) {
      problems.push(
        `${label}: line ${String(lineNum)}: expected ${String(EXPECTED_HEADERS.length)} columns`,
      );
      continue;
    }
    const [
      state = '',
      county = '',
      title = '',
      rawOffices = '',
      from = '',
      rawTo = '',
      source = '',
    ] = cells.map((cell) => String(cell ?? '').trim());
    const offices =
      rawOffices === ''
        ? []
        : rawOffices
            .split('|')
            .map((part) => part.trim())
            .filter((part) => part !== '');
    const to = rawTo === '' ? null : rawTo;
    const result = CountyCombinedOfficeRowSchema.safeParse({
      state,
      county,
      title,
      offices,
      from,
      to,
      source,
    });
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = issue.path.length > 0 ? `.${issue.path.join('.')}` : '';
        problems.push(`${label}: line ${String(lineNum)}${field}: ${issue.message}`);
      }
      continue;
    }
    const row = result.data;
    const dedupKey = `${countyMapKey(row.state, row.county)}|${row.title.toLowerCase()}|${row.from}`;
    if (seenKeys.has(dedupKey)) {
      problems.push(
        `${label}: line ${String(lineNum)}: duplicate entry for ${row.state} ${row.county} ${row.title} from ${row.from}`,
      );
      continue;
    }
    seenKeys.add(dedupKey);
    parsed.push(deepFreezeRow(row));
  }

  // Enforce non-overlapping active date ranges for the same office family within a county.
  const byCounty = new Map<string, CountyCombinedOfficeRow[]>();
  for (const row of parsed) {
    const key = countyMapKey(row.state, row.county);
    const list = byCounty.get(key) ?? [];
    list.push(row);
    byCounty.set(key, list);
  }
  for (const list of byCounty.values()) {
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i];
      if (a === undefined) continue;
      const aTo = a.to ?? '9999-12-31';
      for (let j = i + 1; j < list.length; j += 1) {
        const b = list[j];
        if (b === undefined) continue;
        const bTo = b.to ?? '9999-12-31';
        if (a.from <= bTo && b.from <= aTo) {
          for (const office of b.offices) {
            if (a.offices.includes(office)) {
              problems.push(
                `${label}: overlapping active rows for ${a.state} ${a.county} family ${office} (${a.title} vs ${b.title})`,
              );
            }
          }
        }
      }
    }
  }

  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return Object.freeze(parsed);
}

const cachedByPath = new Map<
  string,
  { readonly text: string; readonly index: CountyCombinedOfficeIndex }
>();

/** Loads and validates `<dir>/county-combined-offices.csv`, returning an empty list when absent. */
export async function loadCountyCombinedOffices(
  dir: string = dataDir(),
): Promise<readonly CountyCombinedOfficeRow[]> {
  const path = join(dir, COUNTY_COMBINED_OFFICES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const textContent = await readFile(path, 'utf8');
  const cached = cachedByPath.get(path);
  if (cached !== undefined && cached.text === textContent) {
    return cached.index.rows;
  }
  const rows = parseCountyCombinedOfficesCsv(textContent, dataFileLabel(path));
  const index = buildCountyCombinedOfficeIndex(rows);
  cachedByPath.set(path, { text: textContent, index });
  return index.rows;
}

/** Synchronous cached loader returning the indexed verified county ballot-title table. */
export function loadCountyCombinedOfficesSync(dir: string = dataDir()): CountyCombinedOfficeIndex {
  const path = join(dir, COUNTY_COMBINED_OFFICES_FILE);
  if (!existsSync(path)) {
    return buildCountyCombinedOfficeIndex([]);
  }
  const textContent = readFileSync(path, 'utf8');
  const cached = cachedByPath.get(path);
  if (cached !== undefined && cached.text === textContent) {
    return cached.index;
  }
  const rows = parseCountyCombinedOfficesCsv(textContent, dataFileLabel(path));
  const index = buildCountyCombinedOfficeIndex(rows);
  cachedByPath.set(path, { text: textContent, index });
  return index;
}
