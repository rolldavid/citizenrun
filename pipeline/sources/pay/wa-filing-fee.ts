// Washington Scheduled Races filing-fee salary reader (voter.votewa.gov/ScheduledRaces.aspx).
// Under RCW 29A.24.091, the filing fee for any office with a fixed annual salary exceeding
// $1,000 is 1% of the annual salary. Offices paying $1,000 or less carry a flat $10.00 fee and
// unpaid offices carry a $0.00 fee; both are excluded so only true 1%-of-salary races (> $10.00)
// produce derived annual salaries. Incumbent names and any contact fields are never read.
import { load } from 'cheerio';
import { parse as parseCsvSync } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import { bucketKeyParts, bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import type { UnitKind } from '../../pay/units.ts';
import {
  DatasetFileMissingError,
  EDITION_RECORD_FILE,
  datasetEntry,
  ensureDatasetFile,
  readEditionRecord,
} from '../dataset.ts';

export const SOURCE_IDS = ['wa-filing-fee'] as const;
export const WA_FILING_FEE_DATASET = 'wa-filing-fee';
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

export const WA_SCHEDULED_RACES_YEARS = [2026, 2027, 2028, 2029, 2030] as const;
const MAX_WA_PAGES_PER_YEAR = 50;
const WA_ALLOWED_HOSTS: ReadonlySet<string> = new Set(['voter.votewa.gov']);

/** Builds the VoteWA Scheduled Races URL for a specific election year. */
export function waScheduledRacesUrl(year?: number): string {
  return year === undefined
    ? WA_SCHEDULED_RACES_URL
    : `${WA_SCHEDULED_RACES_URL}?y=${String(year)}`;
}

/**
 * Discovers additional paginated VoteWA filing/scheduled-race page URLs linked from an HTML page
 * (e.g. `?y=2026&page=2`, `p=2`, or linked `OfficesOpenForFiling.aspx` pages) strictly within
 * `voter.votewa.gov`, deduplicated and capped at `maxPages`.
 */
export function extractWaPaginationUrls(
  html: string,
  baseUrl: string = WA_SCHEDULED_RACES_URL,
  maxPages: number = MAX_WA_PAGES_PER_YEAR,
): readonly string[] {
  const $ = load(html);
  const seen = new Set<string>([baseUrl]);
  const urls: string[] = [];

  $('a[href]').each((_, el) => {
    if (urls.length >= maxPages) return;
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || href.startsWith('javascript:')) return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;
    if (!WA_ALLOWED_HOSTS.has(resolved.hostname.toLowerCase())) return;
    const normalized = resolved.toString().replace(/^http:/u, 'https:');
    const pathAndQuery = `${resolved.pathname}${resolved.search}`;
    const isWaPagination =
      /(?:ScheduledRaces|OfficesOpenForFiling)\.aspx/iu.test(resolved.pathname) &&
      (/[?&](?:page|p|pageIndex|pg)=\d+/iu.test(pathAndQuery) ||
        /OfficesOpenForFiling\.aspx/iu.test(resolved.pathname));
    if (isWaPagination && !seen.has(normalized)) {
      seen.add(normalized);
      urls.push(normalized);
    }
  });
  return urls;
}

/** Normalized office classification for VoteWA Scheduled Races rows. */
export type WaClassifiedOffice = {
  readonly canonicalPosition: string;
  readonly unitName: string;
  readonly unitKind: UnitKind;
};

const WA_SKIP_OFFICE_RE =
  /\b(?:judge|justice|court|senator|representative|governor|charter\s+review|precinct\s+committee)\b/iu;

const WA_SPECIAL_DISTRICT_RE =
  /\b(?:district|dist|pud|port|public\s+utility|hospital|fire|water|sewer|cemetery|park|library|transit)\b/iu;

const WA_COUNTY_LABEL_RE =
  /^county$|\bcounty$|^county\s+|commissioner\s+district|electoral\s+district/iu;

const WA_EXACT_RULES: readonly (readonly [RegExp, string, UnitKind])[] = [
  [/\bmayor\b/iu, 'Mayor', 'city'],
  [
    /\b(?:city\s+|town\s+)?(?:council\s*(?:member|position|pos\.?|seat|district|no\.?)?|councilmember|alder(?:man|woman|person))\b/iu,
    'Councilmember',
    'city',
  ],
  [/\bassessor\b/iu, 'County Assessor', 'county'],
  [/\bauditor\b/iu, 'County Auditor', 'county'],
  [/\bclerk\b/iu, 'County Clerk', 'county'],
  [/\b(?:coroner|medical\s+examiner)\b/iu, 'County Coroner', 'county'],
  [/prosecut/iu, 'Prosecuting Attorney', 'county'],
  [/\bsheriff\b/iu, 'Sheriff', 'county'],
  [/\btreasurer\b/iu, 'County Treasurer', 'county'],
  [/\bcounty\s+executive\b/iu, 'County Executive', 'county'],
];

/**
 * Classifies a VoteWA Scheduled Races record into a canonical position and normalized Census
 * unit name + kind. Handles county offices whose District column reads only `"COUNTY"` (using
 * Lead County), strips trailing ward/council/position suffixes from city names, and routes
 * school and special district boards (PUD, port, fire, hospital, water/sewer).
 */
export function classifyWaFilingFeeOffice(
  record: Pick<
    WaFilingFeeRecord,
    'jurisdiction' | 'jurisdictionKind' | 'county' | 'leadCounty' | 'office'
  >,
): WaClassifiedOffice | null {
  const officeLower = record.office.toLowerCase();
  const district = record.jurisdiction;
  const combined = `${officeLower} ${district.toLowerCase()}`;
  if (WA_SKIP_OFFICE_RE.test(combined)) return null;

  const countyName = record.leadCounty ?? record.county;
  const isCountyLabel = WA_COUNTY_LABEL_RE.test(district) || record.jurisdictionKind === 'county';
  const isSpecialLabel =
    WA_SPECIAL_DISTRICT_RE.test(district) || record.jurisdictionKind === 'special_district';
  const isSchoolLabel =
    /\bschool\s+district\b/iu.test(district) || record.jurisdictionKind === 'school_district';

  if (isSchoolLabel && /\b(?:director|school\s+board|board\s+member)\b/iu.test(officeLower)) {
    return {
      canonicalPosition: 'School Director',
      unitName: district,
      unitKind: 'school_district',
    };
  }

  if (/\bcouncil/iu.test(officeLower) && isCountyLabel && countyName !== null) {
    return {
      canonicalPosition: 'County Councilmember',
      unitName: countyName,
      unitKind: 'county',
    };
  }

  for (const [pattern, canonicalPosition, forcedKind] of WA_EXACT_RULES) {
    if (!pattern.test(officeLower)) continue;
    if (forcedKind === 'county') {
      if (countyName === null || (!isCountyLabel && /\b(?:city|town)\b/iu.test(district))) continue;
      return { canonicalPosition, unitName: countyName, unitKind: 'county' };
    }
    const cleanCity = district
      .replace(/[, ]+(?:mayor|council.*|ward.*|position.*|pos\.?\s*\d+.*|district\s*\d+.*)$/iu, '')
      .trim();
    return {
      canonicalPosition,
      unitName: cleanCity === '' ? district : cleanCity,
      unitKind: 'city',
    };
  }

  if (
    /\bcommissioner\b/iu.test(officeLower) &&
    (isCountyLabel || /\bcounty\b/iu.test(officeLower)) &&
    !/\b(?:port|utility|pud|fire|hosp|water|sewer|park|cemetery)\b/iu.test(combined) &&
    countyName !== null
  ) {
    return {
      canonicalPosition: 'County Commissioner',
      unitName: countyName,
      unitKind: 'county',
    };
  }

  if (/\b(?:pud|public\s+utility|utility\s+dist)\b/iu.test(combined)) {
    return {
      canonicalPosition: 'PUD Commissioner',
      unitName: district,
      unitKind: 'special_district',
    };
  }

  if (/\bport\b/iu.test(combined)) {
    return {
      canonicalPosition: 'Port Commissioner',
      unitName: district,
      unitKind: 'special_district',
    };
  }

  if (isSpecialLabel) {
    const canonicalPosition = /\bfire\b/iu.test(district)
      ? 'Fire Commissioner'
      : /\bhospital\b/iu.test(district)
        ? 'Hospital Commissioner'
        : /\b(?:water|sewer)\b/iu.test(district)
          ? 'Water-Sewer Commissioner'
          : 'Special District Commissioner';
    return {
      canonicalPosition,
      unitName: district,
      unitKind: 'special_district',
    };
  }

  return null;
}

/** Converts parsed WA filing-fee salary entries into pipeline `RegisterRecord` entries. */
export function toWaRegisterRecords(
  records: readonly WaFilingFeeRecord[],
  year: number,
): RegisterRecord[] {
  const out: RegisterRecord[] = [];
  for (const record of records) {
    const county = record.county ?? record.leadCounty;
    if (county === null) continue;
    const classified = classifyWaFilingFeeOffice(record);
    out.push({
      year,
      unit: {
        name: classified?.unitName ?? record.jurisdiction,
        county,
        kind: classified?.unitKind ?? record.jurisdictionKind,
      },
      position: classified?.canonicalPosition ?? record.office,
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

const WA_FILING_FEE_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'Mayor', office_type_id: 'mayor', title_contains: null },
  { position: 'City Mayor', office_type_id: 'mayor', title_contains: null },
  { position: 'Town Mayor', office_type_id: 'mayor', title_contains: null },
  { position: 'Councilmember', office_type_id: 'city-council', title_contains: null },
  { position: 'Council Member', office_type_id: 'city-council', title_contains: null },
  { position: 'City Council', office_type_id: 'city-council', title_contains: null },
  { position: 'Town Council', office_type_id: 'city-council', title_contains: null },
  { position: 'County Commissioner', office_type_id: 'county-commission', title_contains: null },
  { position: 'County Councilmember', office_type_id: 'county-commission', title_contains: null },
  { position: 'County Executive', office_type_id: 'county-executive', title_contains: null },
  { position: 'Sheriff', office_type_id: 'sheriff', title_contains: null },
  { position: 'County Assessor', office_type_id: 'county-assessor', title_contains: null },
  {
    position: 'County Assessor-Treasurer',
    office_type_id: 'county-assessor',
    title_contains: null,
  },
  { position: 'County Auditor', office_type_id: 'county-clerk', title_contains: null },
  { position: 'County Clerk', office_type_id: 'county-row-other', title_contains: 'Clerk' },
  { position: 'County Coroner', office_type_id: 'county-row-other', title_contains: 'Coroner' },
  { position: 'Prosecuting Attorney', office_type_id: 'district-attorney', title_contains: null },
  { position: 'County Treasurer', office_type_id: 'county-treasurer', title_contains: null },
  { position: 'Superior Court Judge', office_type_id: 'trial-judge', title_contains: null },
  { position: 'District Court Judge', office_type_id: 'trial-judge', title_contains: null },
  { position: 'School Director', office_type_id: 'school-board', title_contains: null },
  { position: 'Fire Commissioner', office_type_id: 'fire-district-board', title_contains: null },
  {
    position: 'Hospital Commissioner',
    office_type_id: 'hospital-district-board',
    title_contains: null,
  },
  {
    position: 'Water-Sewer Commissioner',
    office_type_id: 'water-district-board',
    title_contains: null,
  },
  { position: 'Port Commissioner', office_type_id: 'special-district-other', title_contains: null },
  {
    position: 'Special District Commissioner',
    office_type_id: 'special-district-other',
    title_contains: null,
  },
  { position: 'PUD Commissioner', office_type_id: 'public-power-board', title_contains: null },
]);

async function* waFilingFeeRows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
  if (state !== 'WA') return;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(WA_FILING_FEE_DATASET))) {
    const parts = bucketKeyParts.dataset(info.key);
    if (
      parts !== null &&
      info.key.endsWith(`/${EDITION_RECORD_FILE}`) &&
      /^\d{4}$/.test(parts.edition)
    ) {
      editions.add(parts.edition);
    }
  }
  for (const edition of [...editions].sort()) {
    const record = await readEditionRecord(ctx, WA_FILING_FEE_DATASET, edition);
    if (record === null || record.files.length === 0) continue;
    const seenKeys = new Set<string>();
    for (const file of record.files) {
      const key = bucketKeys.dataset(WA_FILING_FEE_DATASET, edition, file.name);
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) throw new DatasetFileMissingError(key);
      const raw = new TextDecoder('utf-8').decode(bytes);
      const sourceUrl = file.url ?? record.source_url;
      let parsed: WaFilingFeeParseResult;
      try {
        parsed = file.name.toLowerCase().endsWith('.csv')
          ? parseWaFilingFeeCsv(raw, { sourceUrl })
          : parseWaFilingFeeHtml(raw, { sourceUrl });
      } catch (error) {
        if (error instanceof WaFilingFeeHeaderError) continue;
        throw error;
      }
      for (const rec of toWaRegisterRecords(parsed.records, Number(edition))) {
        const unitId =
          'pid6' in rec.unit
            ? rec.unit.pid6
            : 'state' in rec.unit
              ? rec.unit.state
              : `${rec.unit.name}|${rec.unit.county}`;
        const dedupeKey = `${String(rec.year)}|${unitId}|${rec.position}|${String(rec.rate?.amount_cents ?? 0)}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);
        yield rec;
      }
    }
  }
}

const WA_SCHEDULED_RACES_CONTENT_TYPE =
  /^(?:text\/html|text\/csv|text\/plain|application\/vnd\.ms-excel)\b/i;

export const waFilingFeeRegister: PayRegister = {
  id: WA_FILING_FEE_DATASET,
  states: ['WA'],
  async fetch(ctx): Promise<RegisterEdition | null> {
    let newest: RegisterEdition | null = null;
    for (const year of WA_SCHEDULED_RACES_YEARS) {
      const edition = String(year);
      const url = waScheduledRacesUrl(year);
      const result = await ensureDatasetFile(ctx, {
        dataset: WA_FILING_FEE_DATASET,
        edition,
        url,
        file: `scheduled-races-${edition}.html`,
        expectContentType: WA_SCHEDULED_RACES_CONTENT_TYPE,
      });
      if (!('key' in result)) continue;
      // Follow any paginated VoteWA pages linked from page 1 and store them in the same edition.
      const firstBytes = await ctx.bucket.getBytes(result.key);
      if (firstBytes !== null) {
        const firstHtml = new TextDecoder('utf-8').decode(firstBytes);
        const extraUrls = extractWaPaginationUrls(firstHtml, url, MAX_WA_PAGES_PER_YEAR);
        for (let idx = 0; idx < extraUrls.length; idx += 1) {
          const pageUrl = extraUrls[idx];
          if (pageUrl === undefined) continue;
          await ensureDatasetFile(ctx, {
            dataset: WA_FILING_FEE_DATASET,
            edition,
            url: pageUrl,
            file: `scheduled-races-${edition}-p${String(idx + 2)}.html`,
            sourceUrl: url,
            expectContentType: WA_SCHEDULED_RACES_CONTENT_TYPE,
          });
        }
      }
      const use = datasetEntry(ctx, WA_FILING_FEE_DATASET, edition);
      newest = {
        edition: use.edition,
        downloaded_on: use.downloaded_on,
        source_url: use.source_url,
      };
    }
    if (newest === null) {
      ctx.log.warn('pay_register.zero_rows', {
        register: WA_FILING_FEE_DATASET,
        state: 'WA',
        reason: 'no_editions_fetched',
      });
    }
    return newest;
  },
  rows: (ctx, state) => waFilingFeeRows(ctx, state),
  titleMap: () => Promise.resolve(WA_FILING_FEE_TITLE_MAP),
};
