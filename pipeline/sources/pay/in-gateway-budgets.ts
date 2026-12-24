// Indiana Gateway Form 1 Line-Item Budget Estimate reader
// (https://gateway.ifionline.org/public/download.aspx).
// Reads budgeted compensation lines for Township Trustees, Township Boards, City/Town/County
// Councils, and Clerk-Treasurers by matching description words (never brittle numeric account
// codes), summing split lines across funds per unit+office, recording `basis: 'budgeted_line_total'`
// and the budget year, and NEVER dividing board totals by seat count.
// Explicitly refuses Form 100R employee compensation files.
import { parse as parseCsvSync } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import { bucketKeyParts, bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterRecord } from '../../pay/register.ts';
import type { UnitKind } from '../../pay/units.ts';
import { DatasetFileMissingError, EDITION_RECORD_FILE, readEditionRecord } from '../dataset.ts';

export const SOURCE_IDS = ['in-gateway-budgets'] as const;
export const IN_GATEWAY_BUDGETS_DATASET = 'in-gateway-budgets';
export const IN_GATEWAY_DOWNLOAD_URL = 'https://gateway.ifionline.org/public/download.aspx';

export type InBudgetOffice = 'trustee' | 'township_board' | 'council' | 'clerk_treasurer';

const OFFICE_LABELS: Readonly<Record<InBudgetOffice, string>> = {
  trustee: 'Township Trustee',
  township_board: 'Township Board',
  council: 'Council',
  clerk_treasurer: 'Clerk-Treasurer',
};

/** Body-total offices whose line totals cover multiple seats and must NEVER be divided. */
const BODY_TOTAL_OFFICES: ReadonlySet<InBudgetOffice> = new Set(['township_board', 'council']);

export type InGatewayBudgetRecord = {
  readonly state: 'IN';
  readonly budgetYear: number;
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: UnitKind;
  readonly office: InBudgetOffice;
  readonly officeLabel: string;
  readonly basis: 'budgeted_line_total';
  /** True for multi-seat bodies (township board, council); totals are never divided by seat count. */
  readonly isBodyTotal: boolean;
  /** Exact summed budgeted amount in integer cents across all matching funds. */
  readonly amountCents: number;
  /** Exact summed budgeted amount in dollars (`amountCents / 100`). */
  readonly amountDollars: number;
  readonly fundCount: number;
  readonly funds: readonly string[];
  readonly lineCount: number;
  readonly matchedDescriptions: readonly string[];
  readonly sourceUrl: string;
  readonly quote: string;
};

export type InGatewayBudgetParseResult = {
  readonly records: readonly InGatewayBudgetRecord[];
  readonly matchedLines: number;
  readonly skippedUnmatched: number;
  readonly skippedZeroOrNegative: number;
  readonly droppedContact: number;
};

export type InGatewayBudgetParseOptions = {
  readonly budgetYear?: number;
  readonly delimiter?: ',' | '\t';
  readonly sourceUrl?: string;
};

/** Raised when a Form 1 file is missing a required column header. */
export class InGatewayHeaderError extends Error {
  override readonly name = 'InGatewayHeaderError';
  readonly column: string;

  constructor(column: string) {
    super(`Indiana Gateway Form 1 budget file has no ${column} column`);
    this.column = column;
  }
}

/** Raised if an employee compensation (Form 100R) export is accidentally passed to this reader. */
export class InGatewayForm100RError extends Error {
  override readonly name = 'InGatewayForm100RError';

  constructor() {
    super('Refusing Form 100R employee compensation file; this reader accepts Form 1 budgets only');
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

const FORM_100R_FORBIDDEN_HEADERS: ReadonlySet<string> = new Set([
  'employeename',
  'firstname',
  'lastname',
  'totalcompensation',
  'employeecompensation',
  'jobtitle',
  'employeetype',
]);

const COLUMN_ALIASES = {
  budgetYear: ['budgetyear', 'year', 'fiscalyear'],
  county: ['county', 'countyname', 'cntydesc', 'cntyname'],
  unitName: ['unit', 'unitname', 'unitdesc'],
  unitType: ['unittype', 'unittypedesc'],
  fund: ['fund', 'fundname', 'funddesc', 'fundcode'],
  description: [
    'description',
    'linedescription',
    'objectdescription',
    'accountdescription',
    'expendituredescription',
    'itemdescription',
    'lineitem',
    'lineitemdescription',
  ],
  amount: [
    'adoptedbudget',
    'adopted',
    'budgetamount',
    'budgetestimate',
    'publishedbudget',
    'estimate',
    'totalestimate',
    'amount',
    'approvedbudget',
  ],
} as const;

type Form1Columns = {
  readonly budgetYear: number | null;
  readonly county: number;
  readonly unitName: number;
  readonly unitType: number | null;
  readonly fund: number | null;
  readonly description: number;
  readonly amount: number;
};

function resolveForm1Columns(header: readonly string[]): Form1Columns {
  const keys = header.map(headerKey);
  if (keys.some((key) => FORM_100R_FORBIDDEN_HEADERS.has(key))) {
    throw new InGatewayForm100RError();
  }
  const find = (aliases: readonly string[]): number | null => {
    const idx = keys.findIndex((key) => aliases.includes(key));
    return idx === -1 ? null : idx;
  };
  const county = find(COLUMN_ALIASES.county);
  if (county === null) throw new InGatewayHeaderError('County');
  const unitName = find(COLUMN_ALIASES.unitName);
  if (unitName === null) throw new InGatewayHeaderError('Unit Name');
  const description = find(COLUMN_ALIASES.description);
  if (description === null) throw new InGatewayHeaderError('Line Description');
  const amount = find(COLUMN_ALIASES.amount);
  if (amount === null) throw new InGatewayHeaderError('Budget Amount');

  return {
    budgetYear: find(COLUMN_ALIASES.budgetYear),
    county,
    unitName,
    unitType: find(COLUMN_ALIASES.unitType),
    fund: find(COLUMN_ALIASES.fund),
    description,
    amount,
  };
}

/**
 * Terms that disqualify a budget line from representing elected officer compensation (benefits,
 * payroll taxes, office overhead, supplies, deputies, or hired staff).
 */
const EXCLUDED_LINE_RE =
  /\b(?:fica|perf|inprs|medicare|social\s+security|health\s+ins|insurance|benefits?|fringe|unemployment|workers?\s+comp|deputy|deputies|assistant|assistants|investigator|secretary|attorney|legal|counsel|rent|utilities|phone|telephone|postage|supplies?|equipment|mileage|travel|training|education|dues|printing|advertising|bond|bonds|janitor|maintenance|repair|repairs|computer|software|contract|contracts|assistance|poor\s+relief|cemeter(?:y|ies)|fire\s+protection|clerk\s+to\s+trustee|trustee\s+clerk|office\s+help|clerical|staff)\b/iu;

/**
 * Classifies a Form 1 budget line strictly by its description words (never numeric codes).
 * Returns one of the four target offices or `null` when the line is not elected officer pay.
 */
export function classifyForm1Office(
  description: string,
  unitType?: string | null,
): InBudgetOffice | null {
  const norm = collapseSpaces(description).toLowerCase();
  if (norm === '' || EXCLUDED_LINE_RE.test(norm)) return null;

  // Check clerk-treasurer first so "Clerk-Treasurer" is never misclassified.
  if (/\bclerk[\s/-]+treasurer\b/u.test(norm)) {
    return 'clerk_treasurer';
  }

  // Check township board before trustee so "Township Board" / "Advisory Board" stays distinct.
  if (
    /\btownship\s+board\b/u.test(norm) ||
    (/\b(?:advisory\s+board|board\s+members?)\b/u.test(norm) &&
      (unitType?.toLowerCase().includes('township') ?? false))
  ) {
    return 'township_board';
  }

  // Match township trustee compensation lines (single-holder office).
  if (/\btrustee\b/u.test(norm) && !/\b(?:library|school|cemetery|hospital|fire)\b/u.test(norm)) {
    return 'trustee';
  }

  // Match city, town, common, or county council compensation lines.
  if (/\bcouncil\b/u.test(norm) && !/\b(?:youth|advisory|plan|planning|economic)\b/u.test(norm)) {
    return 'council';
  }

  return null;
}

/** Parses a dollar/numeric string into integer cents, returning null if invalid or negative. */
export function parseBudgetCents(raw: string): number | null {
  const cleaned = collapseSpaces(raw).replace(/^\$/u, '').replace(/,/gu, '');
  if (cleaned === '') return null;
  if (!/^-?\d+(?:\.\d{1,2})?$/u.test(cleaned)) return null;
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * 100);
}

/** Infers Census unit kind from Gateway unit type and unit name. */
function inferInUnitKind(
  unitType: string | null,
  unitName: string,
  office: InBudgetOffice,
): UnitKind {
  const combined = `${unitType ?? ''} ${unitName}`.toLowerCase();
  if (/\btownship\b/u.test(combined) || office === 'trustee' || office === 'township_board') {
    return 'township';
  }
  if (/\bcounty\b/u.test(combined)) return 'county';
  if (/\b(?:city|town|municipal|civil\s+city|civil\s+town)\b/u.test(combined)) return 'city';
  if (/\bschool\b/u.test(combined)) return 'school_district';
  return office === 'clerk_treasurer' ? 'city' : 'special_district';
}

function formatDollars(cents: number): string {
  const dollars = Math.floor(cents / 100);
  const rem = cents % 100;
  return rem === 0
    ? `$${dollars.toLocaleString('en-US')}`
    : `$${dollars.toLocaleString('en-US')}.${String(rem).padStart(2, '0')}`;
}

function detectDelimiter(text: string): ',' | '\t' {
  const firstLine = text.split(/\r?\n/u, 1)[0] ?? '';
  const tabs = (firstLine.match(/\t/gu) ?? []).length;
  const commas = (firstLine.match(/,/gu) ?? []).length;
  return tabs > commas ? '\t' : ',';
}

type Accumulator = {
  readonly budgetYear: number;
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: UnitKind;
  readonly office: InBudgetOffice;
  amountCents: number;
  lineCount: number;
  readonly funds: Set<string>;
  readonly descriptions: Set<string>;
};

/**
 * Parses pre-split CSV/TSV Form 1 budget rows, matching offices by description words and summing
 * split lines across funds per `(budgetYear, county, unitName, office)`.
 * Board totals are NEVER divided by seat count.
 */
export function parseInGatewayForm1Rows(
  rows: readonly (readonly string[])[],
  opts: InGatewayBudgetParseOptions = {},
): InGatewayBudgetParseResult {
  const sourceUrl = opts.sourceUrl ?? IN_GATEWAY_DOWNLOAD_URL;
  const header = rows[0];
  if (header === undefined || header.length === 0) {
    throw new InGatewayHeaderError('County');
  }
  const cols = resolveForm1Columns(header);

  const buckets = new Map<string, Accumulator>();
  let matchedLines = 0;
  let skippedUnmatched = 0;
  let skippedZeroOrNegative = 0;
  let droppedContact = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined || row.every((cell) => collapseSpaces(cell) === '')) continue;

    const county = collapseSpaces(row[cols.county] ?? '');
    const unitName = collapseSpaces(row[cols.unitName] ?? '');
    const unitType = cols.unitType !== null ? collapseSpaces(row[cols.unitType] ?? '') : null;
    const fund = cols.fund !== null ? collapseSpaces(row[cols.fund] ?? '') : '';
    const description = collapseSpaces(row[cols.description] ?? '');
    const amountRaw = collapseSpaces(row[cols.amount] ?? '');

    if (county === '' || unitName === '' || description === '') {
      skippedUnmatched += 1;
      continue;
    }

    if (
      [county, unitName, unitType, fund, description].some(
        (field) => field !== null && field !== '' && looksPersonal(field),
      )
    ) {
      droppedContact += 1;
      continue;
    }

    const office = classifyForm1Office(description, unitType);
    if (office === null) {
      skippedUnmatched += 1;
      continue;
    }

    const amountCents = parseBudgetCents(amountRaw);
    if (amountCents === null || amountCents <= 0) {
      skippedZeroOrNegative += 1;
      continue;
    }

    let budgetYear = opts.budgetYear ?? null;
    if (cols.budgetYear !== null) {
      const yearRaw = collapseSpaces(row[cols.budgetYear] ?? '');
      const parsedYear = Number.parseInt(yearRaw, 10);
      if (/^20\d{2}$/u.test(yearRaw) && Number.isFinite(parsedYear)) {
        budgetYear = parsedYear;
      }
    }
    if (budgetYear === null) {
      throw new InGatewayHeaderError('Budget Year');
    }

    matchedLines += 1;
    const key = `${String(budgetYear)}|${county.toLowerCase()}|${unitName.toLowerCase()}|${office}`;
    const existing = buckets.get(key);
    if (existing === undefined) {
      const acc: Accumulator = {
        budgetYear,
        county,
        unitName,
        unitKind: inferInUnitKind(unitType, unitName, office),
        office,
        amountCents,
        lineCount: 1,
        funds: new Set(fund === '' ? ['Unspecified Fund'] : [fund]),
        descriptions: new Set([description]),
      };
      buckets.set(key, acc);
    } else {
      existing.amountCents += amountCents;
      existing.lineCount += 1;
      existing.funds.add(fund === '' ? 'Unspecified Fund' : fund);
      existing.descriptions.add(description);
    }
  }

  const records: InGatewayBudgetRecord[] = [];
  for (const acc of buckets.values()) {
    const funds = [...acc.funds].sort();
    const matchedDescriptions = [...acc.descriptions].sort();
    const officeLabel = OFFICE_LABELS[acc.office];
    const isBodyTotal = BODY_TOTAL_OFFICES.has(acc.office);
    const totalQualifier = isBodyTotal ? 'budgeted board total' : 'budgeted line total';
    records.push({
      state: 'IN',
      budgetYear: acc.budgetYear,
      county: acc.county,
      unitName: acc.unitName,
      unitKind: acc.unitKind,
      office: acc.office,
      officeLabel,
      basis: 'budgeted_line_total',
      isBodyTotal,
      amountCents: acc.amountCents,
      amountDollars: acc.amountCents / 100,
      fundCount: funds.length,
      funds,
      lineCount: acc.lineCount,
      matchedDescriptions,
      sourceUrl,
      quote: `Indiana Gateway Form 1 Budget (${String(acc.budgetYear)}), ${acc.unitName} (${acc.county} County), ${officeLabel}: ${formatDollars(acc.amountCents)} ${totalQualifier} across ${String(funds.length)} fund(s)`,
    });
  }

  return {
    records,
    matchedLines,
    skippedUnmatched,
    skippedZeroOrNegative,
    droppedContact,
  };
}

/** Parses an Indiana Gateway Form 1 CSV or TSV download into unit+office budgeted totals. */
export function parseInGatewayForm1Text(
  text: string,
  opts: InGatewayBudgetParseOptions = {},
): InGatewayBudgetParseResult {
  const delimiter = opts.delimiter ?? detectDelimiter(text);
  const parsed = parseCsvSync(text, {
    bom: true,
    delimiter,
    relax_column_count: true,
    skip_empty_lines: true,
  });
  return parseInGatewayForm1Rows(parsed, opts);
}

/**
 * Converts single-seat Form 1 budgeted compensation records (`trustee`, `clerk_treasurer`) into
 * pipeline `RegisterRecord` entries. Multi-seat body totals (`township_board`, `council`) are
 * never divided and are omitted here so board line totals are never misrepresented as per-seat pay.
 */
export function toInGatewayBudgetRegisterRecords(
  records: readonly InGatewayBudgetRecord[],
): RegisterRecord[] {
  const out: RegisterRecord[] = [];
  for (const record of records) {
    if (record.isBodyTotal) continue;
    out.push({
      year: record.budgetYear,
      unit: {
        name: record.unitName,
        county: record.county,
        kind: record.unitKind,
      },
      position: record.officeLabel,
      annual_observed: true,
      rate: {
        kind: 'salary',
        amount_cents: record.amountCents,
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

const IN_GATEWAY_BUDGETS_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'Township Trustee', office_type_id: 'township-officer', title_contains: 'Trustee' },
  { position: 'Clerk-Treasurer', office_type_id: 'city-officer', title_contains: 'Clerk' },
]);

async function* inGatewayBudgetRows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
  if (state !== 'IN') return;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(IN_GATEWAY_BUDGETS_DATASET))) {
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
    const record = await readEditionRecord(ctx, IN_GATEWAY_BUDGETS_DATASET, edition);
    if (record === null) continue;
    for (const file of record.files) {
      const key = bucketKeys.dataset(IN_GATEWAY_BUDGETS_DATASET, edition, file.name);
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) throw new DatasetFileMissingError(key);
      const text = new TextDecoder('utf-8').decode(bytes);
      const parsed = parseInGatewayForm1Text(text, {
        budgetYear: Number(edition),
        sourceUrl: file.url ?? record.source_url,
      });
      yield* toInGatewayBudgetRegisterRecords(parsed.records);
    }
  }
}

export const inGatewayBudgetsRegister: PayRegister = {
  id: IN_GATEWAY_BUDGETS_DATASET,
  states: ['IN'],
  fetch: () => Promise.resolve(null),
  rows: (ctx, state) => inGatewayBudgetRows(ctx, state),
  titleMap: () => Promise.resolve(IN_GATEWAY_BUDGETS_TITLE_MAP),
};
