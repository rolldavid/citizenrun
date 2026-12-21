// Open-data payroll registers of local governments that a state publishes for all of them
// (PIPE-pay). The California State Controller's Government Compensation in California raw export
// lists every city, county, school district and special district's positions, one row per
// employee, with a flag on elected officials. Its host refuses automated readers, so the yearly
// files are read only from the copies saved by hand and stored with `datasets seed` as editions of
// `ca-gcc-raw-export` (one edition per calendar year). Only rows flagged ElectedOfficial are kept,
// and a row is read by its header names into a register record: a person's name, an employee id
// or a department never reaches a record (D-084, D-116).
import type { Readable } from 'node:stream';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { PAY_FIRST_YEAR, loadTitleMap } from '../pay/data-files.ts';
import type { TitleMapRow } from '../pay/group.ts';
import { noRecords } from '../pay/register.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../pay/register.ts';
import type { UnitKind } from '../pay/units.ts';
import { caGccColumns, caGccRecord, exportCsvRows } from './pay/ca-gcc.ts';
import { openDatasetFile, readEditionRecord } from './dataset.ts';

export const SOURCE_IDS = ['ca-gcc-raw-export'] as const;

/** The dataset the saved raw export files are seeded into, one edition per calendar year. */
export const CA_GCC_RAW_DATASET = 'ca-gcc-raw-export';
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

/** The registers of this module, each governed by the data/sources.yaml row of its dataset. */
export const STATE_PAYROLL_ENTRIES: readonly {
  readonly register: PayRegister;
  readonly sourceIds: readonly string[];
}[] = Object.freeze(
  CA_GCC_RAW_REGISTERS.map((spec) => ({
    register: caGccRawRegister(spec),
    sourceIds: [CA_GCC_RAW_DATASET],
  })),
);
