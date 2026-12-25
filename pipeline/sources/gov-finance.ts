// The Census Bureau's government finance files read for budgets (PIPE-budgets, D-942 O-H): the
// Individual Unit Files of the 2022 census and of the annual surveys after it (the 2022 zip's
// state by level file is the aggregate check's reference), the 2022 table of state and local
// finances by level of government and by state (recorded beside it), and the fiscal year 2022
// school system finance unit file (the method check).
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { readXlsxSheets } from '../lib/xlsx.ts';
import type { XlsxValue } from '../lib/xlsx.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import {
  GOV_FINANCE_ITEMS,
  financeFunctionCode,
  isFunctionExpenditureCode,
} from '../stages/base/finance-items.ts';
import {
  datasetTempFile,
  ensureDatasetFile,
  openDatasetFile,
  readEditionRecord,
} from './dataset.ts';
import type { EnsureDatasetFileOptions } from './dataset.ts';
import { SCHOOL_FINANCE_HEADER } from './school-finance.ts';

export const SOURCE_IDS = [
  'gov-finance',
  'gov-finance-2023',
  'gov-finance-2024',
  'gov-finance-summary-2022',
  'school-finance-2022',
] as const;

const TABLES = 'https://www2.census.gov/programs-surveys/gov-finances/tables/';

/** One Individual Unit File zip: its dataset row, its year and where its two text files are. */
export type UnitFileSpec = {
  readonly dataset: string;
  readonly edition: string;
  readonly year: number;
  readonly url: string;
  readonly file: string;
};

/** The unit files, newest first: the 2022 census and the two annual surveys after it. */
export const UNIT_FILES: readonly UnitFileSpec[] = [
  {
    dataset: 'gov-finance-2024',
    edition: '2024',
    year: 2024,
    url: `${TABLES}2024/2024_Individual_Unit_Files.zip`,
    file: '2024_Individual_Unit_Files.zip',
  },
  {
    dataset: 'gov-finance-2023',
    edition: '2023',
    year: 2023,
    url: `${TABLES}2023/2023_Individual_Unit_Files.zip`,
    file: '2023_Individual_Unit_Files.zip',
  },
  {
    dataset: 'gov-finance',
    edition: '2022',
    year: 2022,
    url: `${TABLES}2022/2022_Individual_Unit_File.zip`,
    file: '2022_Individual_Unit_File.zip',
  },
];

/** The census year: the year the aggregate and method checks are made in. */
export const CENSUS_YEAR = 2022;

/**
 * The data file's record layout, from the zip's technical documentation ("Rec Length 32
 * characters"), as zero-based [start, end) character ranges. Amounts are "in thousands of
 * dollars; 1027008 represents $1,027,008,000", signed.
 */
export const UNIT_FILE_LAYOUT = Object.freeze({
  recordLength: 32,
  id: [0, 12],
  state: [0, 2],
  type: [2, 3],
  pid6: [6, 12],
  item: [12, 15],
  amount: [15, 27],
  year: [27, 31],
  flag: [31, 33],
  units: 'thousands',
  centsPerUnit: 100_000,
} as const);

/** The unit list (`Fin_PID_<year>.txt`, 146 characters): the ID at positions 1 to 12. */
export const PID_FILE_LAYOUT = Object.freeze({ recordLength: 146, id: [0, 12] } as const);

/** The data file and the unit list inside a unit file zip, by name. */
const DATA_ENTRY = /^[^/]+\/\d{4}FinEstDAT_[^/]*\.txt$/;
const PID_ENTRY = /^[^/]+\/Fin_PID_\d{4}\.txt$/;

/** A line or a zip that does not follow the recorded layout. */
export class GovFinanceLayoutError extends Error {
  override readonly name = 'GovFinanceLayoutError';
}

/** One amount of one item code for one government. */
export type ItemLine = {
  readonly id: string;
  readonly fips: string;
  /** 0 state, 1 county, 2 city, 3 township, 4 special district, 5 school district. */
  readonly type: number;
  readonly pid6: string;
  readonly item: string;
  /** The 2-digit function code after the object letter, or null for debt codes. */
  readonly functionCode: string | null;
  readonly amountThousands: number;
  readonly amountCents: number;
  readonly year: number;
  /** Position 32 (1-2 chars): R reported, I imputed, A analyst, S other source, etc. */
  readonly flag: string;
  /** True when column 32 marks the amount as imputed (`I`). */
  readonly imputed: boolean;
};

const ID = /^\d{12}$/;
const ITEM = /^[0-9A-Z]{3}$/;
const AMOUNT = /^ *-?\d+$/;
const YEAR = /^\d{4}$/;
const FLAG = /^[A-Z ]{1,2}$/;

/** True when the Census item-line flag marks a Census-imputed estimate (character 32 is 'I'). */
export const isImputedFlag = (flag: string): boolean => flag.startsWith('I');

const slice = (line: string, [start, end]: readonly [number, number]): string =>
  line.slice(start, end);

function lines(body: Readable): AsyncIterable<string> {
  return createInterface({ input: body, crlfDelay: Infinity });
}

/**
 * The data file's lines by the layout. A blank line is passed over; any other line that is not
 * 32 characters (33 with a two-character flag), or whose ID, item code, amount or year is not of
 * its form, throws GovFinanceLayoutError with its line number.
 */
export async function* readItemLines(body: Readable): AsyncIterable<ItemLine> {
  const L = UNIT_FILE_LAYOUT;
  let lineNumber = 0;
  for await (const line of lines(body)) {
    lineNumber += 1;
    if (line.trim() === '') continue;
    const id = slice(line, L.id);
    const item = slice(line, L.item);
    const amount = slice(line, L.amount);
    const year = slice(line, L.year);
    const rawFlag = slice(line, L.flag);
    if (
      line.length < L.recordLength ||
      line.length > L.recordLength + 1 ||
      !ID.test(id) ||
      !ITEM.test(item) ||
      !AMOUNT.test(amount) ||
      !YEAR.test(year) ||
      !FLAG.test(rawFlag)
    ) {
      throw new GovFinanceLayoutError(`unit file line ${String(lineNumber)} is not of the layout`);
    }
    const amountThousands = Number(amount.trim());
    const amountCents = amountThousands * L.centsPerUnit;
    if (!Number.isSafeInteger(amountCents)) {
      throw new GovFinanceLayoutError(`unit file line ${String(lineNumber)}: amount out of range`);
    }
    const flag = line.slice(L.flag[0]).trim();
    yield {
      id,
      fips: slice(line, L.state),
      type: Number(slice(line, L.type)),
      pid6: slice(line, L.pid6),
      item,
      functionCode: financeFunctionCode(item),
      amountThousands,
      amountCents,
      year: Number(year),
      flag,
      imputed: isImputedFlag(flag),
    };
  }
}

/** The IDs of the unit list; a non-blank line without a 12-digit ID throws. */
export async function readUnitList(body: Readable): Promise<ReadonlySet<string>> {
  const ids = new Set<string>();
  let lineNumber = 0;
  for await (const line of lines(body)) {
    lineNumber += 1;
    if (line.trim() === '') continue;
    const id = slice(line, PID_FILE_LAYOUT.id);
    if (!ID.test(id)) {
      throw new GovFinanceLayoutError(`unit list line ${String(lineNumber)} has no ID`);
    }
    ids.add(id);
  }
  return ids;
}

/** One government's spending on a single Census function (prefixes E, F and G summed). */
export type FunctionSpending = {
  readonly functionCode: string;
  readonly amountThousands: number;
  readonly amountCents: number;
  /** True when any contributing E, F or G item line for this function was marked imputed (`I`). */
  readonly imputed: boolean;
};

/** One government's sums of a unit file, in thousands of dollars as the file writes them. */
export type UnitTotals = {
  readonly id: string;
  readonly fips: string;
  readonly type: number;
  readonly pid6: string;
  readonly year: number;
  readonly directThousands: number;
  readonly intergovernmentalThousands: number;
  /** How many of its lines carry an expenditure code; 0 means the file states no expenditure. */
  readonly expenditureItems: number;
  /** Sum of absolute expenditure amounts marked imputed (`I`), in thousands of dollars. */
  readonly imputedExpenditureThousands?: number;
  /** Sum of absolute expenditure amounts across all expenditure items, in thousands of dollars. */
  readonly totalExpenditureAbsThousands?: number;
  /** Signed sum of expenditure lines flagged as Census-imputed ('I'), in thousands of dollars. */
  readonly imputedThousands?: number;
  /** Count of expenditure lines flagged as Census-imputed ('I'). */
  readonly imputedItems?: number;
  /** Spending by 2-digit function code, summing positive E, F and G lines. */
  readonly functions?: ReadonlyMap<string, FunctionSpending>;
};

/** Total expenditure (section 5.2.2): direct plus intergovernmental. */
export const totalThousands = (unit: UnitTotals): number =>
  unit.directThousands + unit.intergovernmentalThousands;

/**
 * True when a unit's expenditure in this file is Census-imputed rather than reported: either all
 * of its expenditure lines carry the 'I' flag, or more than half of its expenditure dollars do.
 */
export function isUnitImputed(unit: UnitTotals): boolean {
  if (unit.expenditureItems === 0) return false;
  const imputedItems = unit.imputedItems ?? 0;
  if (imputedItems >= unit.expenditureItems) return true;
  const total = totalThousands(unit);
  const imputedThousands = unit.imputedThousands ?? 0;
  return total > 0 && imputedThousands * 2 > total;
}

export type UnitFileSums = {
  /** By FIPS state, then PID6. */
  readonly units: ReadonlyMap<string, ReadonlyMap<string, UnitTotals>>;
  /** Item codes GOV_FINANCE_ITEMS lacks, sorted. */
  readonly unknownCodes: readonly string[];
  readonly lines: number;
  /** Lines whose ID the unit list lacks: not summed. */
  readonly unlisted: number;
};

type MutableFunctionSpending = {
  -readonly [K in keyof FunctionSpending]: FunctionSpending[K];
};

type MutableTotals = {
  -readonly [
    K in keyof Omit<
      UnitTotals,
      'functions' | 'imputedExpenditureThousands' | 'totalExpenditureAbsThousands'
    >
  ]: UnitTotals[K];
} & {
  imputedExpenditureThousands: number;
  totalExpenditureAbsThousands: number;
  functions: Map<string, MutableFunctionSpending>;
};

/**
 * Each government's direct and intergovernmental expenditure: the signed sum of the amounts of
 * its lines whose code GOV_FINANCE_ITEMS places in that group (expenditure is net of recoveries,
 * section 5.1), plus its function-level expenditure across E, F and G item prefixes. A code the
 * table lacks is listed in `unknownCodes` and not summed. With a unit list, a line whose ID it
 * lacks is counted and not summed.
 */
export async function sumUnitFile(
  items: AsyncIterable<ItemLine>,
  listed: ReadonlySet<string> | null,
): Promise<UnitFileSums> {
  const units = new Map<string, Map<string, MutableTotals>>();
  const unknown = new Set<string>();
  let count = 0;
  let unlisted = 0;
  for await (const line of items) {
    count += 1;
    if (listed !== null && !listed.has(line.id)) {
      unlisted += 1;
      continue;
    }
    const entry = Object.hasOwn(GOV_FINANCE_ITEMS, line.item)
      ? GOV_FINANCE_ITEMS[line.item]
      : undefined;
    if (entry === undefined) {
      unknown.add(line.item);
      continue;
    }
    let state = units.get(line.fips);
    if (state === undefined) {
      state = new Map();
      units.set(line.fips, state);
    }
    let unit = state.get(line.pid6);
    if (unit === undefined) {
      unit = {
        id: line.id,
        fips: line.fips,
        type: line.type,
        pid6: line.pid6,
        year: line.year,
        directThousands: 0,
        intergovernmentalThousands: 0,
        expenditureItems: 0,
        imputedExpenditureThousands: 0,
        totalExpenditureAbsThousands: 0,
        imputedThousands: 0,
        imputedItems: 0,
        functions: new Map(),
      };
      state.set(line.pid6, unit);
    }
    if (entry.group === 'direct_expenditure') {
      unit.directThousands += line.amountThousands;
      unit.expenditureItems += 1;
      unit.totalExpenditureAbsThousands += Math.abs(line.amountThousands);
      if (line.imputed) {
        unit.imputedExpenditureThousands += Math.abs(line.amountThousands);
        unit.imputedThousands = (unit.imputedThousands ?? 0) + line.amountThousands;
        unit.imputedItems = (unit.imputedItems ?? 0) + 1;
      }
    } else if (entry.group === 'intergovernmental_expenditure') {
      unit.intergovernmentalThousands += line.amountThousands;
      unit.expenditureItems += 1;
      unit.totalExpenditureAbsThousands += Math.abs(line.amountThousands);
      if (line.imputed) {
        unit.imputedExpenditureThousands += Math.abs(line.amountThousands);
        unit.imputedThousands = (unit.imputedThousands ?? 0) + line.amountThousands;
        unit.imputedItems = (unit.imputedItems ?? 0) + 1;
      }
    }
    if (
      line.functionCode !== null &&
      line.amountThousands > 0 &&
      isFunctionExpenditureCode(line.item)
    ) {
      const existing = unit.functions.get(line.functionCode);
      if (existing === undefined) {
        unit.functions.set(line.functionCode, {
          functionCode: line.functionCode,
          amountThousands: line.amountThousands,
          amountCents: line.amountCents,
          imputed: line.imputed,
        });
      } else {
        const nextThousands = existing.amountThousands + line.amountThousands;
        const nextCents = nextThousands * UNIT_FILE_LAYOUT.centsPerUnit;
        if (!Number.isSafeInteger(nextCents)) {
          throw new GovFinanceLayoutError(
            `unit ${line.id} function ${line.functionCode}: amount out of range`,
          );
        }
        existing.amountThousands = nextThousands;
        existing.amountCents = nextCents;
        existing.imputed = existing.imputed || line.imputed;
      }
    }
  }
  return { units, unknownCodes: [...unknown].sort(), lines: count, unlisted };
}

/**
 * Streams a unit file and sums positive E, F and G expenditure lines by government unit and
 * 2-digit tracked function code. Keyed by `${fips}${pid6}` -> functionCode -> FunctionSpending.
 */
export async function sumFunctionSpending(
  items: AsyncIterable<ItemLine>,
  listed: ReadonlySet<string> | null,
): Promise<ReadonlyMap<string, ReadonlyMap<string, FunctionSpending>>> {
  const out = new Map<string, Map<string, MutableFunctionSpending>>();
  for await (const line of items) {
    if (listed !== null && !listed.has(line.id)) continue;
    if (
      line.functionCode === null ||
      line.amountThousands <= 0 ||
      !isFunctionExpenditureCode(line.item)
    ) {
      continue;
    }
    const key = schoolKey(line.fips, line.pid6);
    let byFn = out.get(key);
    if (byFn === undefined) {
      byFn = new Map();
      out.set(key, byFn);
    }
    const existing = byFn.get(line.functionCode);
    if (existing === undefined) {
      byFn.set(line.functionCode, {
        functionCode: line.functionCode,
        amountThousands: line.amountThousands,
        amountCents: line.amountCents,
        imputed: line.imputed,
      });
    } else {
      const nextThousands = existing.amountThousands + line.amountThousands;
      const nextCents = nextThousands * UNIT_FILE_LAYOUT.centsPerUnit;
      if (!Number.isSafeInteger(nextCents)) {
        throw new GovFinanceLayoutError(
          `unit ${line.id} function ${line.functionCode}: amount out of range`,
        );
      }
      existing.amountThousands = nextThousands;
      existing.amountCents = nextCents;
      existing.imputed = existing.imputed || line.imputed;
    }
  }
  return out;
}

/** One fiscal year's spending on a function for a government unit. */
export type FunctionYearAmount = {
  readonly year: number;
  readonly amountThousands: number;
  readonly amountCents: number;
  readonly imputed: boolean;
  readonly dataset: string;
  readonly sourceUrl: string;
  readonly checkedAt: string;
};

/** Multi-year function spending for a government unit: newest valid year wins, all years kept for trends. */
export type UnitFunctionSpending = {
  readonly id: string;
  readonly fips: string;
  readonly pid6: string;
  readonly type: number;
  readonly functionCode: string;
  /** Selected current year (newest non-imputed year when available). */
  readonly current: FunctionYearAmount;
  /** All observed years for this unit and function, sorted newest-first. */
  readonly history: readonly FunctionYearAmount[];
};

export type MergeFunctionSpendingOptions = {
  /** Include amounts with an imputed component (default false: only fully reported function totals). */
  readonly includeImputed?: boolean;
  /** Restrict to local governments (types 1..5, default true). */
  readonly localOnly?: boolean;
};

/**
 * Merges function-level spending across multiple Census unit files (e.g. FY2022 census and FY2024
 * survey). Keeps every observed year in `history` (newest-first) for trends while selecting the
 * newest year as `current`. Absence in a survey year never overwrites or zeroes out an earlier
 * census year. Keyed by `${fips}${pid6}` -> functionCode -> UnitFunctionSpending.
 */
export function mergeUnitFunctionSpending(
  unitFiles: readonly ReadUnitFile[],
  opts: MergeFunctionSpendingOptions = {},
): ReadonlyMap<string, ReadonlyMap<string, UnitFunctionSpending>> {
  const includeImputed = opts.includeImputed ?? false;
  const localOnly = opts.localOnly ?? true;
  const ordered = [...unitFiles].sort((a, b) => b.spec.year - a.spec.year);
  const grouped = new Map<
    string,
    Map<
      string,
      {
        id: string;
        fips: string;
        pid6: string;
        type: number;
        functionCode: string;
        byYear: Map<number, FunctionYearAmount>;
      }
    >
  >();

  for (const file of ordered) {
    for (const stateUnits of file.sums.units.values()) {
      for (const unit of stateUnits.values()) {
        if (localOnly && (unit.type < 1 || unit.type > 5)) continue;
        if (unit.functions === undefined || unit.functions.size === 0) continue;
        const key = schoolKey(unit.fips, unit.pid6);
        let byFn = grouped.get(key);
        for (const [fnCode, fn] of unit.functions) {
          if (!includeImputed && fn.imputed) continue;
          if (byFn === undefined) {
            byFn = new Map();
            grouped.set(key, byFn);
          }
          let entry = byFn.get(fnCode);
          if (entry === undefined) {
            entry = {
              id: unit.id,
              fips: unit.fips,
              pid6: unit.pid6,
              type: unit.type,
              functionCode: fnCode,
              byYear: new Map(),
            };
            byFn.set(fnCode, entry);
          }
          if (!entry.byYear.has(unit.year)) {
            entry.byYear.set(unit.year, {
              year: unit.year,
              amountThousands: fn.amountThousands,
              amountCents: fn.amountCents,
              imputed: fn.imputed,
              dataset: file.spec.dataset,
              sourceUrl: file.spec.url,
              checkedAt: file.checkedAt,
            });
          }
        }
      }
    }
  }

  const out = new Map<string, Map<string, UnitFunctionSpending>>();
  for (const [key, byFn] of grouped) {
    const fnOut = new Map<string, UnitFunctionSpending>();
    for (const [fnCode, entry] of byFn) {
      const history = [...entry.byYear.values()].sort((a, b) => b.year - a.year);
      const current = history.find((item) => !item.imputed) ?? history[0];
      if (current === undefined) continue;
      fnOut.set(fnCode, {
        id: entry.id,
        fips: entry.fips,
        pid6: entry.pid6,
        type: entry.type,
        functionCode: entry.functionCode,
        current,
        history,
      });
    }
    if (fnOut.size > 0) out.set(key, fnOut);
  }
  return out;
}

/** The sum of direct expenditure over a state's local governments (types 1 to 5). */
export function localDirectThousands(units: ReadonlyMap<string, UnitTotals> | undefined): number {
  let sum = 0;
  for (const unit of units?.values() ?? []) {
    if (unit.type >= 1 && unit.type <= 5) sum += unit.directThousands;
  }
  return sum;
}

/** The data file and unit list of a stored unit file zip, summed. */
export async function sumUnitFileZip(path: string): Promise<UnitFileSums> {
  const entries = await listZip(path);
  const data = entries.filter((entry) => DATA_ENTRY.test(entry.name));
  const pid = entries.filter((entry) => PID_ENTRY.test(entry.name));
  const [dataEntry] = data;
  if (dataEntry === undefined || data.length !== 1 || pid.length > 1) {
    throw new GovFinanceLayoutError('the zip does not hold one data file and one unit list');
  }
  const [pidEntry] = pid;
  const listed =
    pidEntry === undefined ? null : await readUnitList(await openZipEntry(path, pidEntry.name));
  return sumUnitFile(readItemLines(await openZipEntry(path, dataEntry.name)), listed);
}

// ---------------------------------------------------------------------------------------------
// The state by level file of the 2022 unit file zip (the aggregate check)

/**
 * `22statetypepu.txt` in the 2022 zip: the Census Bureau's estimates by state and level of
 * government, as zero-based [start, end) character ranges of its 35-character lines (FIPS state,
 * level of estimate, item code, amount in thousands of dollars, coefficient of variation, survey
 * year). Level 3 is all local governments.
 */
export const STATE_LEVEL_LAYOUT = Object.freeze({
  recordLength: 35,
  fips: [0, 2],
  level: [2, 3],
  item: [4, 7],
  amount: [7, 20],
  year: [33, 35],
  localLevel: '3',
  units: 'thousands',
} as const);

const STATE_LEVEL_ENTRY = /^[^/]+\/\d{2}statetypepu\.txt$/;
const FIPS = /^\d{2}$/;
const LEVEL = /^\d$/;
const SHORT_YEAR = /^\d{2}$/;

/**
 * Each state's local direct expenditure by the state by level file, in thousands of dollars, by
 * postal code: the sum of the level 3 amounts whose code GOV_FINANCE_ITEMS places in direct
 * expenditure, so the same codes the unit file's sums take. A code the table lacks (the local
 * retirement systems' X codes, which the unit file does not carry) is not summed. A non-blank line
 * not of the layout throws GovFinanceLayoutError with its line number.
 */
export async function readStateLevelLocalDirect(
  body: Readable,
): Promise<ReadonlyMap<string, number>> {
  const L = STATE_LEVEL_LAYOUT;
  const byFips = new Map(PIPELINE_STATES.map((state) => [state.fips, state.code]));
  const out = new Map<string, number>();
  let lineNumber = 0;
  for await (const line of lines(body)) {
    lineNumber += 1;
    if (line.trim() === '') continue;
    const fips = slice(line, L.fips);
    const level = slice(line, L.level);
    const item = slice(line, L.item);
    const amount = slice(line, L.amount);
    if (
      line.length !== L.recordLength ||
      !FIPS.test(fips) ||
      !LEVEL.test(level) ||
      !ITEM.test(item) ||
      !AMOUNT.test(amount) ||
      !SHORT_YEAR.test(slice(line, L.year))
    ) {
      throw new GovFinanceLayoutError(
        `state by level file line ${String(lineNumber)} is not of the layout`,
      );
    }
    const code = byFips.get(fips);
    if (level !== L.localLevel || code === undefined) continue;
    const entry = Object.hasOwn(GOV_FINANCE_ITEMS, item) ? GOV_FINANCE_ITEMS[item] : undefined;
    if (entry?.group !== 'direct_expenditure') continue;
    const sum = (out.get(code) ?? 0) + Number(amount.trim());
    if (!Number.isSafeInteger(sum)) {
      throw new GovFinanceLayoutError(
        `state by level file line ${String(lineNumber)}: out of range`,
      );
    }
    out.set(code, sum);
  }
  return out;
}

/** The state by level file of a stored unit file zip, read; null when the zip holds none. */
export async function readStateLevelZip(path: string): Promise<ReadonlyMap<string, number> | null> {
  const found = (await listZip(path)).filter((entry) => STATE_LEVEL_ENTRY.test(entry.name));
  const [entry] = found;
  if (entry === undefined) return null;
  if (found.length > 1) {
    throw new GovFinanceLayoutError('the zip holds more than one state by level file');
  }
  return readStateLevelLocalDirect(await openZipEntry(path, entry.name));
}

// ---------------------------------------------------------------------------------------------
// The 2022 summary table (read and recorded beside the aggregate check)

export const SUMMARY_2022 = Object.freeze({
  dataset: 'gov-finance-summary-2022',
  edition: '2022',
  url: `${TABLES}2022/22slsstab1.xlsx`,
  file: '22slsstab1.xlsx',
  sheet: '2022_US_WY',
  /** Column A of the line "Direct expenditure". */
  directLine: 56,
  units: 'thousands',
} as const);

/** A summary table whose rows or columns are not where the record puts them. */
export class SummaryLayoutError extends Error {
  override readonly name = 'SummaryLayoutError';
}

const cellText = (value: XlsxValue | undefined): string =>
  value === null || value === undefined ? '' : String(value).trim();

/**
 * Each state's local direct expenditure (line 56, the "Local amount1" column of the state's five),
 * in thousands of dollars, by postal code. The area names are read from the row that heads the
 * columns, so a column that moved is found or refused, never misread.
 */
export async function readSummaryLocalDirect(xlsx: Readable): Promise<ReadonlyMap<string, number>> {
  let names: readonly XlsxValue[] | null = null;
  let levels: readonly XlsxValue[] | null = null;
  let kinds: readonly XlsxValue[] | null = null;
  let line: readonly XlsxValue[] | null = null;
  for await (const row of readXlsxSheets(xlsx, { sheets: [SUMMARY_2022.sheet] })) {
    const first = cellText(row.values[2]);
    if (
      names === null &&
      cellText(row.values[1]) === 'Description' &&
      first === 'United States Total'
    ) {
      names = row.values;
    } else if (names !== null && levels === null && first === 'State & local') {
      levels = row.values;
    } else if (names !== null && kinds === null && first === 'amount1') {
      kinds = row.values;
    } else if (cellText(row.values[0]) === String(SUMMARY_2022.directLine)) {
      line = row.values;
    }
  }
  if (names === null || levels === null || kinds === null || line === null) {
    throw new SummaryLayoutError(
      'the summary table lacks its heading rows or the direct expenditure line',
    );
  }
  const byName = new Map(PIPELINE_STATES.map((state) => [state.name, state.code]));
  const out = new Map<string, number>();
  names.forEach((value, index) => {
    const code = byName.get(cellText(value));
    if (code === undefined) return;
    const local = index + 3;
    const amount = line[local];
    if (
      cellText(levels[local]) !== 'Local' ||
      cellText(kinds[local]) !== 'amount1' ||
      typeof amount !== 'number' ||
      !Number.isSafeInteger(amount)
    ) {
      throw new SummaryLayoutError(`the local amount of ${code} is not where the layout puts it`);
    }
    out.set(code, amount);
  });
  if (out.size !== PIPELINE_STATES.length) {
    throw new SummaryLayoutError(
      `the summary table names ${String(out.size)} of ${String(PIPELINE_STATES.length)} states`,
    );
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The fiscal year 2022 school system finance unit file (the method check)

export const SCHOOL_FINANCE_2022 = Object.freeze({
  dataset: 'school-finance-2022',
  edition: '2022',
  url: 'https://www2.census.gov/programs-surveys/school-finances/tables/2022/secondary-education-finance/elsec22t.xlsx',
  file: 'elsec22t.xlsx',
  sheet: 'elsec22t',
  units: 'thousands',
} as const);

/** A school system's total expenditure in the 2022 file, in thousands of dollars. */
export type SchoolTotal2022 = {
  readonly thousands: number;
  /** TOTALEXP as the file writes it, for the quote. */
  readonly printed: string;
};

/** `FIPST` and `PID6` together: positions 1-2 and 7-12 of a unit file ID. */
export const schoolKey = (fips: string, pid6: string): string => `${fips}${pid6}`;

const FIPST = SCHOOL_FINANCE_HEADER.indexOf('FIPST');
const PID6 = SCHOOL_FINANCE_HEADER.indexOf('PID6');
const TOTALEXP = SCHOOL_FINANCE_HEADER.indexOf('TOTALEXP');
const TOTAL = /^\d+$/;

function digits(value: XlsxValue | undefined, width: number): string | null {
  const text = cellText(value);
  return /^\d+$/.test(text) && text.length <= width ? text.padStart(width, '0') : null;
}

/**
 * Each school system's TOTALEXP by FIPST and PID6, after an exact check of the first 32 header
 * names (those of the 2024 file). A row whose codes or total are not of their form is counted.
 */
export async function readSchoolTotals2022(
  xlsx: Readable,
): Promise<{ totals: ReadonlyMap<string, SchoolTotal2022>; skipped: number }> {
  const totals = new Map<string, SchoolTotal2022>();
  let headed = false;
  let skipped = 0;
  for await (const row of readXlsxSheets(xlsx, { sheets: [SCHOOL_FINANCE_2022.sheet] })) {
    if (!headed) {
      SCHOOL_FINANCE_HEADER.forEach((name, i) => {
        if (cellText(row.values[i]) !== name) {
          throw new GovFinanceLayoutError(
            `school finance 2022 header column ${String(i + 1)} is not ${name}`,
          );
        }
      });
      headed = true;
      continue;
    }
    if (row.values.every((value) => value === null || value === '')) continue;
    const fips = digits(row.values[FIPST], 2);
    const pid6 = digits(row.values[PID6], 6);
    const printed = cellText(row.values[TOTALEXP]);
    if (fips === null || pid6 === null || !TOTAL.test(printed)) {
      skipped += 1;
      continue;
    }
    totals.set(schoolKey(fips, pid6), { thousands: Number(printed), printed });
  }
  if (!headed) {
    throw new GovFinanceLayoutError(`the workbook has no ${SCHOOL_FINANCE_2022.sheet} sheet`);
  }
  return { totals, skipped };
}

// ---------------------------------------------------------------------------------------------
// The run's inputs

/** A unit file read in this run, with the day its stored copy was last checked. */
export type ReadUnitFile = {
  readonly spec: UnitFileSpec;
  readonly sums: UnitFileSums;
  readonly checkedAt: string;
};

export type GovFinanceInputs = {
  /** The unit files read, newest first. */
  readonly unitFiles: readonly ReadUnitFile[];
  /** Every item code a read unit file holds that GOV_FINANCE_ITEMS lacks. */
  readonly unknownCodes: readonly string[];
  /**
   * The aggregate check's reference: each state's local direct expenditure by the census year's
   * state by level file (level 3), from the same zip and revision as the unit file.
   */
  readonly aggregate: {
    readonly localDirect: ReadonlyMap<string, number>;
    readonly checkedAt: string;
  } | null;
  /** The summary table's line 56, which adds local retirement systems; recorded in the check. */
  readonly summary: {
    readonly localDirect: ReadonlyMap<string, number>;
    readonly checkedAt: string;
  } | null;
  readonly school2022: {
    readonly totals: ReadonlyMap<string, SchoolTotal2022>;
    readonly checkedAt: string;
  } | null;
  /** The dataset editions read, for the stage's `_meta.json`. */
  readonly used: readonly (readonly [string, string])[];
};

/** The stored file's key after a download or a confirmation, or the earlier copy; null when none. */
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
  ctx.log.warn('gov_finance.unavailable', { dataset: opts.dataset, edition: opts.edition, reason });
  return null;
}

/** The day the stored edition was downloaded or last confirmed unchanged, as an instant. */
async function checkedAtOf(ctx: RunContext, dataset: string, edition: string): Promise<string> {
  const record = await readEditionRecord(ctx, dataset, edition);
  const day = record === null ? ctx.today : (record.confirmed_on ?? record.downloaded_on);
  return `${day}T00:00:00.000Z`;
}

const XLSX_TYPE =
  /^application\/(vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|octet-stream)\b/i;
const ZIP_TYPE = /^application\/(zip|x-zip-compressed|octet-stream)\b/i;

async function loadGovFinance(ctx: RunContext): Promise<GovFinanceInputs> {
  const used: [string, string][] = [];
  const unitFiles: ReadUnitFile[] = [];
  const unknown = new Set<string>();
  let aggregate: GovFinanceInputs['aggregate'] = null;
  for (const spec of UNIT_FILES) {
    const key = await obtain(ctx, {
      dataset: spec.dataset,
      edition: spec.edition,
      url: spec.url,
      file: spec.file,
      expectContentType: ZIP_TYPE,
    });
    if (key === null) continue;
    const temp = await datasetTempFile(ctx, key, '.zip');
    let sums: UnitFileSums;
    let stateLevel: ReadonlyMap<string, number> | null = null;
    try {
      sums = await sumUnitFileZip(temp.path);
      if (spec.year === CENSUS_YEAR) stateLevel = await readStateLevelZip(temp.path);
    } finally {
      await temp.remove();
    }
    for (const code of sums.unknownCodes) unknown.add(code);
    ctx.log.info('gov_finance.read', {
      dataset: spec.dataset,
      lines: sums.lines,
      unlisted: sums.unlisted,
      unknownCodes: sums.unknownCodes.length,
    });
    const checkedAt = await checkedAtOf(ctx, spec.dataset, spec.edition);
    if (stateLevel !== null) aggregate = { localDirect: stateLevel, checkedAt };
    unitFiles.push({ spec, sums, checkedAt });
    used.push([spec.dataset, spec.edition]);
  }

  let summary: GovFinanceInputs['summary'] = null;
  const summaryKey = await obtain(ctx, {
    dataset: SUMMARY_2022.dataset,
    edition: SUMMARY_2022.edition,
    url: SUMMARY_2022.url,
    file: SUMMARY_2022.file,
    expectContentType: XLSX_TYPE,
  });
  if (summaryKey !== null) {
    summary = {
      localDirect: await readSummaryLocalDirect(await openDatasetFile(ctx, summaryKey)),
      checkedAt: await checkedAtOf(ctx, SUMMARY_2022.dataset, SUMMARY_2022.edition),
    };
    used.push([SUMMARY_2022.dataset, SUMMARY_2022.edition]);
  }

  let school2022: GovFinanceInputs['school2022'] = null;
  const schoolKey2022 = await obtain(ctx, {
    dataset: SCHOOL_FINANCE_2022.dataset,
    edition: SCHOOL_FINANCE_2022.edition,
    url: SCHOOL_FINANCE_2022.url,
    file: SCHOOL_FINANCE_2022.file,
    expectContentType: XLSX_TYPE,
  });
  if (schoolKey2022 !== null) {
    const read = await readSchoolTotals2022(await openDatasetFile(ctx, schoolKey2022));
    ctx.log.info('school_finance_2022.read', { rows: read.totals.size, skipped: read.skipped });
    school2022 = {
      totals: read.totals,
      checkedAt: await checkedAtOf(ctx, SCHOOL_FINANCE_2022.dataset, SCHOOL_FINANCE_2022.edition),
    };
    used.push([SCHOOL_FINANCE_2022.dataset, SCHOOL_FINANCE_2022.edition]);
  }
  return { unitFiles, unknownCodes: [...unknown].sort(), aggregate, summary, school2022, used };
}

const runInputs = new WeakMap<RunContext, Promise<GovFinanceInputs>>();

/**
 * The finance files of the run, downloaded or confirmed and read once per run. A file the fetcher
 * cannot get falls back on its stored copy; with neither, its part is absent (and the budgets it
 * would give stay null).
 */
export function readGovFinance(ctx: RunContext): Promise<GovFinanceInputs> {
  let found = runInputs.get(ctx);
  if (found === undefined) {
    found = loadGovFinance(ctx);
    runInputs.set(ctx, found);
  }
  return found;
}
