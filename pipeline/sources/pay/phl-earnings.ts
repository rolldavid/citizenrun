// City of Philadelphia grouped elected-official earnings reader
// (https://phl.carto.com/api/v2/sql, table `employee_earnings`).
// Queries strictly grouped rows (`title, base_salary, calendar_year, quarter, count(*)`) so no
// employee name, id, or contact field is ever requested or transmitted. Excludes appointed staff
// such as Deputy City Commissioner and excludes council leadership premium titles from the base
// council member rate.
import { bucketKeyParts, bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import { normalizePosition } from '../../pay/units.ts';
import {
  DatasetFileMissingError,
  EDITION_RECORD_FILE,
  datasetEntry,
  ensureDatasetFile,
  readEditionRecord,
} from '../dataset.ts';

export const SOURCE_IDS = ['phl-carto-earnings'] as const;
export const PHL_EARNINGS_DATASET = 'phl-carto-earnings';
export const PHL_CARTO_SQL_BASE = 'https://phl.carto.com/api/v2/sql';
export const PHL_EARNINGS_FILE = 'grouped-earnings.json';

const JSON_TYPE = /^application\/json\b/i;

/** Elected titles mapped from Philadelphia's `employee_earnings` dataset (never staff/deputies). */
export const PHL_ELECTED_TITLES: readonly TitleMapRow[] = Object.freeze([
  { position: 'MAYOR', office_type_id: 'mayor', title_contains: null },
  { position: 'COUNCIL MEMBER', office_type_id: 'city-council', title_contains: null },
  {
    position: 'CITY COMMISSIONER',
    office_type_id: 'county-row-other',
    title_contains: 'commissioner',
  },
  {
    position: 'REGISTER OF WILLS',
    office_type_id: 'county-row-other',
    title_contains: 'register of wills',
  },
  { position: 'SHERIFF', office_type_id: 'sheriff', title_contains: null },
  { position: 'DISTRICT ATTORNEY', office_type_id: 'district-attorney', title_contains: null },
]);

const ALLOWED_COLUMNS: ReadonlySet<string> = new Set([
  'title',
  'base_salary',
  'calendar_year',
  'quarter',
  'row_count',
  'count',
]);

const ELECTED_TITLE_SET: ReadonlySet<string> = new Set(
  PHL_ELECTED_TITLES.map((row) => normalizePosition(row.position)),
);

/** Raised when a Philadelphia Carto response violates the grouped zero-PII contract. */
export class PhlEarningsError extends Error {
  override readonly name = 'PhlEarningsError';
  readonly reason: string;

  constructor(reason: string) {
    super(`Philadelphia earnings response refused: ${reason}`);
    this.reason = reason;
  }
}

export type PhlGroupedPayRecord = {
  readonly position: string;
  readonly year: number;
  readonly quarter: number;
  readonly annualSalaryCents: number;
  readonly rowCount: number;
  readonly sourceUrl: string;
};

/** Builds the grouped, zero-PII Carto SQL query URL for a calendar year. */
export function phlGroupedEarningsUrl(year?: number): string {
  const titlesSql = PHL_ELECTED_TITLES.map((row) => `'${row.position}'`).join(', ');
  // `calendar_year` is stored as text in Philadelphia's Carto table.
  const yearClause =
    year !== undefined
      ? ` AND calendar_year = '${String(year)}'`
      : ` AND calendar_year = (SELECT MAX(calendar_year) FROM employee_earnings)`;
  const sql = [
    'SELECT UPPER(TRIM(title)) AS title, base_salary, calendar_year, quarter, COUNT(*) AS row_count',
    'FROM employee_earnings',
    `WHERE UPPER(TRIM(title)) IN (${titlesSql}) AND base_salary IS NOT NULL AND base_salary > 0${yearClause}`,
    'GROUP BY UPPER(TRIM(title)), base_salary, calendar_year, quarter',
    'ORDER BY calendar_year DESC, quarter DESC, title ASC',
  ].join(' ');
  return `${PHL_CARTO_SQL_BASE}?q=${encodeURIComponent(sql)}`;
}

function parseAmountCents(value: unknown): number | null {
  const text =
    typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d+(?:\.\d+)?$/u.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

function parseIntField(value: unknown): number | null {
  const text =
    typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d+$/u.test(text)) return null;
  const n = Number.parseInt(text, 10);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Parses a grouped Carto JSON response (`{ rows: [...] }`), keeping only the latest quarter
 * per calendar year and refusing any unexpected column (e.g. name or employee id).
 */
export function parsePhlGroupedEarningsJson(
  json: unknown,
  sourceUrl: string = PHL_CARTO_SQL_BASE,
): PhlGroupedPayRecord[] {
  if (typeof json !== 'object' || json === null || !('rows' in json)) {
    throw new PhlEarningsError('missing_rows');
  }
  const rawRows = json.rows;
  if (!Array.isArray(rawRows)) {
    throw new PhlEarningsError('rows_not_array');
  }

  const parsed: PhlGroupedPayRecord[] = [];
  const latestQuarterByYear = new Map<number, number>();

  for (const item of rawRows) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new PhlEarningsError('row_not_object');
    }
    const row = item as Record<string, unknown>;
    for (const key of Object.keys(row)) {
      if (!ALLOWED_COLUMNS.has(key)) {
        throw new PhlEarningsError('unexpected_column');
      }
    }
    const rawTitle = typeof row['title'] === 'string' ? row['title'] : '';
    const position = normalizePosition(rawTitle);
    if (!ELECTED_TITLE_SET.has(position)) continue;

    const year = parseIntField(row['calendar_year']);
    const quarter = parseIntField(row['quarter']);
    const annualSalaryCents = parseAmountCents(row['base_salary']);
    const rowCount = parseIntField(row['row_count'] ?? row['count']) ?? 1;
    if (year === null || year < 2018 || year > 2100) continue;
    if (quarter === null || quarter < 1 || quarter > 4) continue;
    if (annualSalaryCents === null) continue;

    const prevQ = latestQuarterByYear.get(year) ?? 0;
    if (quarter > prevQ) latestQuarterByYear.set(year, quarter);
    parsed.push({
      position,
      year,
      quarter,
      annualSalaryCents,
      rowCount,
      sourceUrl,
    });
  }

  return parsed.filter((row) => row.quarter === latestQuarterByYear.get(row.year));
}

/** Converts parsed Philadelphia grouped earnings rows into `RegisterRecord` entries. */
export function toPhlRegisterRecords(rows: readonly PhlGroupedPayRecord[]): RegisterRecord[] {
  const out: RegisterRecord[] = [];
  for (const row of rows) {
    out.push({
      year: row.year,
      unit: { name: 'Philadelphia', county: 'Philadelphia', kind: 'city' },
      position: row.position,
      annual_observed: true,
      rate: {
        kind: 'salary',
        amount_cents: row.annualSalaryCents,
        period: 'year',
      },
      paid_cents: null,
      health_cents: null,
      retirement_cents: null,
      source_url: row.sourceUrl,
    });
  }
  return out;
}

async function* phlEarningsRows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
  if (state !== 'PA') return;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(PHL_EARNINGS_DATASET))) {
    const parts = bucketKeyParts.dataset(info.key);
    if (parts !== null && info.key.endsWith(`/${EDITION_RECORD_FILE}`)) {
      editions.add(parts.edition);
    }
  }
  for (const edition of [...editions].sort()) {
    const record = await readEditionRecord(ctx, PHL_EARNINGS_DATASET, edition);
    const file = record?.files[0];
    if (record === null || file === undefined) continue;
    const key = bucketKeys.dataset(PHL_EARNINGS_DATASET, edition, file.name);
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null) throw new DatasetFileMissingError(key);
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    } catch {
      throw new PhlEarningsError('invalid_json');
    }
    const parsed = parsePhlGroupedEarningsJson(json, file.url ?? record.source_url);
    yield* toPhlRegisterRecords(parsed);
  }
}

export const phlEarningsRegister: PayRegister = {
  id: PHL_EARNINGS_DATASET,
  states: ['PA'],
  async fetch(ctx): Promise<RegisterEdition | null> {
    const edition = ctx.today.slice(0, 4);
    const result = await ensureDatasetFile(ctx, {
      dataset: PHL_EARNINGS_DATASET,
      edition,
      url: phlGroupedEarningsUrl(),
      file: PHL_EARNINGS_FILE,
      class: 'api',
      expectContentType: JSON_TYPE,
      sourceUrl: PHL_CARTO_SQL_BASE,
    });
    if (!('key' in result)) return null;
    const use = datasetEntry(ctx, PHL_EARNINGS_DATASET, edition);
    return {
      edition: use.edition,
      downloaded_on: use.downloaded_on,
      source_url: use.source_url,
    };
  },
  rows: (ctx, state) => phlEarningsRows(ctx, state),
  titleMap: () => Promise.resolve(PHL_ELECTED_TITLES),
};
