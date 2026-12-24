// Washington Scheduled Races filing-fee salary reader (voter.votewa.gov/ScheduledRaces.aspx).
// Under RCW 29A.24.091, the filing fee for any office with a fixed annual salary exceeding
// $1,000 is 1% of the annual salary. Offices paying $1,000 or less carry a flat $10.00 fee and
// unpaid offices carry a $0.00 fee; both are excluded so only true 1%-of-salary races (> $10.00)
// produce derived annual salaries. Incumbent names and any contact fields are never read.
import { load } from 'cheerio';
import { parse as parseCsvSync } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import type { RegisterRecord } from '../../pay/register.ts';
import type { UnitKind } from '../../pay/units.ts';

export const WA_SCHEDULED_RACES_URL = 'https://voter.votewa.gov/ScheduledRaces.aspx';
export const WA_FILING_FEE_STATUTE = 'RCW 29A.24.091';

/** Under RCW 29A.24.091, fees <= $10.00 (1000 cents) are zero or flat fees, not 1% of salary. */
export const WA_FLAT_FEE_THRESHOLD_CENTS = 1_000;

/** A single derived salary record from a Washington Scheduled Races row. */
export type WaFilingFeeRecord = {
  readonly state: 'WA';
  readonly jurisdiction: string;
  readonly jurisdictionKind: UnitKind;
  readonly county: string | null;
  readonly leadCounty: string | null;
  readonly office: string;
  readonly term: string | null;
  readonly filingFeeDollars: number;
  readonly filingFeeCents: number;
  /** Annual salary in whole dollars derived as `Math.round(fee * 100)` under RCW 29A.24.091. */
  readonly annualSalary: number;
  /** Annual salary in cents (`annualSalary * 100`). */
  readonly annualSalaryCents: number;
  readonly statute: typeof WA_FILING_FEE_STATUTE;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type WaFilingFeeParseResult = {
  readonly records: readonly WaFilingFeeRecord[];
  readonly skippedZeroFee: number;
  readonly skippedFlatFee: number;
  readonly skippedInvalidFee: number;
  readonly droppedContact: number;
};

export type WaFilingFeeParseOptions = {
  readonly sourceUrl?: string;
};

/** Raised when a Scheduled Races export lacks a required column header. */
export class WaFilingFeeHeaderError extends Error {
  override readonly name = 'WaFilingFeeHeaderError';
  readonly column: string;

  constructor(column: string) {
    super(`Washington Scheduled Races export has no ${column} column`);
    this.column = column;
  }
}

function collapseSpaces(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function headerKey(cell: string): string {
  return cell
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
}

/** Parses a dollar string (`"$2,374.60"`, `"1200"`, `"$0.00"`) into integer cents, or null. */
export function parseFilingFeeCents(raw: string): number | null {
  const cleaned = collapseSpaces(raw).replace(/^\$/u, '').replace(/,/gu, '');
  if (cleaned === '') return null;
  if (!/^\d+(?:\.\d{1,2})?$/u.test(cleaned)) return null;
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}

/** Formats integer cents as `$1,234.56` for grounded source quotes. */
function formatDollarsFromCents(cents: number): string {
  const dollars = Math.floor(cents / 100);
  const rem = cents % 100;
  return `$${dollars.toLocaleString('en-US')}.${String(rem).padStart(2, '0')}`;
}

/** Infers the Census local unit kind from a Washington Scheduled Races district label. */
export function inferWaJurisdictionKind(district: string, county: string | null): UnitKind {
  const lower = district.toLowerCase();
  if (/\bschool\s+district\b/u.test(lower)) return 'school_district';
  if (/\b(?:city|town)\s+of\b|\bcity\b|\btown\b/u.test(lower)) return 'city';
  if (
    /\b(?:fire|water|sewer|port|hospital|park|cemetery|library|utility|pud|public\s+utility|conservation|drainage|diking|irrigation|transit|flood|mosquito|metropolitan\s+park)\b/u.test(
      lower,
    )
  ) {
    return 'special_district';
  }
  if (
    /\bcounty\b|\bsuperior\s+court\b|\bdistrict\s+court\b/u.test(lower) ||
    (county !== null && lower === county.toLowerCase())
  ) {
    return 'county';
  }
  return 'special_district';
}

type ColumnIndices = {
  readonly district: number;
  readonly leadCounty: number | null;
  readonly county: number | null;
  readonly office: number;
  readonly term: number | null;
  readonly filingFee: number;
};

const COLUMN_ALIASES = {
  district: ['district', 'jurisdiction', 'jurisdictionname'],
  leadCounty: ['leadcounty', 'countyname'],
  county: ['county', 'countylist'],
  office: ['office', 'officename', 'position', 'race'],
  term: ['term'],
  filingFee: ['filingfee', 'filingfeecost', 'fee'],
} as const;

/** Resolves column indices by header name; never binds Incumbent or any contact/PII column. */
function resolveColumns(header: readonly string[]): ColumnIndices {
  const keys = header.map(headerKey);
  const find = (aliases: readonly string[]): number | null => {
    const idx = keys.findIndex((key) => aliases.includes(key));
    return idx === -1 ? null : idx;
  };
  const district = find(COLUMN_ALIASES.district);
  if (district === null) throw new WaFilingFeeHeaderError('District');
  const office = find(COLUMN_ALIASES.office);
  if (office === null) throw new WaFilingFeeHeaderError('Office');
  const filingFee = find(COLUMN_ALIASES.filingFee);
  if (filingFee === null) throw new WaFilingFeeHeaderError('Filing Fee');

  return {
    district,
    leadCounty: find(COLUMN_ALIASES.leadCounty),
    county: find(COLUMN_ALIASES.county),
    office,
    term: find(COLUMN_ALIASES.term),
    filingFee,
  };
}

/**
 * Strips any contact-carrying fragments or drops rows whose extracted fields carry phone numbers,
 * email addresses, street addresses, or post office boxes.
 */
function hasContactData(fields: readonly (string | null)[]): boolean {
  return fields.some((field) => field !== null && looksPersonal(field));
}

/**
 * Parses tabular rows (header row followed by data rows) from VoteWA ScheduledRaces.aspx.
 * Excludes $0 fees and flat $10.00 fees (`<= $1,000/yr` offices under RCW 29A.24.091), strips
 * all incumbent/contact columns, and computes `annualSalary = Math.round(fee * 100)`.
 */
export function parseWaFilingFeeRows(
  rows: readonly (readonly string[])[],
  opts: WaFilingFeeParseOptions = {},
): WaFilingFeeParseResult {
  const sourceUrl = opts.sourceUrl ?? WA_SCHEDULED_RACES_URL;
  const header = rows[0];
  if (header === undefined || header.length === 0) {
    throw new WaFilingFeeHeaderError('District');
  }
  const cols = resolveColumns(header);

  const records: WaFilingFeeRecord[] = [];
  let skippedZeroFee = 0;
  let skippedFlatFee = 0;
  let skippedInvalidFee = 0;
  let droppedContact = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined || row.every((cell) => collapseSpaces(cell) === '')) continue;

    const jurisdiction = collapseSpaces(row[cols.district] ?? '');
    const office = collapseSpaces(row[cols.office] ?? '');
    const feeRaw = collapseSpaces(row[cols.filingFee] ?? '');
    const countyRaw = cols.county !== null ? collapseSpaces(row[cols.county] ?? '') : '';
    const leadCountyRaw =
      cols.leadCounty !== null ? collapseSpaces(row[cols.leadCounty] ?? '') : '';
    const termRaw = cols.term !== null ? collapseSpaces(row[cols.term] ?? '') : '';

    if (jurisdiction === '' || office === '') {
      skippedInvalidFee += 1;
      continue;
    }

    const county = countyRaw === '' || countyRaw.toLowerCase() === 'state' ? null : countyRaw;
    const leadCounty =
      leadCountyRaw === '' || leadCountyRaw.toLowerCase() === 'state' ? null : leadCountyRaw;
    const term = termRaw === '' ? null : termRaw;

    if (hasContactData([jurisdiction, office, county, leadCounty, term, feeRaw])) {
      droppedContact += 1;
      continue;
    }

    const feeCents = parseFilingFeeCents(feeRaw);
    if (feeCents === null) {
      skippedInvalidFee += 1;
      continue;
    }
    if (feeCents === 0) {
      skippedZeroFee += 1;
      continue;
    }
    if (feeCents <= WA_FLAT_FEE_THRESHOLD_CENTS) {
      skippedFlatFee += 1;
      continue;
    }

    const filingFeeDollars = feeCents / 100;
    const annualSalary = Math.round(filingFeeDollars * 100);
    const annualSalaryCents = annualSalary * 100;
    const effectiveCounty = county ?? leadCounty;
    const jurisdictionKind = inferWaJurisdictionKind(jurisdiction, effectiveCounty);

    records.push({
      state: 'WA',
      jurisdiction,
      jurisdictionKind,
      county: effectiveCounty,
      leadCounty,
      office,
      term,
      filingFeeDollars,
      filingFeeCents: feeCents,
      annualSalary,
      annualSalaryCents,
      statute: WA_FILING_FEE_STATUTE,
      sourceUrl,
      quote: `VoteWA Scheduled Races, ${jurisdiction}, ${office}: filing fee ${formatDollarsFromCents(feeCents)} (1% of $${annualSalary.toLocaleString('en-US')}/yr under ${WA_FILING_FEE_STATUTE})`,
    });
  }

  return {
    records,
    skippedZeroFee,
    skippedFlatFee,
    skippedInvalidFee,
    droppedContact,
  };
}

/** Parses a VoteWA ScheduledRaces.aspx CSV export string into derived salary records. */
export function parseWaFilingFeeCsv(
  csvText: string,
  opts: WaFilingFeeParseOptions = {},
): WaFilingFeeParseResult {
  const parsed = parseCsvSync(csvText, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
  });
  return parseWaFilingFeeRows(parsed, opts);
}

/** Parses an HTML table from VoteWA ScheduledRaces.aspx into derived salary records. */
export function parseWaFilingFeeHtml(
  html: string,
  opts: WaFilingFeeParseOptions = {},
): WaFilingFeeParseResult {
  const $ = load(html);
  const rows: string[][] = [];

  const targetTable = $('table')
    .toArray()
    .find((tableEl) => {
      const headerCells = $(tableEl)
        .find('tr')
        .first()
        .children('th,td')
        .map((__, cell) => headerKey($(cell).text()))
        .get();
      return (
        headerCells.some((k) => (COLUMN_ALIASES.filingFee as readonly string[]).includes(k)) &&
        headerCells.some((k) => (COLUMN_ALIASES.office as readonly string[]).includes(k))
      );
    });

  if (targetTable === undefined) {
    throw new WaFilingFeeHeaderError('Filing Fee');
  }

  $(targetTable)
    .find('tr')
    .each((_, tr) => {
      const cells = $(tr)
        .children('th,td')
        .map((__, cell) => collapseSpaces($(cell).text()))
        .get();
      if (cells.length > 0) rows.push(cells);
    });

  return parseWaFilingFeeRows(rows, opts);
}

/** Converts parsed WA filing-fee salary entries into pipeline `RegisterRecord` entries. */
export function toWaRegisterRecords(
  records: readonly WaFilingFeeRecord[],
  year: number,
): RegisterRecord[] {
  const out: RegisterRecord[] = [];
  for (const record of records) {
    if (record.county === null) continue;
    out.push({
      year,
      unit: {
        name: record.jurisdiction,
        county: record.county,
        kind: record.jurisdictionKind,
      },
      position: record.office,
      annual_observed: true,
      rate: {
        kind: 'salary',
        amount_cents: record.annualSalaryCents,
        period: 'year',
      },
      paid_cents: null,
      health_cents: null,
      retirement_cents: null,
      source_url: record.sourceUrl,
    });
  }
  return out;
}
