// The Census Bureau's Annual Survey of Public Employment & Payroll (ASPEP) and Census of
// Governments Employment (CoG-E) Individual Unit Files: fixed-width records giving reported
// full-time and part-time staff totals (function 000) and staff by public service function
// (police, fire, roads, water, library, courts and more) for local governments.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import { datasetTempFile, ensureDatasetFile, readEditionRecord } from './dataset.ts';
import type { EnsureDatasetFileOptions } from './dataset.ts';

export const SOURCE_IDS = ['gov-employment', 'gov-employment-2025'] as const;

const APES_BASE = 'https://www2.census.gov/programs-surveys/apes/datasets/';

/** One Census Public Employment & Payroll Individual Unit File zip. */
export type EmploymentFileSpec = {
  readonly dataset: string;
  readonly edition: string;
  readonly year: number;
  readonly url: string;
  readonly file: string;
};

/** The employment unit files, newest first: the 2025 annual survey and the 2022 full census. */
export const EMPLOYMENT_FILES: readonly EmploymentFileSpec[] = Object.freeze([
  {
    dataset: 'gov-employment-2025',
    edition: '2025',
    year: 2025,
    url: `${APES_BASE}2025/2025_individual_unit_files.zip`,
    file: '2025_individual_unit_files.zip',
  },
  {
    dataset: 'gov-employment',
    edition: '2022',
    year: 2022,
    url: `${APES_BASE}2022/2022%20COG-E%20Individual%20Unit%20Files.zip`,
    file: '2022_COG-E_Individual_Unit_Files.zip',
  },
]);

/**
 * Fixed-width record layout of the Census Public Employment & Payroll unit files as zero-based
 * [start, end) character ranges (1-based: state 1-2, type 3, function 18-20, full-time 21-30,
 * full-time flag 32, part-time 47-56, part-time flag 58, unit ID / PID6 75-80).
 */
export const EMPLOYMENT_LAYOUT = Object.freeze({
  minRecordLength: 80,
  state: [0, 2],
  type: [2, 3],
  functionCode: [17, 20],
  fullTime: [20, 30],
  fullTimeFlag: [31, 32],
  partTime: [46, 56],
  partTimeFlag: [57, 58],
  pid6: [74, 80],
} as const);

/** Data flags indicating reported (non-imputed) employment counts. Imputed flags: A B D G J P Q X. */
export const REPORTED_STAFF_FLAGS: ReadonlySet<string> = new Set([
  'C',
  'K',
  'R',
  'T',
  'U',
  'V',
  'Z',
]);

/**
 * Data flags accepted for function 029 (Other Government Administration) part-time rules.
 * Excludes 'T', which is accepted only on whole-government total rows (function 000).
 */
export const LINE_029_REPORTED_FLAGS: ReadonlySet<string> = new Set(['C', 'K', 'R', 'U', 'V', 'Z']);

/** Function code for whole-government total employment. */
export const TOTAL_STAFF_FUNCTION = '000';

/** Function code for Other Government Administration (elected officials and central staff). */
export const GOV_ADMIN_FUNCTION = '029';

/** Service categories mapped from 3-digit Census employment function codes. */
export type EmploymentService =
  | 'airport'
  | 'courts'
  | 'electric'
  | 'fire'
  | 'gas'
  | 'health'
  | 'hospital'
  | 'housing'
  | 'jail'
  | 'library'
  | 'parks'
  | 'police'
  | 'roads'
  | 'sewer'
  | 'transit'
  | 'trash'
  | 'water'
  | 'welfare';

/** Maps 3-digit Census employment function codes to normalized service keys. */
export const EMPLOYMENT_SERVICE_FUNCTIONS: Readonly<Record<string, EmploymentService>> =
  Object.freeze({
    '001': 'airport',
    '005': 'jail',
    '024': 'fire',
    '124': 'fire',
    '025': 'courts',
    '032': 'health',
    '040': 'hospital',
    '044': 'roads',
    '050': 'housing',
    '052': 'library',
    '061': 'parks',
    '062': 'police',
    '162': 'police',
    '079': 'welfare',
    '080': 'sewer',
    '081': 'trash',
    '091': 'water',
    '092': 'electric',
    '093': 'gas',
    '094': 'transit',
  });

/** A line or a zip that does not follow the recorded Census employment layout. */
export class GovEmploymentLayoutError extends Error {
  override readonly name = 'GovEmploymentLayoutError';
}

/** One parsed fixed-width line from a Census employment individual unit file. */
export type EmploymentLine = {
  /** Two-digit Census state code (cols 1-2). */
  readonly stateCode: string;
  /** Unit type: 0 state, 1 county, 2 city, 3 township, 4 special district, 5 school district. */
  readonly type: number;
  /** Six-digit Census unit ID (PID6, cols 75-80). */
  readonly pid6: string;
  /** Three-digit Census employment function code (cols 18-20; 000 = total). */
  readonly functionCode: string;
  readonly fullTime: number;
  readonly fullTimeFlag: string;
  readonly partTime: number;
  readonly partTimeFlag: string;
  /** True when both full-time and part-time flags are in REPORTED_STAFF_FLAGS. */
  readonly reported: boolean;
};

const TWO_DIGITS = /^\d{2}$/;
const ONE_DIGIT = /^\d$/;
const SIX_DIGITS = /^\d{6}$/;
const THREE_DIGITS = /^\d{3}$/;
const COUNT = /^ *\d+$/;
const FLAG = /^[A-Z ]$/;

const DATA_ENTRY = /(?:^|\/)\d{2}empst[^/]*\.txt$/i;

const slice = (line: string, [start, end]: readonly [number, number]): string =>
  line.slice(start, end);

function lines(body: Readable): AsyncIterable<string> {
  return createInterface({ input: body, crlfDelay: Infinity });
}

/**
 * Streams a Census Public Employment & Payroll unit data file, yielding one EmploymentLine per
 * non-blank record. Throws GovEmploymentLayoutError with the 1-based line number on layout drift.
 */
export async function* readEmploymentLines(body: Readable): AsyncIterable<EmploymentLine> {
  const L = EMPLOYMENT_LAYOUT;
  let lineNumber = 0;
  for await (const line of lines(body)) {
    lineNumber += 1;
    if (line.trim() === '') continue;
    if (line.length < L.minRecordLength) {
      throw new GovEmploymentLayoutError(
        `employment file line ${String(lineNumber)} is shorter than ${String(L.minRecordLength)} characters`,
      );
    }
    const stateCode = slice(line, L.state);
    const typeText = slice(line, L.type);
    const functionCode = slice(line, L.functionCode);
    const fullText = slice(line, L.fullTime);
    const fullTimeFlag = slice(line, L.fullTimeFlag);
    const partText = slice(line, L.partTime);
    const partTimeFlag = slice(line, L.partTimeFlag);
    const pid6 = slice(line, L.pid6);

    if (
      !TWO_DIGITS.test(stateCode) ||
      !ONE_DIGIT.test(typeText) ||
      !THREE_DIGITS.test(functionCode) ||
      !COUNT.test(fullText) ||
      !FLAG.test(fullTimeFlag) ||
      !COUNT.test(partText) ||
      !FLAG.test(partTimeFlag) ||
      !SIX_DIGITS.test(pid6)
    ) {
      throw new GovEmploymentLayoutError(
        `employment file line ${String(lineNumber)} is not of the layout`,
      );
    }

    const fullTime = Number(fullText.trim());
    const partTime = Number(partText.trim());
    if (!Number.isSafeInteger(fullTime) || !Number.isSafeInteger(partTime)) {
      throw new GovEmploymentLayoutError(
        `employment file line ${String(lineNumber)}: count out of range`,
      );
    }

    yield {
      stateCode,
      type: Number(typeText),
      pid6,
      functionCode,
      fullTime,
      fullTimeFlag,
      partTime,
      partTimeFlag,
      reported: REPORTED_STAFF_FLAGS.has(fullTimeFlag) && REPORTED_STAFF_FLAGS.has(partTimeFlag),
    };
  }
}

/** Reported full-time and part-time staff counts. */
export type StaffCount = {
  readonly fullTime: number;
  readonly partTime: number;
  readonly total: number;
};

/** Reported staff counts for one service (combining split codes such as police 062+162, fire 024+124). */
export type ServiceStaffCount = StaffCount & {
  readonly service: EmploymentService;
  readonly functionCodes: readonly string[];
};

/** Aggregated reported employment for one local government in one survey/census year. */
export type UnitEmployment = {
  readonly stateCode: string;
  readonly type: number;
  readonly pid6: string;
  readonly year: number;
  /** Whole-government reported total (function 000), or null when not reported; zero is a valid count. */
  readonly total: StaffCount | null;
  /**
   * Reported Other Government Administration (function 029: elected officials and central staff)
   * using LINE_029_REPORTED_FLAGS, or null when absent or imputed; zero is a valid count.
   */
  readonly govAdmin?: StaffCount | null;
  /** Reported staff counts by service (only services with total > 0 and no imputed component). */
  readonly services: ReadonlyMap<EmploymentService, ServiceStaffCount>;
};

export type EmploymentFileSums = {
  /** Keyed by PID6. */
  readonly units: ReadonlyMap<string, UnitEmployment>;
  readonly lines: number;
  /** Total local-unit lines skipped because a flag was imputed or unrecognized. */
  readonly skippedImputed: number;
  /** Total lines skipped because they belonged to national (00) or state (type 0) records. */
  readonly skippedNonLocal: number;
};

type ServiceAccumulator = {
  fullTime: number;
  partTime: number;
  codes: Set<string>;
  hasImputedComponent: boolean;
};

type UnitAccumulator = {
  stateCode: string;
  type: number;
  pid6: string;
  total: StaffCount | null;
  govAdmin: StaffCount | null;
  services: Map<EmploymentService, ServiceAccumulator>;
};

/**
 * Streams employment lines and aggregates reported whole-government totals (`000`) and reported
 * per-service counts for local governments (types 1..5, state code != 00). For multi-code
 * services like police (`062` + `162`) and fire (`024` + `124`), combines the lines only when
 * every present component line for that service is reported (if one component is imputed, the
 * combined service count is omitted rather than emitting a partial figure).
 */
export async function sumEmploymentFile(
  items: AsyncIterable<EmploymentLine>,
  year: number,
): Promise<EmploymentFileSums> {
  const raw = new Map<string, UnitAccumulator>();
  let lineCount = 0;
  let skippedImputed = 0;
  let skippedNonLocal = 0;

  for await (const line of items) {
    lineCount += 1;
    if (line.stateCode === '00' || line.type < 1 || line.type > 5) {
      skippedNonLocal += 1;
      continue;
    }

    const service = Object.hasOwn(EMPLOYMENT_SERVICE_FUNCTIONS, line.functionCode)
      ? EMPLOYMENT_SERVICE_FUNCTIONS[line.functionCode]
      : undefined;

    if (!line.reported) {
      skippedImputed += 1;
      // Record an imputed component on multi-code services (e.g. police 062/162, fire 024/124)
      // so we never emit a partially-imputed combined service total.
      if (service !== undefined) {
        let unit = raw.get(line.pid6);
        if (unit === undefined) {
          unit = {
            stateCode: line.stateCode,
            type: line.type,
            pid6: line.pid6,
            total: null,
            govAdmin: null,
            services: new Map(),
          };
          raw.set(line.pid6, unit);
        }
        let acc = unit.services.get(service);
        if (acc === undefined) {
          acc = { fullTime: 0, partTime: 0, codes: new Set(), hasImputedComponent: true };
          unit.services.set(service, acc);
        } else {
          acc.hasImputedComponent = true;
        }
      }
      continue;
    }

    if (
      line.functionCode !== TOTAL_STAFF_FUNCTION &&
      line.functionCode !== GOV_ADMIN_FUNCTION &&
      service === undefined
    ) {
      continue;
    }

    if (
      line.functionCode === GOV_ADMIN_FUNCTION &&
      (!LINE_029_REPORTED_FLAGS.has(line.fullTimeFlag) ||
        !LINE_029_REPORTED_FLAGS.has(line.partTimeFlag))
    ) {
      continue;
    }

    let unit = raw.get(line.pid6);
    if (unit === undefined) {
      unit = {
        stateCode: line.stateCode,
        type: line.type,
        pid6: line.pid6,
        total: null,
        govAdmin: null,
        services: new Map(),
      };
      raw.set(line.pid6, unit);
    }

    if (line.functionCode === TOTAL_STAFF_FUNCTION) {
      // A zero total is a valid reported answer for a small municipality or special district.
      unit.total = {
        fullTime: line.fullTime,
        partTime: line.partTime,
        total: line.fullTime + line.partTime,
      };
    } else if (line.functionCode === GOV_ADMIN_FUNCTION) {
      // Zero full-time on function 029 is a valid reported count for part-time local boards.
      unit.govAdmin = {
        fullTime: line.fullTime,
        partTime: line.partTime,
        total: line.fullTime + line.partTime,
      };
    } else if (service !== undefined) {
      let acc = unit.services.get(service);
      if (acc === undefined) {
        acc = { fullTime: 0, partTime: 0, codes: new Set(), hasImputedComponent: false };
        unit.services.set(service, acc);
      }
      acc.fullTime += line.fullTime;
      acc.partTime += line.partTime;
      acc.codes.add(line.functionCode);
    }
  }

  const units = new Map<string, UnitEmployment>();
  for (const [pid6, acc] of raw) {
    const services = new Map<EmploymentService, ServiceStaffCount>();
    for (const [service, svc] of acc.services) {
      if (svc.hasImputedComponent) continue;
      const total = svc.fullTime + svc.partTime;
      if (total <= 0) continue;
      services.set(service, {
        service,
        fullTime: svc.fullTime,
        partTime: svc.partTime,
        total,
        functionCodes: [...svc.codes].sort(),
      });
    }
    if (acc.total !== null || acc.govAdmin !== null || services.size > 0) {
      units.set(pid6, {
        stateCode: acc.stateCode,
        type: acc.type,
        pid6: acc.pid6,
        year,
        total: acc.total,
        govAdmin: acc.govAdmin,
        services,
      });
    }
  }

  return { units, lines: lineCount, skippedImputed, skippedNonLocal };
}

/** Reads and sums the fixed-width employment data file inside a stored Census zip archive. */
export async function sumEmploymentZip(path: string, year: number): Promise<EmploymentFileSums> {
  const entries = await listZip(path);
  const data = entries.filter((entry) => DATA_ENTRY.test(entry.name));
  const [dataEntry] = data;
  if (dataEntry === undefined || data.length !== 1) {
    throw new GovEmploymentLayoutError('the employment zip does not hold one data file');
  }
  return sumEmploymentFile(readEmploymentLines(await openZipEntry(path, dataEntry.name)), year);
}

/** One employment file read in a pipeline run, with its dataset spec and check timestamp. */
export type ReadEmploymentFile = {
  readonly spec: EmploymentFileSpec;
  readonly sums: EmploymentFileSums;
  readonly checkedAt: string;
};

/** One year's reported staff observation with source metadata. */
export type StaffYearEntry = StaffCount & {
  readonly year: number;
  readonly dataset: string;
  readonly sourceUrl: string;
  readonly checkedAt: string;
};

/** One year's reported service staff observation with source metadata. */
export type ServiceStaffYearEntry = ServiceStaffCount & {
  readonly year: number;
  readonly dataset: string;
  readonly sourceUrl: string;
  readonly checkedAt: string;
};

/** Merged employment record for a local government across survey/census years: newest year wins. */
export type MergedUnitStaff = {
  readonly stateCode: string;
  readonly type: number;
  readonly pid6: string;
  /** Newest reported whole-government total, or null if none reported. */
  readonly total: StaffYearEntry | null;
  /** All reported whole-government totals, newest first. */
  readonly totalHistory: readonly StaffYearEntry[];
  /** Newest reported Other Government Administration (function 029) count, or null if none reported. */
  readonly govAdmin?: StaffYearEntry | null;
  /** All reported function 029 counts, newest first. */
  readonly govAdminHistory?: readonly StaffYearEntry[];
  /** Newest reported staff count per service. */
  readonly services: ReadonlyMap<EmploymentService, ServiceStaffYearEntry>;
  /** All reported service counts per service, newest first. */
  readonly serviceHistory: ReadonlyMap<EmploymentService, readonly ServiceStaffYearEntry[]>;
};

/**
 * Merges reported staff counts across multiple Census employment editions (e.g. 2025 survey and
 * 2022 full census). The newest reported year wins independently for whole-government totals and
 * for each service, while older years are retained in history. Absence in a survey year never
 * erases a census-year unit.
 */
export function mergeEmploymentYears(
  files: readonly ReadEmploymentFile[],
): ReadonlyMap<string, MergedUnitStaff> {
  const ordered = [...files].sort((a, b) => b.spec.year - a.spec.year);
  const grouped = new Map<
    string,
    {
      stateCode: string;
      type: number;
      pid6: string;
      totalsByYear: Map<number, StaffYearEntry>;
      govAdminByYear: Map<number, StaffYearEntry>;
      servicesByKey: Map<EmploymentService, Map<number, ServiceStaffYearEntry>>;
    }
  >();

  for (const file of ordered) {
    for (const [pid6, unit] of file.sums.units) {
      let entry = grouped.get(pid6);
      if (entry === undefined) {
        entry = {
          stateCode: unit.stateCode,
          type: unit.type,
          pid6: unit.pid6,
          totalsByYear: new Map(),
          govAdminByYear: new Map(),
          servicesByKey: new Map(),
        };
        grouped.set(pid6, entry);
      }
      if (unit.total !== null && !entry.totalsByYear.has(unit.year)) {
        entry.totalsByYear.set(unit.year, {
          ...unit.total,
          year: unit.year,
          dataset: file.spec.dataset,
          sourceUrl: file.spec.url,
          checkedAt: file.checkedAt,
        });
      }
      if (
        unit.govAdmin !== undefined &&
        unit.govAdmin !== null &&
        !entry.govAdminByYear.has(unit.year)
      ) {
        entry.govAdminByYear.set(unit.year, {
          ...unit.govAdmin,
          year: unit.year,
          dataset: file.spec.dataset,
          sourceUrl: file.spec.url,
          checkedAt: file.checkedAt,
        });
      }
      for (const [service, count] of unit.services) {
        let byYear = entry.servicesByKey.get(service);
        if (byYear === undefined) {
          byYear = new Map();
          entry.servicesByKey.set(service, byYear);
        }
        if (!byYear.has(unit.year)) {
          byYear.set(unit.year, {
            ...count,
            year: unit.year,
            dataset: file.spec.dataset,
            sourceUrl: file.spec.url,
            checkedAt: file.checkedAt,
          });
        }
      }
    }
  }

  const out = new Map<string, MergedUnitStaff>();
  for (const [pid6, entry] of grouped) {
    const totalHistory = [...entry.totalsByYear.values()].sort((a, b) => b.year - a.year);
    const govAdminHistory = [...entry.govAdminByYear.values()].sort((a, b) => b.year - a.year);
    const services = new Map<EmploymentService, ServiceStaffYearEntry>();
    const serviceHistory = new Map<EmploymentService, readonly ServiceStaffYearEntry[]>();
    for (const [service, byYear] of entry.servicesByKey) {
      const history = [...byYear.values()].sort((a, b) => b.year - a.year);
      const newest = history[0];
      if (newest !== undefined) {
        services.set(service, newest);
        serviceHistory.set(service, history);
      }
    }
    out.set(pid6, {
      stateCode: entry.stateCode,
      type: entry.type,
      pid6: entry.pid6,
      total: totalHistory[0] ?? null,
      totalHistory,
      govAdmin: govAdminHistory[0] ?? null,
      govAdminHistory,
      services,
      serviceHistory,
    });
  }
  return out;
}

export type GovEmploymentInputs = {
  /** The employment unit files read, newest first. */
  readonly files: readonly ReadEmploymentFile[];
  /** Merged staff counts across all read files, keyed by PID6. */
  readonly merged: ReadonlyMap<string, MergedUnitStaff>;
  /** Dataset editions read, for stage `_meta.json`. */
  readonly used: readonly (readonly [string, string])[];
};

const ZIP_TYPE = /^application\/(zip|x-zip-compressed|octet-stream)\b/i;

async function obtain(ctx: RunContext, opts: EnsureDatasetFileOptions): Promise<string | null> {
  const result = await ensureDatasetFile(ctx, opts);
  if ('key' in result) return result.key;
  const reason = 'needsSeed' in result ? 'needs_seed' : result.failed;
  const record = await readEditionRecord(ctx, opts.dataset, opts.edition);
  const key = bucketKeys.dataset(opts.dataset, opts.edition, opts.file);
  if (
    record?.files.some((file) => file.name === opts.file) === true &&
    (await ctx.bucket.head(key)) !== null
  ) {
    ctx.log.warn('dataset.previous_file', { dataset: opts.dataset, edition: opts.edition, reason });
    return key;
  }
  ctx.log.warn('gov_employment.unavailable', {
    dataset: opts.dataset,
    edition: opts.edition,
    reason,
  });
  return null;
}

async function checkedAtOf(ctx: RunContext, dataset: string, edition: string): Promise<string> {
  const record = await readEditionRecord(ctx, dataset, edition);
  const day = record === null ? ctx.today : (record.confirmed_on ?? record.downloaded_on);
  return `${day}T00:00:00.000Z`;
}

async function loadGovEmployment(ctx: RunContext): Promise<GovEmploymentInputs> {
  const files: ReadEmploymentFile[] = [];
  const used: [string, string][] = [];
  for (const spec of EMPLOYMENT_FILES) {
    const key = await obtain(ctx, {
      dataset: spec.dataset,
      edition: spec.edition,
      url: spec.url,
      file: spec.file,
      expectContentType: ZIP_TYPE,
    });
    if (key === null) continue;
    const temp = await datasetTempFile(ctx, key, '.zip');
    let sums: EmploymentFileSums;
    try {
      sums = await sumEmploymentZip(temp.path, spec.year);
    } finally {
      await temp.remove();
    }
    ctx.log.info('gov_employment.read', {
      dataset: spec.dataset,
      lines: sums.lines,
      units: sums.units.size,
      skippedImputed: sums.skippedImputed,
    });
    const checkedAt = await checkedAtOf(ctx, spec.dataset, spec.edition);
    files.push({ spec, sums, checkedAt });
    used.push([spec.dataset, spec.edition]);
  }
  return { files, merged: mergeEmploymentYears(files), used };
}

const runInputs = new WeakMap<RunContext, Promise<GovEmploymentInputs>>();

/** Reads the Census employment unit files once per run, falling back to stored copies when offline. */
export function readGovEmployment(ctx: RunContext): Promise<GovEmploymentInputs> {
  let found = runInputs.get(ctx);
  if (found === undefined) {
    found = loadGovEmployment(ctx);
    runInputs.set(ctx, found);
  }
  return found;
}
