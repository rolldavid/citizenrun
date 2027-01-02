// Transparent Utah local-government compensation reader
// (https://old.transparent.utah.gov/entity_comp.php, licensed CC BY 4.0).
// Filters strictly to elected local offices (Mayor, Council Member, County Commissioner,
// Sheriff, Clerk, Auditor, Treasurer, Assessor, Recorder, Attorney, Surveyor, School Board),
// rejects appointed staff and deputies, and strips all personal name, employee ID, and contact
// columns so zero PII persists in output records.
import { createHash } from 'node:crypto';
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
  EditionRecordSchema,
  readEditionRecord,
} from '../dataset.ts';

export const SOURCE_IDS = ['transparent-utah'] as const;
export const TRANSPARENT_UTAH_DATASET = 'transparent-utah';
export const TRANSPARENT_UTAH_URL = 'https://old.transparent.utah.gov/entity_comp.php';
export const TRANSPARENT_UTAH_LICENSE = 'CC BY 4.0';

export type UtahElectedOffice =
  | 'mayor'
  | 'council_member'
  | 'county_commissioner'
  | 'sheriff'
  | 'clerk'
  | 'auditor'
  | 'treasurer'
  | 'assessor'
  | 'recorder'
  | 'attorney'
  | 'surveyor'
  | 'school_board';

const OFFICE_LABELS: Readonly<Record<UtahElectedOffice, string>> = {
  mayor: 'Mayor',
  council_member: 'Council Member',
  county_commissioner: 'County Commissioner',
  sheriff: 'Sheriff',
  clerk: 'Clerk',
  auditor: 'Auditor',
  treasurer: 'Treasurer',
  assessor: 'Assessor',
  recorder: 'Recorder',
  attorney: 'Attorney',
  surveyor: 'Surveyor',
  school_board: 'School Board',
};

export type TransparentUtahRecord = {
  readonly state: 'UT';
  readonly fiscalYear: number;
  readonly entityName: string;
  readonly entityKind: UnitKind;
  readonly county: string | null;
  readonly office: UtahElectedOffice;
  readonly officeLabel: string;
  readonly rawTitle: string;
  /** Paid wages reported for the fiscal year in integer cents (never a salary rate). */
  readonly wagesCents: number;
  /** Reported employer benefits in integer cents, or null when absent. */
  readonly benefitsCents: number | null;
  /** Total reported compensation in integer cents (`wagesCents + (benefitsCents ?? 0)`). */
  readonly totalCompensationCents: number;
  readonly license: typeof TRANSPARENT_UTAH_LICENSE;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type TransparentUtahParseResult = {
  readonly records: readonly TransparentUtahRecord[];
  readonly skippedAppointedOrStaff: number;
  readonly skippedZeroOrInvalid: number;
  readonly skippedPartialYear: number;
  readonly droppedContact: number;
};

export type TransparentUtahParseOptions = {
  readonly fiscalYear?: number;
  readonly entityName?: string;
  readonly entityType?: string;
  readonly county?: string | null;
  readonly sourceUrl?: string;
};

/** Raised when a Transparent Utah export lacks a required column header. */
export class TransparentUtahHeaderError extends Error {
  override readonly name = 'TransparentUtahHeaderError';
  readonly column: string;

  constructor(column: string) {
    super(`Transparent Utah export has no ${column} column`);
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

/**
 * Staff, deputy, appointed, and non-elected title markers that strictly disqualify a position
 * even when an office keyword appears in the job title.
 */
const APPOINTED_OR_STAFF_RE =
  /\b(?:deputy|deputies|undersheriff|assistant|assist|assoc(?:iate)?|chief\s+of\s+staff|chief\s+deputy|executive\s+assistant|admin(?:istrative)?|manager|director|administrator|superintendent|principal|teacher|staff|secretary|aide|intern|analyst|specialist|technician|tech|coordinator|supervisor|supervising|clerk\s+of\s+the\s+board|paralegal|investigator|detective|sergeant|lieutenant|captain|patrol|officer|bailiff|dispatcher|reserve|appraiser|engineer|planner|inspector|librarian|accountant|controller|comptroller|payroll|utility|billing|court\s+clerk|office\s+clerk|file\s+clerk|permit\s+clerk|library\s+clerk|records?\s+clerk|front\s+desk|data\s+entry|customer\s+service|mail\s+clerk|internal\s+auditor|tax\s+auditor|performance\s+auditor|compliance\s+auditor|financial\s+auditor|it\s+auditor|senior|sr\.?|junior|jr\.?|lead|land\s+surveyor|field\s+surveyor|gis|legal\s+counsel|general\s+counsel|youth\s+council|student|temp(?:orary)?|seasonal|substitute|custodian|nurse|bus\s+driver|police|fire|parks|planning|zoning|human\s+resources|hr|public\s+works|i{1,3}|[1-4])\b/iu;

/**
 * Classifies a Transparent Utah position title strictly into one of the 12 elected local office
 * categories, or returns `null` for appointed staff, deputies, and non-elected employees.
 */
export function classifyUtahElectedOffice(
  rawTitle: string,
  entityKind?: UnitKind | null,
): UtahElectedOffice | null {
  const norm = collapseSpaces(rawTitle)
    .toLowerCase()
    .replace(/\s*[-/]\s*/gu, ' / ')
    .trim();
  if (norm === '' || APPOINTED_OR_STAFF_RE.test(norm)) return null;

  // 1. Mayor
  if (/^(?:(?:city|town|county|municipal)\s+)?mayor(?:\s+elected)?$/u.test(norm)) {
    return 'mayor';
  }

  // 2. School Board
  if (
    /^(?:(?:local\s+)?school\s+board|board\s+of\s+education)(?:\s+(?:member|president|vice\s+president|chair|chairperson|trustee))?$/u.test(
      norm,
    ) ||
    (entityKind === 'school_district' &&
      /^(?:board\s+member|board\s+president|board\s+vice\s+president|board\s+chair)$/u.test(norm))
  ) {
    return 'school_board';
  }

  // 3. Council Member
  if (
    /^(?:(?:city|town|county|municipal|metro)\s+)?(?:council\s*members?|council\s*persons?|council\s*m[ae]n|council\s*wom[ae]n|council(?:\s+(?:chair|president|vice\s+chair))?)$/u.test(
      norm,
    )
  ) {
    return 'council_member';
  }

  // 4. County Commissioner
  if (
    /^(?:county\s+commissioner|board\s+of\s+county\s+commissioners?|county\s+commission(?:\s+(?:member|chair|vice\s+chair))?)$/u.test(
      norm,
    ) ||
    (entityKind === 'county' && /^commissioner(?:\s+(?:chair|member))?$/u.test(norm))
  ) {
    return 'county_commissioner';
  }

  // 5. Sheriff
  if (/^(?:county\s+)?sheriff$/u.test(norm)) {
    return 'sheriff';
  }

  // 6. Clerk (including combined Utah Clerk/Auditor and Clerk/Recorder county offices)
  if (/^(?:county\s+)?clerk(?:\s*\/\s*(?:auditor|recorder))?$/u.test(norm)) {
    if (entityKind === 'city' || entityKind === 'school_district') return null;
    return 'clerk';
  }

  // 7. Auditor
  if (/^(?:county\s+)?auditor$/u.test(norm)) {
    if (entityKind === 'city' || entityKind === 'school_district') return null;
    return 'auditor';
  }

  // 8. Treasurer
  if (/^(?:county\s+)?treasurer$/u.test(norm)) {
    if (entityKind === 'city' || entityKind === 'school_district') return null;
    return 'treasurer';
  }

  // 9. Assessor
  if (/^(?:county\s+)?assessor$/u.test(norm)) {
    return 'assessor';
  }

  // 10. Recorder (county recorder is elected; city/town recorder is appointed in Utah)
  if (/^(?:county\s+)?recorder$/u.test(norm)) {
    if (entityKind === 'city' || entityKind === 'school_district') return null;
    return 'recorder';
  }

  // 11. Attorney (county/district attorney is elected; city attorney is appointed in Utah)
  if (
    /^(?:county|district|county\s+(?:and|&)\s+district)\s+attorney$/u.test(norm) ||
    (entityKind === 'county' && /^attorney$/u.test(norm))
  ) {
    return 'attorney';
  }

  // 12. Surveyor
  if (/^(?:county\s+)?surveyor$/u.test(norm)) {
    if (entityKind === 'city' || entityKind === 'school_district') return null;
    return 'surveyor';
  }

  return null;
}

/** Infers Census unit kind from Transparent Utah government/entity type and entity name. */
export function inferUtahEntityKind(entityType: string | null, entityName: string): UnitKind {
  const combined = `${entityType ?? ''} ${entityName}`.toLowerCase();
  if (/\bschool\s+district\b|\bschools?\b|\bboard\s+of\s+education\b/u.test(combined)) {
    return 'school_district';
  }
  if (/\bcounty\b/u.test(combined)) return 'county';
  if (/\b(?:city|town|municipality|municipal|metro\s+township)\b/u.test(combined)) return 'city';
  return 'special_district';
}

/** Parses a dollar string (`"$45,000.00"`, `"12000"`, `"-50"`) into integer cents, or null. */
export function parseUtahCents(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw * 100) : null;
  }
  if (typeof raw !== 'string') return null;
  const cleaned = collapseSpaces(raw).replace(/^\$/u, '').replace(/,/gu, '');
  if (cleaned === '') return null;
  if (!/^-?\d+(?:\.\d{1,2})?$/u.test(cleaned)) return null;
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * 100);
}

function formatDollars(cents: number): string {
  const dollars = Math.floor(cents / 100);
  const rem = cents % 100;
  return `$${dollars.toLocaleString('en-US')}.${String(rem).padStart(2, '0')}`;
}

/**
 * Header aliases strictly restricted to non-PII compensation fields. Personal name, employee ID,
 * SSN, email, phone, and address columns are intentionally unmapped and never read.
 */
const COLUMN_ALIASES = {
  fiscalYear: ['fiscalyear', 'year', 'fy'],
  entityName: ['entityname', 'entity', 'governmentname', 'employer', 'organization'],
  entityType: ['entitytype', 'governmenttype', 'govtype', 'type'],
  county: ['county', 'countyname'],
  title: ['title', 'positiontitle', 'jobtitle', 'position'],
  wages: ['wages', 'totalwages', 'grosswages', 'salary', 'basepay'],
  benefits: ['benefits', 'totalbenefits', 'employerbenefits'],
  total: ['totalcompensation', 'total', 'totalpay'],
  category: ['category', 'compensationcategory', 'type1', 'paytype'],
  amount: ['amount', 'paid', 'amountpaid'],
  monthsWorked: ['monthsworked', 'months', 'payperiods', 'serviceperiods'],
  fullYear: ['fullyear', 'isfullyear', 'fullterm'],
  employmentStatus: ['employmentstatus', 'status', 'servicebasis', 'tenurestatus'],
} as const;

type UtahColumns = {
  readonly fiscalYear: number | null;
  readonly entityName: number | null;
  readonly entityType: number | null;
  readonly county: number | null;
  readonly title: number;
  readonly wages: number | null;
  readonly benefits: number | null;
  readonly total: number | null;
  readonly category: number | null;
  readonly amount: number | null;
  readonly monthsWorked: number | null;
  readonly fullYear: number | null;
  readonly employmentStatus: number | null;
};

const PARTIAL_YEAR_STATUS_RE =
  /\b(?:partial|part[- ]?year|half[- ]?year|terminated|separated|resigned|retired|interim|mid[- ]?year|incomplete)\b/iu;

/** Minimum fraction of the group's full-year maximum wages required to treat a holder as full-year. */
const FULL_YEAR_GROUP_RATIO = 0.65;

function resolveUtahColumns(header: readonly string[]): UtahColumns {
  const keys = header.map(headerKey);
  const find = (aliases: readonly string[]): number | null => {
    const idx = keys.findIndex((key) => aliases.includes(key));
    return idx === -1 ? null : idx;
  };
  const title = find(COLUMN_ALIASES.title);
  if (title === null) throw new TransparentUtahHeaderError('Position Title');
  const wages = find(COLUMN_ALIASES.wages);
  const amount = find(COLUMN_ALIASES.amount);
  const total = find(COLUMN_ALIASES.total);
  if (wages === null && amount === null && total === null) {
    throw new TransparentUtahHeaderError('Wages/Amount');
  }
  return {
    fiscalYear: find(COLUMN_ALIASES.fiscalYear),
    entityName: find(COLUMN_ALIASES.entityName),
    entityType: find(COLUMN_ALIASES.entityType),
    county: find(COLUMN_ALIASES.county),
    title,
    wages,
    benefits: find(COLUMN_ALIASES.benefits),
    total,
    category: find(COLUMN_ALIASES.category),
    amount,
    monthsWorked: find(COLUMN_ALIASES.monthsWorked),
    fullYear: find(COLUMN_ALIASES.fullYear),
    employmentStatus: find(COLUMN_ALIASES.employmentStatus),
  };
}

function isExplicitPartialYearRow(row: readonly string[], cols: UtahColumns): boolean {
  if (cols.fullYear !== null) {
    const raw = collapseSpaces(row[cols.fullYear] ?? '').toLowerCase();
    if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'n') return true;
  }
  if (cols.monthsWorked !== null) {
    const raw = collapseSpaces(row[cols.monthsWorked] ?? '');
    if (raw !== '') {
      const n = Number.parseFloat(raw);
      if (Number.isFinite(n) && n > 0 && n < 12) return true;
    }
  }
  if (cols.employmentStatus !== null) {
    const raw = collapseSpaces(row[cols.employmentStatus] ?? '');
    if (raw !== '' && PARTIAL_YEAR_STATUS_RE.test(raw)) return true;
  }
  return false;
}

/**
 * Filters Transparent Utah records to full-year holders only. Because Utah fiscal years run July
 * to June while local terms turn over in January, a departing or incoming half-year holder shows
 * roughly half the annual wages. Within any multi-holder `(fiscalYear, entityName, office)` group,
 * drops rows strictly below 65% of the group's full-year maximum wages.
 */
export function filterFullYearUtahRecords(records: readonly TransparentUtahRecord[]): {
  readonly records: readonly TransparentUtahRecord[];
  readonly skippedPartialYear: number;
} {
  const maxByGroup = new Map<string, number>();
  for (const rec of records) {
    const key = `${String(rec.fiscalYear)}|${rec.entityName.toLowerCase()}|${rec.office}`;
    const prev = maxByGroup.get(key) ?? 0;
    if (rec.wagesCents > prev) maxByGroup.set(key, rec.wagesCents);
  }
  const kept: TransparentUtahRecord[] = [];
  let skippedPartialYear = 0;
  for (const rec of records) {
    const key = `${String(rec.fiscalYear)}|${rec.entityName.toLowerCase()}|${rec.office}`;
    const groupMax = maxByGroup.get(key) ?? rec.wagesCents;
    if (groupMax > 0 && rec.wagesCents < Math.round(groupMax * FULL_YEAR_GROUP_RATIO)) {
      skippedPartialYear += 1;
      continue;
    }
    kept.push(rec);
  }
  return { records: kept, skippedPartialYear };
}

/**
 * Parses pre-split Transparent Utah `entity_comp.php` rows into elected-only compensation records.
 * Strips all personal name, employee ID, and contact columns and drops any row whose kept fields
 * still carry contact info (`looksPersonal`).
 */
export function parseTransparentUtahRows(
  rows: readonly (readonly string[])[],
  opts: TransparentUtahParseOptions = {},
): TransparentUtahParseResult {
  const sourceUrl = opts.sourceUrl ?? TRANSPARENT_UTAH_URL;
  const header = rows[0];
  if (header === undefined || header.length === 0) {
    throw new TransparentUtahHeaderError('Position Title');
  }
  const cols = resolveUtahColumns(header);

  const records: TransparentUtahRecord[] = [];
  let skippedAppointedOrStaff = 0;
  let skippedZeroOrInvalid = 0;
  let skippedPartialYear = 0;
  let droppedContact = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined || row.every((cell) => collapseSpaces(cell) === '')) continue;

    if (isExplicitPartialYearRow(row, cols)) {
      skippedPartialYear += 1;
      continue;
    }

    const rawTitle = collapseSpaces(row[cols.title] ?? '');
    const entityName = collapseSpaces(
      cols.entityName !== null ? (row[cols.entityName] ?? '') : (opts.entityName ?? ''),
    );
    const entityType =
      cols.entityType !== null
        ? collapseSpaces(row[cols.entityType] ?? '')
        : (opts.entityType ?? null);
    const countyRaw =
      cols.county !== null ? collapseSpaces(row[cols.county] ?? '') : (opts.county ?? '');
    const county = countyRaw === '' ? null : countyRaw;

    if (rawTitle === '' || entityName === '') {
      skippedZeroOrInvalid += 1;
      continue;
    }

    if (
      [rawTitle, entityName, entityType, county].some(
        (field) => field !== null && field !== '' && looksPersonal(field),
      )
    ) {
      droppedContact += 1;
      continue;
    }

    const entityKind = inferUtahEntityKind(entityType, entityName);
    const office = classifyUtahElectedOffice(rawTitle, entityKind);
    if (office === null) {
      skippedAppointedOrStaff += 1;
      continue;
    }

    let fiscalYear = opts.fiscalYear ?? null;
    if (cols.fiscalYear !== null) {
      const yearRaw = collapseSpaces(row[cols.fiscalYear] ?? '');
      const parsed = Number.parseInt(yearRaw, 10);
      if (/^20\d{2}$/u.test(yearRaw) && Number.isFinite(parsed)) {
        fiscalYear = parsed;
      }
    }
    if (fiscalYear === null) {
      throw new TransparentUtahHeaderError('Fiscal Year');
    }

    let wagesCents: number | null = null;
    let benefitsCents: number | null = null;

    if (cols.category !== null && cols.amount !== null) {
      const cat = collapseSpaces(row[cols.category] ?? '').toLowerCase();
      const amt = parseUtahCents(row[cols.amount] ?? '');
      if (amt === null) {
        skippedZeroOrInvalid += 1;
        continue;
      }
      if (/benefit/u.test(cat)) {
        // Standalone benefit-only rows without wages cannot establish compensation alone.
        skippedZeroOrInvalid += 1;
        continue;
      }
      wagesCents = amt;
    } else {
      wagesCents =
        cols.wages !== null
          ? parseUtahCents(row[cols.wages] ?? '')
          : cols.amount !== null
            ? parseUtahCents(row[cols.amount] ?? '')
            : null;
      benefitsCents = cols.benefits !== null ? parseUtahCents(row[cols.benefits] ?? '') : null;
      if (benefitsCents !== null && benefitsCents < 0) benefitsCents = null;

      if (wagesCents === null && cols.total !== null) {
        const totalParsed = parseUtahCents(row[cols.total] ?? '');
        if (totalParsed !== null) {
          wagesCents = benefitsCents !== null ? totalParsed - benefitsCents : totalParsed;
        }
      }
    }

    if (wagesCents === null || wagesCents <= 0) {
      skippedZeroOrInvalid += 1;
      continue;
    }

    const totalCompensationCents = wagesCents + (benefitsCents ?? 0);
    const officeLabel = OFFICE_LABELS[office];

    records.push({
      state: 'UT',
      fiscalYear,
      entityName,
      entityKind,
      county: county ?? (entityKind === 'county' ? entityName : null),
      office,
      officeLabel,
      rawTitle,
      wagesCents,
      benefitsCents,
      totalCompensationCents,
      license: TRANSPARENT_UTAH_LICENSE,
      sourceUrl,
      quote: `Transparent Utah (${TRANSPARENT_UTAH_LICENSE}), FY${String(fiscalYear)}, ${entityName}, ${rawTitle}: ${formatDollars(wagesCents)} paid wages`,
    });
  }

  const filtered = filterFullYearUtahRecords(records);

  return {
    records: filtered.records,
    skippedAppointedOrStaff,
    skippedZeroOrInvalid,
    skippedPartialYear: skippedPartialYear + filtered.skippedPartialYear,
    droppedContact,
  };
}

/** Parses a Transparent Utah `entity_comp.php` CSV export into elected-only compensation records. */
export function parseTransparentUtahCsv(
  csvText: string,
  opts: TransparentUtahParseOptions = {},
): TransparentUtahParseResult {
  const parsed = parseCsvSync(csvText, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
  });
  return parseTransparentUtahRows(parsed, opts);
}

/**
 * Parses a Transparent Utah JSON array export (from `entity_comp.php` or `job_title_lg.php`).
 * Personal name, employee ID, and contact properties are ignored and never copied into output.
 */
export function parseTransparentUtahJson(
  items: readonly Readonly<Record<string, unknown>>[],
  opts: TransparentUtahParseOptions = {},
): TransparentUtahParseResult {
  if (items.length === 0) {
    return {
      records: [],
      skippedAppointedOrStaff: 0,
      skippedZeroOrInvalid: 0,
      skippedPartialYear: 0,
      droppedContact: 0,
    };
  }

  const allowedKeys = new Set<string>([
    ...COLUMN_ALIASES.fiscalYear,
    ...COLUMN_ALIASES.entityName,
    ...COLUMN_ALIASES.entityType,
    ...COLUMN_ALIASES.county,
    ...COLUMN_ALIASES.title,
    ...COLUMN_ALIASES.wages,
    ...COLUMN_ALIASES.benefits,
    ...COLUMN_ALIASES.total,
    ...COLUMN_ALIASES.category,
    ...COLUMN_ALIASES.amount,
    ...COLUMN_ALIASES.monthsWorked,
    ...COLUMN_ALIASES.fullYear,
    ...COLUMN_ALIASES.employmentStatus,
  ]);

  const headerSet = new Set<string>();
  for (const item of items) {
    for (const key of Object.keys(item)) {
      if (allowedKeys.has(headerKey(key))) {
        headerSet.add(key);
      }
    }
  }
  const header = [...headerSet];
  const rows: string[][] = [header];
  for (const item of items) {
    rows.push(
      header.map((col) => {
        const val = item[col];
        if (val === null || val === undefined) return '';
        if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
          return String(val);
        }
        return '';
      }),
    );
  }
  return parseTransparentUtahRows(rows, opts);
}

/**
 * Converts Transparent Utah records into pipeline `RegisterRecord` entries.
 * Transparent Utah reports paid fiscal-year amounts rather than fixed salary rates, so `rate`
 * is `null` and `paid_cents` carries the reported wages.
 */
export function toUtahRegisterRecords(records: readonly TransparentUtahRecord[]): RegisterRecord[] {
  const out: RegisterRecord[] = [];
  for (const record of records) {
    if (record.county === null) continue;
    out.push({
      year: record.fiscalYear,
      unit: {
        name: record.entityName,
        county: record.county,
        kind: record.entityKind,
      },
      position: record.rawTitle,
      rate: null,
      paid_cents: record.wagesCents,
      health_cents: null,
      retirement_cents: null,
      source_url: record.sourceUrl,
    });
  }
  return out;
}

const TRANSPARENT_UTAH_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'Mayor', office_type_id: 'mayor', title_contains: null },
  { position: 'Council Member', office_type_id: 'city-council', title_contains: null },
  { position: 'City Council Member', office_type_id: 'city-council', title_contains: null },
  { position: 'County Commissioner', office_type_id: 'county-commission', title_contains: null },
  { position: 'County Council Member', office_type_id: 'county-commission', title_contains: null },
  { position: 'Sheriff', office_type_id: 'sheriff', title_contains: null },
  { position: 'County Clerk', office_type_id: 'county-clerk', title_contains: null },
  { position: 'County Auditor', office_type_id: 'county-row-other', title_contains: 'Auditor' },
  { position: 'County Treasurer', office_type_id: 'county-treasurer', title_contains: null },
  { position: 'County Assessor', office_type_id: 'county-assessor', title_contains: null },
  { position: 'County Recorder', office_type_id: 'county-row-other', title_contains: 'Recorder' },
  { position: 'County Attorney', office_type_id: 'district-attorney', title_contains: null },
  { position: 'County Surveyor', office_type_id: 'county-row-other', title_contains: 'Surveyor' },
  { position: 'School Board Member', office_type_id: 'school-board', title_contains: null },
  { position: 'Board of Education Member', office_type_id: 'school-board', title_contains: null },
]);

async function* transparentUtahRows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
  if (state !== 'UT') return;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(TRANSPARENT_UTAH_DATASET))) {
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
    const record = await readEditionRecord(ctx, TRANSPARENT_UTAH_DATASET, edition);
    if (record === null) continue;
    for (const file of record.files) {
      const key = bucketKeys.dataset(TRANSPARENT_UTAH_DATASET, edition, file.name);
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) throw new DatasetFileMissingError(key);
      const text = new TextDecoder('utf-8').decode(bytes);
      const sourceUrl = file.url ?? record.source_url;
      const parsed = file.name.toLowerCase().endsWith('.json')
        ? parseTransparentUtahJson(
            JSON.parse(text) as readonly Readonly<Record<string, unknown>>[],
            {
              fiscalYear: Number(edition),
              sourceUrl,
            },
          )
        : parseTransparentUtahCsv(text, { fiscalYear: Number(edition), sourceUrl });
      yield* toUtahRegisterRecords(parsed.records);
    }
  }
}

const UTAH_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'transparent.utah.gov',
  'www.transparent.utah.gov',
  'old.transparent.utah.gov',
]);

/** Discovers CSV or JSON compensation export links on Transparent Utah HTML index pages. */
export function findTransparentUtahDownloadUrls(
  html: string,
  baseUrl: string = TRANSPARENT_UTAH_URL,
): readonly string[] {
  const $ = load(html);
  const urls: string[] = [];
  const seen = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || href.startsWith('javascript:')) return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;
    if (!UTAH_ALLOWED_HOSTS.has(resolved.hostname.toLowerCase())) return;
    const normalized = resolved.toString().replace(/^http:/u, 'https:');
    if (
      /\.(?:csv|json)(?:$|[?#])|format=(?:csv|json)/iu.test(normalized) &&
      !seen.has(normalized)
    ) {
      seen.add(normalized);
      urls.push(normalized);
    }
  });
  return urls;
}

function serializeSanitizedUtahJson(records: readonly TransparentUtahRecord[]): string {
  return JSON.stringify(
    records.map((r) => ({
      fiscal_year: r.fiscalYear,
      entity_name: r.entityName,
      entity_type: r.entityKind,
      county: r.county ?? '',
      position_title: r.rawTitle,
      wages: (r.wagesCents / 100).toFixed(2),
      ...(r.benefitsCents !== null ? { benefits: (r.benefitsCents / 100).toFixed(2) } : {}),
    })),
  );
}

/**
 * Fetches Transparent Utah local-government compensation exports, filters strictly to elected
 * full-year holders, discards all employee names/IDs/contact data before storage, persists a
 * zero-PII JSON edition, and emits a structured 0-row alarm if zero rows are extracted.
 */
export async function fetchTransparentUtahEdition(
  ctx: RunContext,
): Promise<RegisterEdition | null> {
  const fallbackYear = Number.parseInt(ctx.today.slice(0, 4), 10);
  const res = await ctx.fetcher.fetch({
    url: TRANSPARENT_UTAH_URL,
    class: 'adapter',
    state: 'UT',
    maxBytes: 15_000_000,
  });
  if (res.kind !== 'ok' || res.status !== 200) {
    ctx.log.warn('pay_register.zero_rows', {
      register: TRANSPARENT_UTAH_DATASET,
      state: 'UT',
      reason: 'index_fetch_failed',
    });
    return null;
  }
  const bytes = await ctx.bucket.getBytes(res.cacheKey);
  if (bytes === null) {
    ctx.log.warn('pay_register.zero_rows', {
      register: TRANSPARENT_UTAH_DATASET,
      state: 'UT',
      reason: 'index_cache_missing',
    });
    return null;
  }
  const media = (res.contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const body = new TextDecoder('utf-8').decode(bytes);
  const collected: TransparentUtahRecord[] = [];
  let sourceUrl = res.finalUrl;

  const parseBody = (text: string, contentType: string, url: string): void => {
    try {
      const trimmed = text.trimStart();
      if (contentType === 'application/json' || trimmed.startsWith('[')) {
        const json = JSON.parse(text) as unknown;
        if (Array.isArray(json)) {
          collected.push(
            ...parseTransparentUtahJson(json as readonly Readonly<Record<string, unknown>>[], {
              fiscalYear: fallbackYear,
              sourceUrl: url,
            }).records,
          );
        }
      } else {
        collected.push(
          ...parseTransparentUtahCsv(text, { fiscalYear: fallbackYear, sourceUrl: url }).records,
        );
      }
    } catch {
      // Unparseable or missing headers on one export; keep checking remaining links.
    }
  };

  if (media === 'application/json' || media === 'text/csv' || media === 'text/plain') {
    parseBody(body, media, sourceUrl);
  } else {
    const links = findTransparentUtahDownloadUrls(body, sourceUrl).slice(0, 10);
    for (const link of links) {
      const dl = await ctx.fetcher.fetch({
        url: link,
        class: 'adapter',
        state: 'UT',
        maxBytes: 15_000_000,
      });
      if (dl.kind !== 'ok' || dl.status !== 200) continue;
      const dlBytes = await ctx.bucket.getBytes(dl.cacheKey);
      if (dlBytes === null) continue;
      const dlMedia = (dl.contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
      parseBody(new TextDecoder('utf-8').decode(dlBytes), dlMedia, dl.finalUrl);
      sourceUrl = dl.finalUrl;
    }
  }

  const fullYearOnly = filterFullYearUtahRecords(collected).records;
  if (fullYearOnly.length === 0) {
    ctx.log.warn('pay_register.zero_rows', {
      register: TRANSPARENT_UTAH_DATASET,
      state: 'UT',
      edition: String(fallbackYear),
      reason: 'zero_full_year_elected_rows',
    });
    return null;
  }

  const editionYear = Math.max(...fullYearOnly.map((r) => r.fiscalYear));
  const edition = String(editionYear);
  const sanitized = new TextEncoder().encode(serializeSanitizedUtahJson(fullYearOnly));
  const fileName = 'utah-elected-full-year.json';
  await ctx.bucket.putBytes(
    bucketKeys.dataset(TRANSPARENT_UTAH_DATASET, edition, fileName),
    sanitized,
    'application/json',
  );
  const sha256 = createHash('sha256').update(sanitized).digest('hex');
  const editionRecord = EditionRecordSchema.parse({
    dataset: TRANSPARENT_UTAH_DATASET,
    edition,
    downloaded_on: ctx.today,
    source_url: sourceUrl,
    seeded: false,
    files: [
      {
        name: fileName,
        url: sourceUrl,
        sha256,
        bytes: sanitized.byteLength,
        etag: res.etag,
        last_modified: res.lastModified,
      },
    ],
  });
  await ctx.bucket.putBytes(
    bucketKeys.dataset(TRANSPARENT_UTAH_DATASET, edition, EDITION_RECORD_FILE),
    new TextEncoder().encode(JSON.stringify(editionRecord)),
    'application/json',
  );
  return {
    edition,
    downloaded_on: ctx.today,
    source_url: sourceUrl,
  };
}

export const transparentUtahRegister: PayRegister = {
  id: TRANSPARENT_UTAH_DATASET,
  states: ['UT'],
  fetch: (ctx) => fetchTransparentUtahEdition(ctx),
  rows: (ctx, state) => transparentUtahRows(ctx, state),
  titleMap: () => Promise.resolve(TRANSPARENT_UTAH_TITLE_MAP),
};
