// Detailed school system spending by function, revenue by source, and debt outstanding from the
// Census Bureau / NCES F-33 Annual Survey of School System Finances workbook (`elsec24t.xlsx`).
import type { Readable } from 'node:stream';
import type { FieldMetaRow } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { readXlsxSheets } from '../lib/xlsx.ts';
import type { XlsxValue } from '../lib/xlsx.ts';
import { openDatasetFile, readEditionRecord } from './dataset.ts';
import {
  SCHOOL_FINANCE_DATASET,
  SCHOOL_FINANCE_EDITION,
  SCHOOL_FINANCE_FILE,
  SCHOOL_FINANCE_HEADER,
  SCHOOL_FINANCE_SHEET,
  SCHOOL_FINANCE_UNIT,
  SCHOOL_FINANCE_URL,
} from './school-finance.ts';

/**
 * The F-33 workbook columns through debt activity (`LONGRET`), extending `SCHOOL_FINANCE_HEADER`
 * (which ends at `TOTALEXP`). Trailing percentage (`PCT*`) and per-pupil (`PP*`) columns are
 * allowed in the workbook and ignored.
 */
export const SCHOOL_FINANCE_DETAIL_HEADER = [
  ...SCHOOL_FINANCE_HEADER,
  'TCURSPND',
  'TSALWAGE',
  'TEMPBENE',
  'TCURINST',
  'TCURISAL',
  'TCURIBEN',
  'TCURSSVC',
  'TCURSPUP',
  'TCURSSTA',
  'TCURSGEN',
  'TCURSSCH',
  'TCURSOTH',
  'TCURONON',
  'TCAPOUT',
  'TPAYOTH',
  'TINTRST',
  'DEBTOUT',
  'LONGISSU',
  'LONGRET',
] as const;

export type SchoolFinanceDetailKind = 'spending' | 'revenue' | 'debt';

export type SchoolColumnMeta = {
  readonly kind: SchoolFinanceDetailKind;
  readonly category: string;
  readonly label: string;
  /** True when the column is part of a disjoint top-level sum (`TOTALEXP` or `TOTALREV`). */
  readonly isTopLevel: boolean;
};

/**
 * The 10 disjoint spending-by-function columns whose sum reconciles to `TOTALEXP`.
 * Current spending (`TCURSPND`) equals the first seven; adding capital outlay (`TCAPOUT`),
 * payments to other governments (`TPAYOTH`), and interest (`TINTRST`) gives `TOTALEXP`.
 */
export const SCHOOL_SPENDING_COLUMNS = Object.freeze({
  TCURINST: {
    kind: 'spending',
    category: 'instruction',
    label: 'instruction',
    isTopLevel: true,
  },
  TCURSPUP: {
    kind: 'spending',
    category: 'pupil_support',
    label: 'pupil support',
    isTopLevel: true,
  },
  TCURSSTA: {
    kind: 'spending',
    category: 'staff_support',
    label: 'staff support',
    isTopLevel: true,
  },
  TCURSGEN: {
    kind: 'spending',
    category: 'general_administration',
    label: 'general administration (board and superintendent)',
    isTopLevel: true,
  },
  TCURSSCH: {
    kind: 'spending',
    category: 'school_administration',
    label: 'school administration',
    isTopLevel: true,
  },
  TCURSOTH: {
    kind: 'spending',
    category: 'operation_and_transport',
    label: 'operation, transport and other support',
    isTopLevel: true,
  },
  TCURONON: {
    kind: 'spending',
    category: 'food_service_and_other',
    label: 'food service and other',
    isTopLevel: true,
  },
  TCAPOUT: {
    kind: 'spending',
    category: 'capital_outlay',
    label: 'capital outlay',
    isTopLevel: true,
  },
  TPAYOTH: {
    kind: 'spending',
    category: 'payments_to_other_governments',
    label: 'payments to other governments',
    isTopLevel: true,
  },
  TINTRST: {
    kind: 'spending',
    category: 'interest',
    label: 'interest',
    isTopLevel: true,
  },
} as const satisfies Record<string, SchoolColumnMeta>);

/**
 * Revenue by source columns: the three top-level sources (`TFEDREV`, `TSTREV`, `TLOCREV`) sum to
 * `TOTALREV`, while `LOCRPROP`, `LOCRTAX`, and `LOCRCHAR` detail local revenue components.
 */
export const SCHOOL_REVENUE_COLUMNS = Object.freeze({
  TFEDREV: {
    kind: 'revenue',
    category: 'federal_revenue',
    label: 'federal revenue',
    isTopLevel: true,
  },
  TSTREV: {
    kind: 'revenue',
    category: 'state_revenue',
    label: 'state revenue',
    isTopLevel: true,
  },
  TLOCREV: {
    kind: 'revenue',
    category: 'local_revenue',
    label: 'local revenue',
    isTopLevel: true,
  },
  LOCRPROP: {
    kind: 'revenue',
    category: 'property_tax',
    label: 'property tax',
    isTopLevel: false,
  },
  LOCRTAX: {
    kind: 'revenue',
    category: 'local_taxes',
    label: 'local taxes',
    isTopLevel: false,
  },
  LOCRCHAR: {
    kind: 'revenue',
    category: 'charges',
    label: 'charges',
    isTopLevel: false,
  },
} as const satisfies Record<string, SchoolColumnMeta>);

/** Long-term debt outstanding at end of fiscal year, when present in the workbook. */
export const SCHOOL_DEBT_COLUMNS = Object.freeze({
  DEBTOUT: {
    kind: 'debt',
    category: 'long_term_debt_outstanding',
    label: 'long-term debt outstanding',
    isTopLevel: true,
  },
} as const satisfies Record<string, SchoolColumnMeta>);

export type SchoolSpendingColumn = keyof typeof SCHOOL_SPENDING_COLUMNS;
export type SchoolRevenueColumn = keyof typeof SCHOOL_REVENUE_COLUMNS;
export type SchoolDebtColumn = keyof typeof SCHOOL_DEBT_COLUMNS;
export type SchoolDetailColumn = SchoolSpendingColumn | SchoolRevenueColumn | SchoolDebtColumn;

export const SCHOOL_DETAIL_COLUMNS: Readonly<Record<SchoolDetailColumn, SchoolColumnMeta>> =
  Object.freeze({
    ...SCHOOL_SPENDING_COLUMNS,
    ...SCHOOL_REVENUE_COLUMNS,
    ...SCHOOL_DEBT_COLUMNS,
  });

const REQUIRED_COLUMNS: readonly string[] = [
  'PID6',
  'YRDATA',
  'TOTALREV',
  'TOTALEXP',
  ...Object.keys(SCHOOL_SPENDING_COLUMNS),
  ...Object.keys(SCHOOL_REVENUE_COLUMNS),
];

/** NCES F-33 and Census school finance sentinel tokens representing missing, N/A, or suppressed cells. */
export const NCES_MISSING_SENTINELS: ReadonlySet<string> = new Set([
  '',
  '-1',
  '-2',
  '-9',
  'N',
  'M',
  'Z',
  'NA',
  'N/A',
]);

/** A workbook missing the expected sheet or required F-33 finance columns. */
export class SchoolFinanceDetailHeaderError extends Error {
  override readonly name = 'SchoolFinanceDetailHeaderError';
}

/** A workbook row with an unreadable primary identifier (`PID6`). */
export class SchoolFinanceDetailRowError extends Error {
  override readonly name = 'SchoolFinanceDetailRowError';

  constructor(rowNumber: number, column: string) {
    super(`school finance detail row ${String(rowNumber)}: unreadable ${column}`);
  }
}

export type ParsedSchoolAmount = {
  /** Amount in thousands of dollars as published. */
  readonly thousands: number;
  /** Exact whole dollars (`thousands * 1_000`, rounded only when fractional below $1). */
  readonly dollars: number;
  /** Exact integer cents (`thousands * 100_000`, parsed without floating-point drift). */
  readonly cents: number;
  /** Trimmed string representation as written in the workbook, for proof quotes. */
  readonly printed: string;
};

const NON_NEGATIVE_DECIMAL = /^(\d+)(?:\.(\d+))?$/;

function cellText(value: XlsxValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return String(value);
  }
  return String(value).trim();
}

function padded(value: XlsxValue | undefined, width: number, pattern: RegExp): string | null {
  const raw = cellText(value);
  if (raw === '') return null;
  if (/^\d+$/.test(raw) && raw.length <= width) return raw.padStart(width, '0');
  return pattern.test(raw) ? raw : null;
}

function surveyYear(value: XlsxValue | undefined): number | null {
  const text = cellText(value);
  if (/^\d{2}$/.test(text)) return 2000 + Number(text);
  if (/^\d{4}$/.test(text)) return Number(text);
  return null;
}

/**
 * True when a raw F-33 cell is a known NCES/Census missing, not-applicable, or suppressed sentinel
 * (`-1`, `-2`, `-9`, `'N'`, `'M'`, blank, etc.) or any negative number.
 */
export function isSchoolSentinel(value: XlsxValue | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'number') {
    return !Number.isFinite(value) || value < 0;
  }
  const trimmed = String(value).trim();
  const normalized = trimmed.replaceAll(',', '').toUpperCase();
  if (NCES_MISSING_SENTINELS.has(normalized)) return true;
  if (/^-\d+(?:\.\d+)?$/.test(normalized)) return true;
  return false;
}

/**
 * Scales a non-negative decimal string by `10^scale` using exact BigInt arithmetic (rounding
 * half-up only if more than `scale` fractional digits are present) so values like `0.29` or
 * `1.15` never suffer IEEE-754 floating-point drift.
 */
function scaleDecimalToSafeInt(intPart: string, fracPart: string, scale: number): number | null {
  let scaled: bigint;
  if (fracPart.length <= scale) {
    const combined = intPart + fracPart.padEnd(scale, '0');
    scaled = BigInt(combined);
  } else {
    const kept = fracPart.slice(0, scale);
    const nextDigit = Number(fracPart.charAt(scale));
    scaled = BigInt(intPart + kept) + (nextDigit >= 5 ? 1n : 0n);
  }
  if (scaled > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(scaled);
}

/**
 * Parses a school finance cell expressed in thousands of dollars into exact integer cents and
 * dollars without floating-point rounding drift. Returns `null` for sentinels (`-1`, `-2`, `-9`,
 * `'N'`, blank), negative values, or non-numeric cells.
 */
export function parseSchoolThousands(value: XlsxValue | undefined): ParsedSchoolAmount | null {
  if (isSchoolSentinel(value)) return null;
  const printed = cellText(value);
  const clean = printed.replaceAll(',', '');
  const match = NON_NEGATIVE_DECIMAL.exec(clean);
  if (match === null) return null;
  const intPart = match[1];
  const fracPart = match[2] ?? '';
  if (intPart === undefined) return null;
  // 1 thousand dollars = 1,000 dollars = 100,000 cents (10^5 cents).
  const cents = scaleDecimalToSafeInt(intPart, fracPart, 5);
  const dollars = scaleDecimalToSafeInt(intPart, fracPart, 3);
  if (cents === null || dollars === null) return null;
  const thousands = Number(clean);
  if (!Number.isFinite(thousands)) return null;
  return { thousands, dollars, cents, printed };
}

/** One non-zero spending function, revenue source, or debt amount for a single school system. */
export type SchoolFinanceDetailItem = {
  readonly pid6: string;
  readonly fips: string | null;
  readonly ncesid: string | null;
  readonly year: number;
  readonly column: SchoolDetailColumn;
  readonly kind: SchoolFinanceDetailKind;
  readonly category: string;
  readonly label: string;
  readonly isTopLevel: boolean;
  readonly amountThousands: number;
  readonly amountDollars: number;
  readonly amountCents: number;
  readonly printed: string;
  readonly meta: FieldMetaRow;
};

/** Full parsed finance detail for one school system, with expenditure and revenue reconciliation. */
export type SchoolSystemFinanceDetail = {
  readonly pid6: string;
  readonly fips: string | null;
  readonly ncesid: string | null;
  readonly name: string | null;
  readonly year: number;
  readonly enroll: number | null;
  readonly totalExpThousands: number | null;
  readonly totalExpCents: number | null;
  readonly totalRevThousands: number | null;
  readonly totalRevCents: number | null;
  readonly currentSpendingThousands: number | null;
  readonly debtOutThousands: number | null;
  readonly debtOutCents: number | null;
  readonly spending: readonly SchoolFinanceDetailItem[];
  readonly revenue: readonly SchoolFinanceDetailItem[];
  readonly debt: readonly SchoolFinanceDetailItem[];
  readonly spendingSumCents: number;
  readonly topLevelRevenueSumCents: number;
  /** True when `TOTALEXP` is present and equals the exact sum of the 10 spending functions. */
  readonly reconcilesExpenditure: boolean;
  /** True when `TOTALREV` is present and equals the exact sum of federal + state + local revenue. */
  readonly reconcilesRevenue: boolean;
};

export type SchoolFinanceDetailResult = {
  /** Per-system detail keyed by 6-digit `PID6`. */
  readonly systems: ReadonlyMap<string, SchoolSystemFinanceDetail>;
  /** All emitted non-zero spending, revenue, and debt items across every school system. */
  readonly items: readonly SchoolFinanceDetailItem[];
  readonly rows: number;
  readonly spendingItems: number;
  readonly revenueItems: number;
  readonly debtItems: number;
  /** Rows skipped due to an unreadable fiscal year (`YRDATA`). */
  readonly skippedRows: number;
  /** Individual detail cells skipped because they carried a missing/imputed sentinel. */
  readonly sentinelCells: number;
};

export type ReadSchoolFinanceDetailOptions = {
  readonly url?: string;
  readonly sheet?: string;
};

const SPENDING_KEYS = Object.keys(SCHOOL_SPENDING_COLUMNS) as readonly SchoolSpendingColumn[];
const REVENUE_KEYS = Object.keys(SCHOOL_REVENUE_COLUMNS) as readonly SchoolRevenueColumn[];
const DEBT_KEYS = Object.keys(SCHOOL_DEBT_COLUMNS) as readonly SchoolDebtColumn[];

function buildHeaderIndex(header: readonly XlsxValue[]): Map<string, number> {
  const index = new Map<string, number>();
  header.forEach((cell, i) => {
    const name = cellText(cell);
    if (name !== '' && !index.has(name)) {
      index.set(name, i);
    }
  });
  for (const required of REQUIRED_COLUMNS) {
    if (!index.has(required)) {
      throw new SchoolFinanceDetailHeaderError(
        `school finance detail header is missing required column ${required}`,
      );
    }
  }
  return index;
}

function parseNonNegativeInt(value: XlsxValue | undefined): number | null {
  if (isSchoolSentinel(value)) return null;
  const clean = cellText(value).replaceAll(',', '');
  if (!/^\d+$/.test(clean)) return null;
  const num = Number(clean);
  return Number.isSafeInteger(num) ? num : null;
}

/**
 * Reads spending by function, revenue by source, and debt outstanding for every school system in
 * an F-33 / Census school finance workbook (`elsec24t.xlsx`). Zero values and missing/imputed
 * sentinels (`-1`, `-2`, `-9`, `'N'`, blank) are excluded cleanly from emitted items, and exact
 * integer dollars and cents are preserved without floating-point drift.
 */
export async function readSchoolFinanceDetailFile(
  xlsx: Readable,
  checkedAt: string,
  opts: ReadSchoolFinanceDetailOptions = {},
): Promise<SchoolFinanceDetailResult> {
  const sheet = opts.sheet ?? SCHOOL_FINANCE_SHEET;
  const sourceUrl = opts.url ?? SCHOOL_FINANCE_URL;
  const systems = new Map<string, SchoolSystemFinanceDetail>();
  const items: SchoolFinanceDetailItem[] = [];
  let headerIndex: Map<string, number> | null = null;
  let rows = 0;
  let spendingItems = 0;
  let revenueItems = 0;
  let debtItems = 0;
  let skippedRows = 0;
  let sentinelCells = 0;

  for await (const row of readXlsxSheets(xlsx, { sheets: [sheet] })) {
    if (headerIndex === null) {
      headerIndex = buildHeaderIndex(row.values);
      continue;
    }
    if (row.values.every((value) => value === null || value === '')) {
      continue;
    }
    const at = (column: string): XlsxValue | undefined => {
      const colIdx = headerIndex?.get(column);
      return colIdx === undefined ? undefined : row.values[colIdx];
    };
    const pid6 = padded(at('PID6'), 6, /^\d{6}$/);
    if (pid6 === null) {
      throw new SchoolFinanceDetailRowError(row.rowNumber, 'PID6');
    }
    rows += 1;
    const year = surveyYear(at('YRDATA'));
    if (year === null) {
      skippedRows += 1;
      continue;
    }
    const fips = padded(at('FIPST'), 2, /^\d{2}$/);
    const ncesidRaw = cellText(at('NCESID'));
    const ncesid = ncesidRaw === '' ? null : padded(ncesidRaw, 7, /^[0-9A-Z]{7}$/);
    const nameRaw = cellText(at('NAME'));
    const name = nameRaw === '' ? null : nameRaw;
    const enroll = parseNonNegativeInt(at('ENROLL'));
    const totalExp = parseSchoolThousands(at('TOTALEXP'));
    const totalRev = parseSchoolThousands(at('TOTALREV'));
    const curSpnd = parseSchoolThousands(at('TCURSPND'));
    const debtOut = parseSchoolThousands(at('DEBTOUT'));

    const buildItem = (column: SchoolDetailColumn): SchoolFinanceDetailItem | null => {
      const raw = at(column);
      if (isSchoolSentinel(raw)) {
        sentinelCells += 1;
        return null;
      }
      const parsed = parseSchoolThousands(raw);
      if (parsed === null) {
        sentinelCells += 1;
        return null;
      }
      if (parsed.cents === 0) return null;
      const meta = SCHOOL_DETAIL_COLUMNS[column];
      return {
        pid6,
        fips,
        ncesid,
        year,
        column,
        kind: meta.kind,
        category: meta.category,
        label: meta.label,
        isTopLevel: meta.isTopLevel,
        amountThousands: parsed.thousands,
        amountDollars: parsed.dollars,
        amountCents: parsed.cents,
        printed: parsed.printed,
        meta: {
          source_url: sourceUrl,
          quote: `PID6 ${pid6}, ${column} ${parsed.printed}`,
          confidence: 'medium',
          checked_at: checkedAt,
        },
      };
    };

    const spending: SchoolFinanceDetailItem[] = [];
    let spendingSumCents = 0;
    for (const column of SPENDING_KEYS) {
      const item = buildItem(column);
      if (item !== null) {
        spending.push(item);
        items.push(item);
        spendingItems += 1;
        spendingSumCents += item.amountCents;
      }
    }

    const revenue: SchoolFinanceDetailItem[] = [];
    let topLevelRevenueSumCents = 0;
    for (const column of REVENUE_KEYS) {
      const item = buildItem(column);
      if (item !== null) {
        revenue.push(item);
        items.push(item);
        revenueItems += 1;
        if (item.isTopLevel) {
          topLevelRevenueSumCents += item.amountCents;
        }
      }
    }

    const debt: SchoolFinanceDetailItem[] = [];
    if (headerIndex.has('DEBTOUT')) {
      for (const column of DEBT_KEYS) {
        const item = buildItem(column);
        if (item !== null) {
          debt.push(item);
          items.push(item);
          debtItems += 1;
        }
      }
    }

    systems.set(pid6, {
      pid6,
      fips,
      ncesid,
      name,
      year,
      enroll,
      totalExpThousands: totalExp?.thousands ?? null,
      totalExpCents: totalExp?.cents ?? null,
      totalRevThousands: totalRev?.thousands ?? null,
      totalRevCents: totalRev?.cents ?? null,
      currentSpendingThousands: curSpnd?.thousands ?? null,
      debtOutThousands: debtOut?.thousands ?? null,
      debtOutCents: debtOut?.cents ?? null,
      spending,
      revenue,
      debt,
      spendingSumCents,
      topLevelRevenueSumCents,
      reconcilesExpenditure: totalExp !== null && spendingSumCents === totalExp.cents,
      reconcilesRevenue: totalRev !== null && topLevelRevenueSumCents === totalRev.cents,
    });
  }

  if (headerIndex === null) {
    throw new SchoolFinanceDetailHeaderError(`the workbook has no ${sheet} sheet`);
  }

  return {
    systems,
    items,
    rows,
    spendingItems,
    revenueItems,
    debtItems,
    skippedRows,
    sentinelCells,
  };
}

/** Multiplier reference re-exported for callers converting thousands to cents. */
export const SCHOOL_DETAIL_CENTS_PER_UNIT = SCHOOL_FINANCE_UNIT.centsPerUnit;

const runDetail = new WeakMap<RunContext, Promise<SchoolFinanceDetailResult | null>>();

async function loadSchoolFinanceDetail(ctx: RunContext): Promise<SchoolFinanceDetailResult | null> {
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
    ctx.log.warn('school_finance_detail.unavailable', { dataset: SCHOOL_FINANCE_DATASET });
    return null;
  }
  const read = await readSchoolFinanceDetailFile(
    await openDatasetFile(ctx, key),
    `${record.downloaded_on}T00:00:00.000Z`,
  );
  ctx.log.info('school_finance_detail.read', {
    rows: read.rows,
    systems: read.systems.size,
    spendingItems: read.spendingItems,
    revenueItems: read.revenueItems,
    debtItems: read.debtItems,
    skippedRows: read.skippedRows,
    sentinelCells: read.sentinelCells,
  });
  return read;
}

/**
 * Reads the stored `elsec24t.xlsx` school finance detail once per run, dated by its download day.
 * Returns `null` when the workbook is not yet stored in the bucket.
 */
export function readSchoolFinanceDetail(
  ctx: RunContext,
): Promise<SchoolFinanceDetailResult | null> {
  let found = runDetail.get(ctx);
  if (found === undefined) {
    found = loadSchoolFinanceDetail(ctx);
    runDetail.set(ctx, found);
  }
  return found;
}
