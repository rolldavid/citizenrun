// The Annual Survey of School System Finances unit file, 2024 (D-311): the PID6 to NCESID
// crosswalk that joins listing school districts to TIGER school district GEOIDs, and each school
// system's total expenditure (PIPE-budgets, D-942).
import type { Readable } from 'node:stream';
import type { FieldMetaRow } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { readXlsxSheets } from '../lib/xlsx.ts';
import type { XlsxValue } from '../lib/xlsx.ts';
import { ensureDatasetFile, openDatasetFile, readEditionRecord } from './dataset.ts';
import type { DatasetFileResult } from './dataset.ts';

export const SOURCE_IDS = ['school-finance'] as const;

export const SCHOOL_FINANCE_DATASET = 'school-finance';
export const SCHOOL_FINANCE_EDITION = '2024';
export const SCHOOL_FINANCE_URL =
  'https://www2.census.gov/programs-surveys/school-finances/tables/2024/secondary-education-finance/elsec24t.xlsx';
export const SCHOOL_FINANCE_FILE = 'elsec24t.xlsx';
/** The data sheet; the workbook's other sheet, File Information, is not read. */
export const SCHOOL_FINANCE_SHEET = 'elsec24t';

/**
 * The header columns, in the file's order, through the total expenditure; the finance columns
 * after it are not read. The crosswalk checks the first twelve (the unit identifiers it reads),
 * the budgets all of them.
 */
export const SCHOOL_FINANCE_HEADER = [
  'STATE',
  'PID6',
  'UNIT_TYPE',
  'FIPST',
  'NAME',
  'CONUM',
  'CSA',
  'CBSA',
  'SCHLEV',
  'NCESID',
  'YRDATA',
  'ENROLL',
  'TOTALREV',
  'TFEDREV',
  'FEDRCOMP',
  'FEDRSPEC',
  'FEDRNUTR',
  'FEDROTHR',
  'TSTREV',
  'STRFORM',
  'STRSPEC',
  'STRTRANS',
  'STROTHR',
  'TLOCREV',
  'LOCRTAX',
  'LOCRPROP',
  'LOCRPAR',
  'LOCRCICO',
  'LOCROSCH',
  'LOCRCHAR',
  'LOCROTHR',
  'TOTALEXP',
] as const;

/** The total elementary-secondary expenditure column (summary table 16, column 2). */
export const SCHOOL_FINANCE_TOTAL_COLUMN = 'TOTALEXP';

/**
 * The unit the file's amounts are written in. The workbook's File Information sheet states only
 * the file name and release dates; the survey's documentation beside the file states the unit:
 * "All amounts, except for fall membership and personal income, are expressed in thousands of
 * dollars." A thousand dollars is 100,000 cents.
 */
export const SCHOOL_FINANCE_UNIT = {
  units: 'thousands',
  centsPerUnit: 100_000,
  documentationUrl:
    'https://www2.census.gov/programs-surveys/school-finances/tables/2024/secondary-education-finance/school24doc.docx',
} as const;

/** The unit identifier columns, ENROLL the last: what the crosswalk reads and checks. */
const IDENTIFIER_COLUMNS = SCHOOL_FINANCE_HEADER.indexOf('ENROLL') + 1;
const PID6_INDEX = SCHOOL_FINANCE_HEADER.indexOf('PID6');
const NCESID_INDEX = SCHOOL_FINANCE_HEADER.indexOf('NCESID');
const YRDATA_INDEX = SCHOOL_FINANCE_HEADER.indexOf('YRDATA');
const TOTAL_INDEX = SCHOOL_FINANCE_HEADER.indexOf(SCHOOL_FINANCE_TOTAL_COLUMN);

/** A header that differs from SCHOOL_FINANCE_HEADER, or a workbook without the data sheet. */
export class SchoolFinanceHeaderError extends Error {
  override readonly name = 'SchoolFinanceHeaderError';
}

/** A data row whose PID6 or NCESID is not a code. */
export class SchoolFinanceRowError extends Error {
  override readonly name = 'SchoolFinanceRowError';

  constructor(rowNumber: number, column: string) {
    super(`school finance row ${String(rowNumber)}: unreadable ${column}`);
  }
}

function cellText(value: XlsxValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && Number.isInteger(value)) return String(value);
  return String(value).trim();
}

/** A numeric cell loses its leading zeros: digits are padded to the width; NCES ids may hold letters. */
function padded(value: XlsxValue | undefined, width: number, pattern: RegExp): string | null {
  const raw = cellText(value);
  if (raw === '') return null;
  if (/^\d+$/.test(raw) && raw.length <= width) return raw.padStart(width, '0');
  return pattern.test(raw) ? raw : null;
}

/**
 * The data rows of the data sheet, each with its PID6, after an exact check of the first
 * `columns` header names. Empty rows are passed over.
 */
async function* schoolFinanceRows(
  xlsx: Readable,
  columns: number,
): AsyncIterable<{ rowNumber: number; pid6: string; values: readonly XlsxValue[] }> {
  let headed = false;
  for await (const row of readXlsxSheets(xlsx, { sheets: [SCHOOL_FINANCE_SHEET] })) {
    if (!headed) {
      SCHOOL_FINANCE_HEADER.slice(0, columns).forEach((name, i) => {
        const found = cellText(row.values[i]);
        if (found !== name) {
          throw new SchoolFinanceHeaderError(
            `school finance header column ${String(i + 1)} is ${JSON.stringify(found)}, expected ${name}`,
          );
        }
      });
      headed = true;
      continue;
    }
    if (row.values.every((value) => value === null || value === '')) {
      continue;
    }
    const pid6 = padded(row.values[PID6_INDEX], 6, /^\d{6}$/);
    if (pid6 === null) {
      throw new SchoolFinanceRowError(row.rowNumber, 'PID6');
    }
    yield { rowNumber: row.rowNumber, pid6, values: row.values };
  }
  if (!headed) {
    throw new SchoolFinanceHeaderError(`the workbook has no ${SCHOOL_FINANCE_SHEET} sheet`);
  }
}

/** PID6 (six digits) to NCESID (seven characters); rows with an empty NCESID are skipped. */
export async function readSchoolFinance(
  xlsx: Readable,
  opts: { unique?: boolean } = {},
): Promise<ReadonlyMap<string, string>> {
  const map = new Map<string, string>();
  for await (const { rowNumber, pid6, values } of schoolFinanceRows(xlsx, IDENTIFIER_COLUMNS)) {
    if (cellText(values[NCESID_INDEX]) === '') {
      continue;
    }
    const ncesid = padded(values[NCESID_INDEX], 7, /^[0-9A-Z]{7}$/);
    if (ncesid === null) {
      throw new SchoolFinanceRowError(rowNumber, 'NCESID');
    }
    if (opts.unique && map.has(pid6)) throw new SchoolFinanceRowError(rowNumber, 'duplicate PID6');
    map.set(pid6, ncesid);
  }
  return map;
}

/** A school system's total expenditure in cents, its fiscal year and the proof. */
export type SchoolBudget = {
  readonly cents: number;
  readonly year: number;
  readonly meta: FieldMetaRow;
};

const AMOUNT = /^\d+(\.\d+)?$/;

/** YRDATA as the file writes it (`24`) or a full year; null when it is neither. */
function surveyYear(value: XlsxValue | undefined): number | null {
  const text = cellText(value);
  if (/^\d{2}$/.test(text)) return 2000 + Number(text);
  if (/^\d{4}$/.test(text)) return Number(text);
  return null;
}

/**
 * Each school system's total expenditure by PID6 (PIPE-budgets): the TOTALEXP cell times
 * `SCHOOL_FINANCE_UNIT.centsPerUnit`, an integer, with the year from YRDATA. A blank, negative
 * or unreadable total, or a row with no readable YRDATA, gives no budget and is counted.
 */
export async function readSchoolBudgetFile(
  xlsx: Readable,
  checkedAt: string,
): Promise<{ budgets: Map<string, SchoolBudget>; rows: number; skipped: number }> {
  const budgets = new Map<string, SchoolBudget>();
  let rows = 0;
  let skipped = 0;
  for await (const { pid6, values } of schoolFinanceRows(xlsx, SCHOOL_FINANCE_HEADER.length)) {
    rows += 1;
    const printed = cellText(values[TOTAL_INDEX]);
    const amount = printed.replaceAll(',', '');
    const year = surveyYear(values[YRDATA_INDEX]);
    const cents = Math.round(Number(amount) * SCHOOL_FINANCE_UNIT.centsPerUnit);
    if (!AMOUNT.test(amount) || year === null || !Number.isSafeInteger(cents)) {
      skipped += 1;
      continue;
    }
    budgets.set(pid6, {
      cents,
      year,
      meta: {
        source_url: SCHOOL_FINANCE_URL,
        quote: `PID6 ${pid6}, ${SCHOOL_FINANCE_TOTAL_COLUMN} ${printed}`,
        confidence: 'medium',
        checked_at: checkedAt,
      },
    });
  }
  return { budgets, rows, skipped };
}

const runBudgets = new WeakMap<RunContext, Promise<ReadonlyMap<string, SchoolBudget>>>();

async function loadSchoolBudgets(ctx: RunContext): Promise<ReadonlyMap<string, SchoolBudget>> {
  const record = await readEditionRecord(ctx, SCHOOL_FINANCE_DATASET, SCHOOL_FINANCE_EDITION);
  const key = bucketKeys.dataset(
    SCHOOL_FINANCE_DATASET,
    SCHOOL_FINANCE_EDITION,
    SCHOOL_FINANCE_FILE,
  );
  if (
    record?.files.some((file) => file.name === SCHOOL_FINANCE_FILE) !== true ||
    (await ctx.bucket.head(key)) === null
  ) {
    ctx.log.warn('school_budgets.unavailable', { dataset: SCHOOL_FINANCE_DATASET });
    return new Map();
  }
  const read = await readSchoolBudgetFile(
    await openDatasetFile(ctx, key),
    `${record.downloaded_on}T00:00:00.000Z`,
  );
  ctx.log.info('school_budgets.read', {
    rows: read.rows,
    budgets: read.budgets.size,
    skipped: read.skipped,
  });
  return read.budgets;
}

/**
 * The school budgets of the stored `elsec24t.xlsx`, read once per run; `checked_at` is the day
 * the edition record says the file was downloaded. The base stage's school step downloads or
 * confirms the file first; with no stored file every school budget stays null.
 */
export function readSchoolBudgets(ctx: RunContext): Promise<ReadonlyMap<string, SchoolBudget>> {
  let found = runBudgets.get(ctx);
  if (found === undefined) {
    found = loadSchoolBudgets(ctx);
    runBudgets.set(ctx, found);
  }
  return found;
}

/** Downloads (or confirms) `elsec24t.xlsx` into `datasets/school-finance/2024/`. */
export function ensureSchoolFinanceFile(ctx: RunContext): Promise<DatasetFileResult> {
  return ensureDatasetFile(ctx, {
    dataset: SCHOOL_FINANCE_DATASET,
    edition: SCHOOL_FINANCE_EDITION,
    url: SCHOOL_FINANCE_URL,
    file: SCHOOL_FINANCE_FILE,
    expectContentType:
      /^application\/(vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|octet-stream)\b/i,
  });
}
