// Open-data payroll registers of local governments that a state publishes for all of them
// (PIPE-pay). The California State Controller's Government Compensation in California raw export
// lists every city, county, school district and special district's positions, one row per
// employee, with a flag on elected officials. Its host refuses automated readers, so the yearly
// files are read only from the copies saved by hand and stored with `datasets seed` as editions of
// `ca-gcc-raw-export` (one edition per calendar year). Only rows flagged ElectedOfficial are kept,
// and a row is read by its header names into a register record: a person's name, an employee id
// or a department never reaches a record (D-084, D-116).
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry, toTempFile } from '../lib/zip.ts';
import { PAY_FIRST_YEAR, loadTitleMap } from '../pay/data-files.ts';
import type { TitleMapRow } from '../pay/group.ts';
import { noRecords } from '../pay/register.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../pay/register.ts';
import type { UnitKind } from '../pay/units.ts';
import { caGccColumns, caGccRecord, exportCsvRows } from './pay/ca-gcc.ts';
import { openDatasetFile, readEditionRecord } from './dataset.ts';

export const CA_GCC_RAW_DATASET = 'ca-gcc-raw-export';
export const IA_SALARY_BOOK_ID = 'ia-state-salary-book';
export const MN_MMB_PAYROLL_ID = 'mn-mmb-payroll';
export const SOURCE_IDS = [CA_GCC_RAW_DATASET, IA_SALARY_BOOK_ID, MN_MMB_PAYROLL_ID] as const;

export const IA_SALARY_BOOK_URL = 'https://idh-be.iowa.gov/api/v1/datasets/1001/rows.json';
export const MN_MMB_PAYROLL_BASE_URL = 'https://mn.gov/mmb-stat/transparency/employee-salary-data';

const IA_STORED_KEY = `s03-pay/registers/${IA_SALARY_BOOK_ID}/latest.json`;
const MN_STORED_KEY = `s03-pay/registers/${MN_MMB_PAYROLL_ID}/latest.json`;
const MAX_IA_ZIP_BYTES = 150_000_000;
const MAX_MN_XLSX_BYTES = 45_000_000;
/** The raw export page the files come from: the source a record cites when its file names none. */
export const CA_GCC_RAW_PAGE_URL = 'https://publicpay.ca.gov/Reports/RawExport.aspx';

/** The board office types a special district's rows can be given, each read by its own register. */
export const SPECIAL_DISTRICT_BOARD_TYPES = [
  'water-district-board',
  'fire-district-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'soil-water-conservation-board',
  'special-district-other',
] as const;
export type SpecialDistrictBoardType = (typeof SPECIAL_DISTRICT_BOARD_TYPES)[number];

/**
 * The activities a district states (the export's SpecialDistrictActivities, `|` between them), each
 * to the board office type of a district of that activity; the first rule that matches wins, and
 * an activity no rule names is `special-district-other`.
 */
const ACTIVITY_RULES: readonly (readonly [RegExp, SpecialDistrictBoardType])[] = [
  [/hospital|health/, 'hospital-district-board'],
  [/fire protection|ambulance/, 'fire-district-board'],
  [/transit/, 'transit-board'],
  [/electric/, 'public-power-board'],
  [/resource conservation/, 'soil-water-conservation-board'],
  [/water|sewer|irrigation|flood control|drainage|reclamation|levee/, 'water-district-board'],
];

/**
 * The board office types of a special district by its stated activities: each activity's type, and
 * `special-district-other` as well when it states more than one activity (a multi-purpose district
 * such as a community services district) or none. Sorted, without repeats.
 */
export function activityOfficeTypes(activities: string): SpecialDistrictBoardType[] {
  const parts = activities
    .split('|')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== '');
  const types = new Set<SpecialDistrictBoardType>();
  for (const part of parts) {
    types.add(
      ACTIVITY_RULES.find(([pattern]) => pattern.test(part))?.[1] ?? 'special-district-other',
    );
  }
  if (parts.length !== 1) {
    types.add('special-district-other');
  }
  return [...types].sort();
}

/** One register of the raw export: the rows of one unit kind, and for special districts one office type. */
export type CaGccRawRegisterSpec = {
  readonly id: string;
  readonly kind: UnitKind;
  /** The office type every mapped position takes; null keeps the title map's own types. */
  readonly officeType: SpecialDistrictBoardType | null;
  /** The `data/pay/title-maps/<id>.yaml` file the register is mapped by. */
  readonly titleMap: string;
};

const SPECIAL_DISTRICT_MAP = 'ca-gcc-raw-export-special-district';

/** The short name of a board office type in its register id. */
const SPECIAL_SHORT: Readonly<Record<SpecialDistrictBoardType, string>> = {
  'water-district-board': 'water',
  'fire-district-board': 'fire',
  'hospital-district-board': 'hospital',
  'transit-board': 'transit',
  'public-power-board': 'power',
  'soil-water-conservation-board': 'conservation',
  'special-district-other': 'special-other',
};

export const CA_GCC_RAW_REGISTERS: readonly CaGccRawRegisterSpec[] = Object.freeze([
  {
    id: 'ca-gcc-raw-export-city',
    kind: 'city',
    officeType: null,
    titleMap: 'ca-gcc-raw-export-city',
  },
  {
    id: 'ca-gcc-raw-export-county',
    kind: 'county',
    officeType: null,
    titleMap: 'ca-gcc-raw-export-county',
  },
  {
    id: 'ca-gcc-raw-export-school',
    kind: 'school_district',
    officeType: null,
    titleMap: 'ca-gcc-raw-export-school',
  },
  ...SPECIAL_DISTRICT_BOARD_TYPES.map((type): CaGccRawRegisterSpec => ({
    id: `ca-gcc-raw-export-${SPECIAL_SHORT[type]}`,
    kind: 'special_district',
    officeType: type,
    titleMap: SPECIAL_DISTRICT_MAP,
  })),
]);

/** A header without a column the reader needs. Names the column, never a value of the file. */
export class CaGccRawHeaderError extends Error {
  override readonly name = 'CaGccRawHeaderError';
  readonly column: string;

  constructor(column: string) {
    super(`the raw export has no ${column} column`);
    this.column = column;
  }
}

/** No edition of the raw export is stored: no file has been seeded (OI-pay-downloads). */
export class CaGccRawUnavailableError extends Error {
  override readonly name = 'CaGccRawUnavailableError';

  constructor() {
    super('no edition of the raw export is stored');
  }
}

/** A header cell as the reader compares it: lower case letters and digits only. */
function headerKey(cell: string): string {
  return cell
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** The register ids a record of a unit kind (and a special district's activities) is read into. */
export function registersOf(kind: UnitKind, activities: string): string[] {
  const types: readonly string[] =
    kind === 'special_district' ? activityOfficeTypes(activities) : [];
  return CA_GCC_RAW_REGISTERS.filter(
    (spec) => spec.kind === kind && (spec.officeType === null || types.includes(spec.officeType)),
  ).map((spec) => spec.id);
}

/**
 * The records of one export file, each with the registers it is read into. Only rows flagged
 * ElectedOfficial are kept (a header without that column throws); an employer type that is not a
 * city, county, school district or special district is passed over. An amount paid of 0 states no
 * pay: the export leaves an unpaid or unreported position at 0, so it reads as unknown.
 */
export async function* rawExportRecords(
  body: Readable,
  opts: { readonly zipped: boolean; readonly year: number; readonly sourceUrl: string },
): AsyncGenerator<{ readonly registers: readonly string[]; readonly record: RegisterRecord }> {
  let columns: ReturnType<typeof caGccColumns> | null = null;
  let activity = -1;
  let yearColumn = -1;
  const none: ReadonlySet<string> = new Set();
  for await (const row of exportCsvRows(body, opts.zipped)) {
    if (row.first) {
      columns = caGccColumns(row.record);
      if (columns.elected === null) {
        throw new CaGccRawHeaderError('electedofficial');
      }
      const headers = row.record.map(headerKey);
      activity = headers.indexOf('specialdistrictactivities');
      yearColumn = headers.indexOf('year');
      continue;
    }
    if (columns === null) continue;
    // With no mapped position, caGccRecord keeps only the rows flagged ElectedOfficial.
    const record = caGccRecord(row.record, columns, {
      year: opts.year,
      sourceUrl: opts.sourceUrl,
      mapped: none,
    });
    if (record === null || !('kind' in record.unit)) continue;
    if (
      record.unit.kind === 'school_district' &&
      row.record[yearColumn]?.trim() !== String(opts.year)
    ) {
      throw new CaGccRawHeaderError('matching Year');
    }
    const activities = activity === -1 ? '' : (row.record[activity] ?? '');
    const registers = registersOf(record.unit.kind, activities);
    if (registers.length === 0) continue;
    yield {
      registers,
      record: {
        ...record,
        annual_observed:
          row.record[yearColumn]?.trim() === String(opts.year) &&
          (record.rate !== null || record.paid_cents !== null),
        paid_cents: record.paid_cents === 0 ? null : record.paid_cents,
      },
    };
  }
}

const EDITION_KEY = new RegExp(
  `^${bucketKeys.datasetPrefix(CA_GCC_RAW_DATASET)}((?:19|20)[0-9]{2})/_edition\\.json$`,
);

/** The stored calendar years from PAY_FIRST_YEAR to the year before `today`'s, newest first (D-1024). */
export async function storedRawYears(ctx: RunContext): Promise<readonly number[]> {
  const current = Number(ctx.today.slice(0, 4));
  const years: number[] = [];
  for await (const object of ctx.bucket.list(bucketKeys.datasetPrefix(CA_GCC_RAW_DATASET))) {
    const year = EDITION_KEY.exec(object.key)?.[1];
    if (year !== undefined && Number(year) >= PAY_FIRST_YEAR && Number(year) < current) {
      years.push(Number(year));
    }
  }
  return years.sort((a, b) => b - a);
}

/** Every stored file's records of the years read, by register id. Throws when no year is stored. */
async function readRawRecords(ctx: RunContext): Promise<ReadonlyMap<string, RegisterRecord[]>> {
  const years = await storedRawYears(ctx);
  if (years.length === 0) {
    throw new CaGccRawUnavailableError();
  }
  const out = new Map<string, RegisterRecord[]>();
  for (const year of [...years].sort((a, b) => a - b)) {
    const record = await readEditionRecord(ctx, CA_GCC_RAW_DATASET, String(year));
    const files = [...(record?.files ?? [])]
      .filter((file) => /\.(zip|csv)$/i.test(file.name))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const file of files) {
      const body = await openDatasetFile(
        ctx,
        bucketKeys.dataset(CA_GCC_RAW_DATASET, String(year), file.name),
      );
      for await (const { registers, record: row } of rawExportRecords(body, {
        zipped: /\.zip$/i.test(file.name),
        year,
        sourceUrl: file.url ?? record?.source_url ?? CA_GCC_RAW_PAGE_URL,
      })) {
        for (const id of registers) {
          const list = out.get(id);
          if (list === undefined) out.set(id, [row]);
          else list.push(row);
        }
      }
    }
  }
  return out;
}

/** The files are read once per run, whichever register asks first. */
const runRecords = new WeakMap<RunContext, Promise<ReadonlyMap<string, RegisterRecord[]>>>();

function rawRecords(ctx: RunContext): Promise<ReadonlyMap<string, RegisterRecord[]>> {
  let records = runRecords.get(ctx);
  if (records === undefined) {
    records = readRawRecords(ctx);
    runRecords.set(ctx, records);
  }
  return records;
}

/**
 * PIPE-pay step 1 for a hand-seeded source: no request. The newest stored edition before the
 * current year, or null when none is stored.
 */
export async function newestRawEdition(ctx: RunContext): Promise<RegisterEdition | null> {
  const [newest] = await storedRawYears(ctx);
  if (newest === undefined) {
    return null;
  }
  const record = await readEditionRecord(ctx, CA_GCC_RAW_DATASET, String(newest));
  return record === null
    ? null
    : {
        edition: record.edition,
        downloaded_on: record.downloaded_on,
        source_url: record.source_url,
      };
}

async function* yieldAll(
  records: Promise<readonly RegisterRecord[]>,
): AsyncIterable<RegisterRecord> {
  yield* await records;
}

/** A register with the title map it carries (PIPE-pay step 3). */
export type MappedPayRegister = PayRegister & {
  titleMap(): Promise<readonly TitleMapRow[]>;
};

/**
 * One register of the raw export. Its title map is its `data/pay/title-maps/` file, each row under
 * the register's office type when it has one (a special district's board). It reads only for CA.
 */
export function caGccRawRegister(
  spec: CaGccRawRegisterSpec,
  opts: { readonly dataDir?: string } = {},
): MappedPayRegister {
  return {
    id: spec.id,
    states: ['CA'],
    async titleMap() {
      const file = await loadTitleMap(spec.titleMap, opts.dataDir);
      const rows = file?.rows ?? [];
      const type = spec.officeType;
      return type === null ? rows : rows.map((row) => ({ ...row, office_type_id: type }));
    },
    fetch: (ctx) => newestRawEdition(ctx),
    rows: (ctx, state) =>
      state === 'CA'
        ? yieldAll(rawRecords(ctx).then((records) => records.get(spec.id) ?? []))
        : noRecords(),
  };
}

// ---------------------------------------------------------------------------
// State of Iowa Salary Book (Department of Administrative Services, CC BY 4.0)
// https://idh-be.iowa.gov/api/v1/datasets/1001/rows.json (zipped NDJSON).
// Drops employee_name and employee_gender at parse; emits only statewide elected
// constitutional officers and retained judges for the newest fiscal year.
// ---------------------------------------------------------------------------

type StatePayrollRow = {
  readonly year: number;
  readonly position: string;
  readonly annualCents: number | null;
  readonly paidCents: number | null;
};

const StoredStatePayrollSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  sourceUrl: z.url(),
  rows: z.array(
    z.object({
      year: z.number().int().min(2020).max(2100),
      position: z.string().min(1),
      annualCents: z.number().int().positive().nullable(),
      paidCents: z.number().int().positive().nullable(),
    }),
  ),
});

const IA_ELECTED_POSITIONS: ReadonlyMap<
  string,
  { readonly canonical: string; readonly departmentPattern?: RegExp }
> = new Map([
  ['GOVERNOR', { canonical: 'Governor', departmentPattern: /^GOVERNOR$/iu }],
  ['LIEUTENANT GOVERNOR', { canonical: 'Lieutenant Governor', departmentPattern: /^GOVERNOR$/iu }],
  ['SECRETARY OF STATE', { canonical: 'Secretary of State', departmentPattern: /^STATE$/iu }],
  ['STATE AUDITOR', { canonical: 'Auditor of State', departmentPattern: /^AUDITOR$/iu }],
  ['TREASURER OF STATE', { canonical: 'Treasurer of State', departmentPattern: /^TREASURER$/iu }],
  [
    'SECRETARY OF AGRICULTURE',
    { canonical: 'Secretary of Agriculture', departmentPattern: /^AGRICULTURE/iu },
  ],
  [
    'ATTORNEY GENERAL',
    { canonical: 'Attorney General', departmentPattern: /^ATTORNEY GENERAL$/iu },
  ],
  [
    'CHIEF JUSTICE SUPREME COURT',
    { canonical: 'Supreme Court Justice', departmentPattern: /^JUDICIAL$/iu },
  ],
  [
    'SUPREME COURT JUSTICE',
    { canonical: 'Supreme Court Justice', departmentPattern: /^JUDICIAL$/iu },
  ],
  [
    'CHIEF JUDGE APPELLATE COURT',
    { canonical: 'Court of Appeals Judge', departmentPattern: /^JUDICIAL$/iu },
  ],
  [
    'APPELLATE COURT JUDGE',
    { canonical: 'Court of Appeals Judge', departmentPattern: /^JUDICIAL$/iu },
  ],
  [
    'CHIEF DISTRICT COURT JUDGE',
    { canonical: 'District Court Judge', departmentPattern: /^JUDICIAL$/iu },
  ],
  [
    'DISTRICT COURT JUDGE',
    { canonical: 'District Court Judge', departmentPattern: /^JUDICIAL$/iu },
  ],
]);

export const IA_SALARY_BOOK_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'Governor', office_type_id: 'governor', title_contains: null },
  {
    position: 'Lieutenant Governor',
    office_type_id: 'statewide-executive-other',
    title_contains: 'Lieutenant Governor',
  },
  { position: 'Secretary of State', office_type_id: 'secretary-of-state', title_contains: null },
  {
    position: 'Auditor of State',
    office_type_id: 'statewide-executive-other',
    title_contains: 'Auditor of State',
  },
  { position: 'Treasurer of State', office_type_id: 'state-treasurer', title_contains: null },
  {
    position: 'Secretary of Agriculture',
    office_type_id: 'statewide-executive-other',
    title_contains: 'Secretary of Agriculture',
  },
  { position: 'Attorney General', office_type_id: 'attorney-general', title_contains: null },
  {
    position: 'Supreme Court Justice',
    office_type_id: 'state-appellate-judge',
    title_contains: 'Supreme Court',
  },
  {
    position: 'Court of Appeals Judge',
    office_type_id: 'state-appellate-judge',
    title_contains: 'Court of Appeals',
  },
  {
    position: 'District Court Judge',
    office_type_id: 'trial-judge',
    title_contains: 'District Court',
  },
]);

/** Parses an Iowa Salary Book base salary string such as `"$130,000.00 YR"` or `"$130,000.00"`. */
export function parseIaBaseSalaryAnnualCents(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  if (trimmed === '' || trimmed.includes('HR') || trimmed.includes('DAY')) return null;
  const match = /\$?\s*([\d,]+(?:\.\d{1,2})?)/u.exec(trimmed);
  if (match?.[1] === undefined) return null;
  const dollars = Number(match[1].replaceAll(',', ''));
  if (!Number.isFinite(dollars) || dollars <= 0) return null;
  if (trimmed.includes('BW')) return Math.round(dollars * 26 * 100);
  if (trimmed.includes('MO')) return Math.round(dollars * 12 * 100);
  return Math.round(dollars * 100);
}

/**
 * Streams Iowa Salary Book NDJSON lines and keeps only elected constitutional officers and
 * retained judges for the newest fiscal year present, dropping every personal name immediately.
 */
export async function parseIaSalaryBookNdjson(
  stream: Readable,
): Promise<{ readonly year: number; readonly rows: readonly StatePayrollRow[] } | null> {
  const byYear = new Map<number, StatePayrollRow[]>();
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (trimmed === '' || !trimmed.startsWith('{')) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    const yr = Number(obj['fiscal_year']);
    if (!Number.isInteger(yr) || yr < PAY_FIRST_YEAR || yr > 2100) continue;
    const rawPos =
      typeof obj['employee_position'] === 'string'
        ? obj['employee_position'].trim().toUpperCase()
        : '';
    const spec = IA_ELECTED_POSITIONS.get(rawPos);
    if (spec === undefined) continue;
    const dept = typeof obj['department_name'] === 'string' ? obj['department_name'].trim() : '';
    if (spec.departmentPattern !== undefined && !spec.departmentPattern.test(dept)) continue;

    const annualCents = parseIaBaseSalaryAnnualCents(obj['employee_base_salary']);
    const rawPaid = Number(obj['employee_salary']);
    const paidCents = Number.isFinite(rawPaid) && rawPaid > 0 ? Math.round(rawPaid * 100) : null;
    if (annualCents === null && paidCents === null) continue;

    const list = byYear.get(yr) ?? [];
    list.push({ year: yr, position: spec.canonical, annualCents, paidCents });
    byYear.set(yr, list);
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const newest = years[0];
  if (newest === undefined) return null;
  const rows = byYear.get(newest) ?? [];
  return rows.length === 0 ? null : { year: newest, rows };
}

/** Parses a downloaded Iowa Salary Book zip (or plain NDJSON) buffer. */
export async function parseIaSalaryBookBytes(
  bytes: Uint8Array,
): Promise<{ readonly year: number; readonly rows: readonly StatePayrollRow[] } | null> {
  const isZip = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) {
    return parseIaSalaryBookNdjson(Readable.from([bytes]));
  }
  const temp = await toTempFile(Readable.from([bytes]), '.zip');
  try {
    const entries = await listZip(temp.path);
    const jsonEntry = entries.find((e) => /\.json$/iu.test(e.name));
    if (jsonEntry === undefined) return null;
    const entryStream = await openZipEntry(temp.path, jsonEntry.name);
    return await parseIaSalaryBookNdjson(entryStream);
  } finally {
    await temp.remove();
  }
}

export const iaStateSalaryBookRegister: PayRegister = {
  id: IA_SALARY_BOOK_ID,
  states: ['IA'],
  async fetch(ctx: RunContext): Promise<RegisterEdition | null> {
    const res = await ctx.fetcher.fetch({
      url: IA_SALARY_BOOK_URL,
      class: 'api',
      state: 'IA',
      maxBytes: MAX_IA_ZIP_BYTES,
    });
    if (res.kind !== 'ok' || res.status !== 200) {
      ctx.log.warn('pay_register.zero_rows', {
        register: IA_SALARY_BOOK_ID,
        state: 'IA',
        reason: 'ia_salary_book_fetch_failed',
      });
      return null;
    }
    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) return null;
    const parsed = await parseIaSalaryBookBytes(bytes);
    if (parsed === null || parsed.rows.length === 0) {
      ctx.log.warn('pay_register.zero_rows', {
        register: IA_SALARY_BOOK_ID,
        state: 'IA',
        reason: 'ia_salary_book_zero_rows',
      });
      return null;
    }
    await ctx.bucket.putBytes(
      IA_STORED_KEY,
      Buffer.from(
        JSON.stringify({ year: parsed.year, sourceUrl: IA_SALARY_BOOK_URL, rows: parsed.rows }),
        'utf8',
      ),
      'application/json; charset=utf-8',
    );
    return {
      edition: `FY${String(parsed.year)}`,
      downloaded_on: ctx.today,
      source_url: IA_SALARY_BOOK_URL,
    };
  },
  async *rows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
    if (state !== 'IA') return;
    const bytes = await ctx.bucket.getBytes(IA_STORED_KEY);
    if (bytes === null) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    } catch {
      return;
    }
    const checked = StoredStatePayrollSchema.safeParse(parsed);
    if (!checked.success) return;
    for (const row of checked.data.rows) {
      yield {
        year: row.year,
        unit: { state: 'IA' },
        position: row.position,
        annual_observed: true,
        rate:
          row.annualCents === null
            ? null
            : { kind: 'salary', amount_cents: row.annualCents, period: 'year' },
        paid_cents: row.paidCents,
        health_cents: null,
        retirement_cents: null,
        source_url: checked.data.sourceUrl,
      };
    }
  },
  titleMap(): Promise<readonly TitleMapRow[]> {
    return Promise.resolve(IA_SALARY_BOOK_TITLE_MAP);
  },
};

// ---------------------------------------------------------------------------
// Minnesota Management and Budget (MMB) TransparencyMN State Payroll XLSX
// https://mn.gov/mmb-stat/transparency/employee-salary-data/fiscal-year-{year}.xlsx
// Reads FY{yy} HR INFO + FY{yy} EARNINGS directly from the OOXML zip archive,
// dropping EMPLOYEE_NAME immediately, and emits constitutional officers & judges.
// ---------------------------------------------------------------------------

export function mnMmbPayrollUrl(fiscalYear: number): string {
  return `${MN_MMB_PAYROLL_BASE_URL}/fiscal-year-${String(fiscalYear)}.xlsx`;
}

const MN_ELECTED_TITLES: ReadonlyMap<
  string,
  { readonly canonical: string; readonly agencyPattern?: RegExp }
> = new Map([
  ['governor', { canonical: 'Governor', agencyPattern: /governor/iu }],
  ['lt governor', { canonical: 'Lieutenant Governor', agencyPattern: /governor/iu }],
  [
    'secretary of state',
    { canonical: 'Secretary of State', agencyPattern: /secretary of state/iu },
  ],
  ['state auditor', { canonical: 'State Auditor', agencyPattern: /state auditor/iu }],
  ['attorney general', { canonical: 'Attorney General', agencyPattern: /attorney general/iu }],
  ['jud sc chief justice', { canonical: 'Chief Justice of the Supreme Court' }],
  ['jud sc associate justice', { canonical: 'Associate Justice of the Supreme Court' }],
  ['jud court of appeals judge', { canonical: 'Court of Appeals Judge' }],
  ['jud district court chief judge', { canonical: 'District Court Judge' }],
  ['jud district court judge', { canonical: 'District Court Judge' }],
]);

export const MN_MMB_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'Governor', office_type_id: 'governor', title_contains: null },
  {
    position: 'Lieutenant Governor',
    office_type_id: 'statewide-executive-other',
    title_contains: 'Lieutenant Governor',
  },
  { position: 'Secretary of State', office_type_id: 'secretary-of-state', title_contains: null },
  {
    position: 'State Auditor',
    office_type_id: 'statewide-executive-other',
    title_contains: 'State Auditor',
  },
  { position: 'Attorney General', office_type_id: 'attorney-general', title_contains: null },
  {
    position: 'Chief Justice of the Supreme Court',
    office_type_id: 'state-appellate-judge',
    title_contains: 'Chief Justice',
  },
  {
    position: 'Associate Justice of the Supreme Court',
    office_type_id: 'state-appellate-judge',
    title_contains: 'Associate Justice',
  },
  {
    position: 'Court of Appeals Judge',
    office_type_id: 'state-appellate-judge',
    title_contains: 'Court of Appeals',
  },
  {
    position: 'District Court Judge',
    office_type_id: 'trial-judge',
    title_contains: 'District Court',
  },
]);

async function readStreamUtf8(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function decodeXml(raw: string): string {
  return raw
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replace(/&#(\d+);/gu, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
}

function readSharedStringsXml(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gu;
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gu;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const inner = m[1] ?? '';
    let combined = '';
    tRe.lastIndex = 0;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(inner)) !== null) {
      combined += decodeXml(tm[1] ?? '');
    }
    out.push(combined);
  }
  return out;
}

function extractSheetPaths(workbookXml: string, relsXml: string): ReadonlyMap<string, string> {
  const relMap = new Map<string, string>();
  const relRe = /<Relationship\b([^>]+)\/?>/gu;
  let rmMatch: RegExpExecArray | null;
  while ((rmMatch = relRe.exec(relsXml)) !== null) {
    const attrs = rmMatch[1] ?? '';
    const id = /\bId="([^"]+)"/u.exec(attrs)?.[1];
    const target = /\bTarget="([^"]+)"/u.exec(attrs)?.[1];
    if (id !== undefined && target !== undefined) relMap.set(id, target);
  }
  const sheets = new Map<string, string>();
  const sheetRe = /<sheet\b([^>]+)\/?>/gu;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(workbookXml)) !== null) {
    const attrs = sm[1] ?? '';
    const name = /\bname="([^"]+)"/u.exec(attrs)?.[1];
    const rid = /\br:id="([^"]+)"/u.exec(attrs)?.[1];
    if (name === undefined || rid === undefined) continue;
    const target = relMap.get(rid);
    if (target === undefined) continue;
    const clean = target.replace(/^\/+/u, '');
    sheets.set(name, clean.startsWith('xl/') ? clean : `xl/${clean}`);
  }
  return sheets;
}

function parseXmlRow(rowXml: string, sharedStrings: readonly string[]): Map<string, string> {
  const cells = new Map<string, string>();
  const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/gu;
  let cm: RegExpExecArray | null;
  while ((cm = cellRe.exec(rowXml)) !== null) {
    const attrs = cm[1] ?? '';
    const body = cm[2] ?? '';
    const col = /\br="([A-Z]+)\d+"/u.exec(attrs)?.[1];
    if (col === undefined) continue;
    const type = /\bt="([^"]+)"/u.exec(attrs)?.[1] ?? '';
    if (type === 's') {
      const idx = /<v>(\d+)<\/v>/u.exec(body)?.[1];
      if (idx !== undefined) cells.set(col, sharedStrings[Number(idx)] ?? '');
    } else if (type === 'inlineStr') {
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gu;
      let val = '';
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(body)) !== null) {
        val += decodeXml(tm[1] ?? '');
      }
      cells.set(col, val);
    } else {
      const v = /<v>([^<]+)<\/v>/u.exec(body)?.[1];
      if (v !== undefined) cells.set(col, decodeXml(v));
    }
  }
  return cells;
}

/** Converts an MN MMB compensation rate + frequency code (`A`, `B`, `H`) into annual cents. */
export function mnAnnualRateCents(
  rateRaw: string | undefined,
  freqCode: string | undefined,
): number | null {
  if (rateRaw === undefined) return null;
  const rate = Number(rateRaw.trim());
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const code = (freqCode ?? '').trim().toUpperCase();
  if (code === 'A') return Math.round(rate * 100);
  if (code === 'B') return Math.round(rate * 26 * 100);
  if (code === 'H') return Math.round(rate * 2088 * 100);
  return null;
}

/**
 * Parses an MN MMB TransparencyMN payroll `.xlsx` workbook buffer, extracting only active elected
 * constitutional officers and judges while discarding EMPLOYEE_NAME and TEMPORARY_ID from output.
 */
export async function parseMnMmbPayrollWorkbook(
  bytes: Uint8Array,
  fiscalYear: number,
): Promise<readonly StatePayrollRow[] | null> {
  const temp = await toTempFile(Readable.from([bytes]), '.xlsx');
  try {
    const workbookXml = await readStreamUtf8(await openZipEntry(temp.path, 'xl/workbook.xml'));
    const relsXml = await readStreamUtf8(
      await openZipEntry(temp.path, 'xl/_rels/workbook.xml.rels'),
    );
    const sheets = extractSheetPaths(workbookXml, relsXml);
    const hrPath = [...sheets.entries()].find(([name]) => /HR\s+INFO/iu.test(name))?.[1];
    if (hrPath === undefined) return null;
    const earningsPath = [...sheets.entries()].find(([name]) => /EARNINGS/iu.test(name))?.[1];

    let sharedStrings: string[] = [];
    try {
      sharedStrings = readSharedStringsXml(
        await readStreamUtf8(await openZipEntry(temp.path, 'xl/sharedStrings.xml')),
      );
    } catch {
      sharedStrings = [];
    }

    // Read HR INFO sheet and capture only matching active elected titles keyed by temp id.
    const hrXml = await readStreamUtf8(await openZipEntry(temp.path, hrPath));
    const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/gu;
    let colId: string | null = null;
    let colAgency: string | null = null;
    let colTitle: string | null = null;
    let colRate: string | null = null;
    let colFreq: string | null = null;
    let colActive: string | null = null;
    let headerParsed = false;

    const matched: {
      readonly tempId: string;
      readonly position: string;
      readonly annualCents: number | null;
    }[] = [];

    let rmMatch: RegExpExecArray | null;
    while ((rmMatch = rowRe.exec(hrXml)) !== null) {
      const cells = parseXmlRow(rmMatch[2] ?? '', sharedStrings);
      if (cells.size === 0) continue;
      if (!headerParsed) {
        for (const [col, val] of cells) {
          const h = val.trim().toUpperCase();
          if (h === 'TEMPORARY_ID') colId = col;
          else if (h === 'AGENCY_NAME') colAgency = col;
          else if (h === 'JOB_TITLE') colTitle = col;
          else if (h === 'COMPENSATION_RATE') colRate = col;
          else if (h === 'COMP_FREQUENCY_CODE') colFreq = col;
          else if (h.startsWith('ACTIVE_ON_JUNE_30')) colActive = col;
        }
        if (colTitle !== null) headerParsed = true;
        continue;
      }
      if (colTitle === null) continue;
      const title = (cells.get(colTitle) ?? '').trim();
      const spec = MN_ELECTED_TITLES.get(title.toLowerCase());
      if (spec === undefined) continue;
      const agency = colAgency !== null ? (cells.get(colAgency) ?? '').trim() : '';
      if (spec.agencyPattern !== undefined && !spec.agencyPattern.test(agency)) continue;
      if (colActive !== null) {
        const active = (cells.get(colActive) ?? '').trim().toUpperCase();
        if (active !== '' && active !== 'YES' && active !== 'Y') continue;
      }
      const annualCents =
        colRate !== null
          ? mnAnnualRateCents(cells.get(colRate), colFreq !== null ? cells.get(colFreq) : undefined)
          : null;
      const tempId = colId !== null ? (cells.get(colId) ?? '').trim() : '';
      matched.push({ tempId, position: spec.canonical, annualCents });
    }

    // Optional join to EARNINGS sheet for matched TEMPORARY_IDs only (tempId is discarded below).
    const earningsById = new Map<string, number>();
    if (earningsPath !== undefined && matched.length > 0) {
      const wantedIds = new Set(matched.map((m) => m.tempId).filter((id) => id !== ''));
      if (wantedIds.size > 0) {
        const earnXml = await readStreamUtf8(await openZipEntry(temp.path, earningsPath));
        let eColId: string | null = null;
        let eColReg: string | null = null;
        let eColTot: string | null = null;
        let eHeader = false;
        rowRe.lastIndex = 0;
        while ((rmMatch = rowRe.exec(earnXml)) !== null) {
          const cells = parseXmlRow(rmMatch[2] ?? '', sharedStrings);
          if (cells.size === 0) continue;
          if (!eHeader) {
            for (const [col, val] of cells) {
              const h = val.trim().toUpperCase();
              if (h === 'TEMPORARY_ID') eColId = col;
              else if (h === 'REGULAR_WAGES') eColReg = col;
              else if (h === 'TOTAL_WAGES') eColTot = col;
            }
            if (eColId !== null) eHeader = true;
            continue;
          }
          if (eColId === null) continue;
          const id = (cells.get(eColId) ?? '').trim();
          if (!wantedIds.has(id)) continue;
          const rawWages = Number(
            (eColReg !== null ? cells.get(eColReg) : undefined) ??
              (eColTot !== null ? cells.get(eColTot) : undefined) ??
              '',
          );
          if (Number.isFinite(rawWages) && rawWages > 0) {
            earningsById.set(id, Math.round(rawWages * 100));
          }
        }
      }
    }

    const out: StatePayrollRow[] = [];
    for (const item of matched) {
      const paidCents = item.tempId !== '' ? (earningsById.get(item.tempId) ?? null) : null;
      if (item.annualCents === null && paidCents === null) continue;
      out.push({
        year: fiscalYear,
        position: item.position,
        annualCents: item.annualCents,
        paidCents,
      });
    }
    return out.length === 0 ? null : out;
  } finally {
    await temp.remove();
  }
}

export const mnMmbPayrollRegister: PayRegister = {
  id: MN_MMB_PAYROLL_ID,
  states: ['MN'],
  async fetch(ctx: RunContext): Promise<RegisterEdition | null> {
    const currentYear = Number(ctx.today.slice(0, 4));
    const candidateYears = [currentYear, currentYear - 1, currentYear - 2].filter(
      (yr) => yr >= 2025,
    );
    for (const fy of candidateYears) {
      const url = mnMmbPayrollUrl(fy);
      const res = await ctx.fetcher.fetch({
        url,
        class: 'adapter',
        state: 'MN',
        maxBytes: MAX_MN_XLSX_BYTES,
      });
      if (res.kind !== 'ok' || res.status !== 200) continue;
      const bytes = await ctx.bucket.getBytes(res.cacheKey);
      if (bytes === null) continue;
      const rows = await parseMnMmbPayrollWorkbook(bytes, fy);
      if (rows === null || rows.length === 0) continue;
      await ctx.bucket.putBytes(
        MN_STORED_KEY,
        Buffer.from(JSON.stringify({ year: fy, sourceUrl: url, rows }), 'utf8'),
        'application/json; charset=utf-8',
      );
      return {
        edition: `FY${String(fy)}`,
        downloaded_on: ctx.today,
        source_url: url,
      };
    }
    ctx.log.warn('pay_register.zero_rows', {
      register: MN_MMB_PAYROLL_ID,
      state: 'MN',
      reason: 'mn_mmb_fetch_failed',
    });
    return null;
  },
  async *rows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
    if (state !== 'MN') return;
    const bytes = await ctx.bucket.getBytes(MN_STORED_KEY);
    if (bytes === null) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    } catch {
      return;
    }
    const checked = StoredStatePayrollSchema.safeParse(parsed);
    if (!checked.success) return;
    for (const row of checked.data.rows) {
      yield {
        year: row.year,
        unit: { state: 'MN' },
        position: row.position,
        annual_observed: true,
        rate:
          row.annualCents === null
            ? null
            : { kind: 'salary', amount_cents: row.annualCents, period: 'year' },
        paid_cents: row.paidCents,
        health_cents: null,
        retirement_cents: null,
        source_url: checked.data.sourceUrl,
      };
    }
  },
  titleMap(): Promise<readonly TitleMapRow[]> {
    return Promise.resolve(MN_MMB_TITLE_MAP);
  },
};

/** The registers of this module, each governed by the data/sources.yaml row of its dataset. */
export const STATE_PAYROLL_ENTRIES: readonly {
  readonly register: PayRegister;
  readonly sourceIds: readonly string[];
}[] = Object.freeze([
  ...CA_GCC_RAW_REGISTERS.map((spec) => ({
    register: caGccRawRegister(spec),
    sourceIds: [CA_GCC_RAW_DATASET],
  })),
  { register: iaStateSalaryBookRegister, sourceIds: [IA_SALARY_BOOK_ID] },
  { register: mnMmbPayrollRegister, sourceIds: [MN_MMB_PAYROLL_ID] },
]);
