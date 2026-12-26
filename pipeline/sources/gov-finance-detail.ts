// Complete Census Bureau Individual Unit File breakdown: every direct spending function (core and
// remaining so parts reconcile exactly with total expenditure), interest on debt, assistance and
// subsidies, insurance trust benefits, intergovernmental expenditure, taxes by kind,
// intergovernmental aid (federal, state, local), current charges, miscellaneous revenue, and debt
// outstanding, with strict R (reported) vs I (imputed) flag tracking.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import { GOV_FINANCE_ITEMS } from '../stages/base/finance-items.ts';
import { datasetTempFile, readEditionRecord } from './dataset.ts';
import {
  GovFinanceLayoutError,
  UNIT_FILES,
  UNIT_FILE_LAYOUT,
  readUnitList,
} from './gov-finance.ts';
import type { UnitFileSpec } from './gov-finance.ts';

export type FunctionMeta = {
  readonly code: string;
  readonly key: string;
  readonly label: string;
  /** True for functions outside the initial 24-function core set so all direct spending adds up. */
  readonly isRemaining: boolean;
};

/** The 24 primary local-government spending functions. */
export const CORE_EXPENDITURE_FUNCTIONS: Readonly<Record<string, FunctionMeta>> = Object.freeze({
  '01': { code: '01', key: 'airports', label: 'airports', isRemaining: false },
  '04': { code: '04', key: 'jails_and_prisons', label: 'jails and prisons', isRemaining: false },
  '05': { code: '05', key: 'other_corrections', label: 'other corrections', isRemaining: false },
  '23': {
    code: '23',
    key: 'financial_administration',
    label: 'financial administration',
    isRemaining: false,
  },
  '24': { code: '24', key: 'fire_protection', label: 'fire protection', isRemaining: false },
  '25': { code: '25', key: 'courts_and_legal', label: 'courts and legal', isRemaining: false },
  '29': { code: '29', key: 'central_staff', label: 'central staff', isRemaining: false },
  '31': {
    code: '31',
    key: 'general_public_buildings',
    label: 'general public buildings',
    isRemaining: false,
  },
  '32': { code: '32', key: 'health', label: 'health', isRemaining: false },
  '36': { code: '36', key: 'hospitals', label: 'hospitals', isRemaining: false },
  '44': { code: '44', key: 'highways', label: 'highways', isRemaining: false },
  '50': {
    code: '50',
    key: 'housing_and_community_development',
    label: 'housing and community development',
    isRemaining: false,
  },
  '52': { code: '52', key: 'libraries', label: 'libraries', isRemaining: false },
  '59': { code: '59', key: 'natural_resources', label: 'natural resources', isRemaining: false },
  '60': { code: '60', key: 'parking', label: 'parking', isRemaining: false },
  '61': {
    code: '61',
    key: 'parks_and_recreation',
    label: 'parks and recreation',
    isRemaining: false,
  },
  '62': { code: '62', key: 'police_protection', label: 'police protection', isRemaining: false },
  '66': {
    code: '66',
    key: 'inspection_and_regulation',
    label: 'inspection and regulation',
    isRemaining: false,
  },
  '79': { code: '79', key: 'public_welfare', label: 'public welfare', isRemaining: false },
  '80': { code: '80', key: 'sewerage', label: 'sewerage', isRemaining: false },
  '81': { code: '81', key: 'solid_waste', label: 'solid waste', isRemaining: false },
  '87': { code: '87', key: 'water_transport_ports', label: 'ports', isRemaining: false },
  '91': { code: '91', key: 'water_supply', label: 'water supply', isRemaining: false },
  '92': { code: '92', key: 'electric_power', label: 'electric power', isRemaining: false },
});

/**
 * Remaining direct expenditure functions (`89`, `03`, `94`, `93`, `12`, `77`, `45`, `90`, `16`, `18`,
 * plus state-level `21`, `22`, `27`, `85`) so function parts reconcile completely with total
 * direct expenditure.
 */
export const REMAINING_EXPENDITURE_FUNCTIONS: Readonly<Record<string, FunctionMeta>> =
  Object.freeze({
    '03': {
      code: '03',
      key: 'commercial_activities',
      label: 'miscellaneous commercial activities',
      isRemaining: true,
    },
    '12': {
      code: '12',
      key: 'dependent_schools',
      label: 'elementary and secondary education',
      isRemaining: true,
    },
    '16': {
      code: '16',
      key: 'higher_education_auxiliary',
      label: 'higher education auxiliary enterprises',
      isRemaining: true,
    },
    '18': {
      code: '18',
      key: 'higher_education',
      label: 'higher education',
      isRemaining: true,
    },
    '21': {
      code: '21',
      key: 'other_education',
      label: 'other education',
      isRemaining: true,
    },
    '22': {
      code: '22',
      key: 'employment_security',
      label: 'employment security administration',
      isRemaining: true,
    },
    '27': {
      code: '27',
      key: 'other_public_safety',
      label: 'other public safety (function 27)',
      isRemaining: true,
    },
    '45': {
      code: '45',
      key: 'toll_highways',
      label: 'toll highways',
      isRemaining: true,
    },
    '77': {
      code: '77',
      key: 'welfare_institutions',
      label: 'welfare institutions',
      isRemaining: true,
    },
    '85': {
      code: '85',
      key: 'veterans_assistance',
      label: 'veterans assistance',
      isRemaining: true,
    },
    '89': {
      code: '89',
      key: 'other_general_government',
      label: 'other',
      isRemaining: true,
    },
    '90': {
      code: '90',
      key: 'liquor_stores',
      label: 'liquor stores',
      isRemaining: true,
    },
    '93': {
      code: '93',
      key: 'gas_utilities',
      label: 'gas utilities',
      isRemaining: true,
    },
    '94': {
      code: '94',
      key: 'transit_utilities',
      label: 'transit utilities',
      isRemaining: true,
    },
  });

/** Every 2-digit Census direct expenditure function (38 functions total). */
export const EXPENDITURE_FUNCTIONS: Readonly<Record<string, FunctionMeta>> = Object.freeze({
  ...CORE_EXPENDITURE_FUNCTIONS,
  ...REMAINING_EXPENDITURE_FUNCTIONS,
});

export type TaxKind =
  | 'property'
  | 'general_sales'
  | 'selective_sales'
  | 'individual_income'
  | 'corporate_income'
  | 'license'
  | 'other_tax';

export const TAX_KIND_LABELS: Readonly<Record<TaxKind, string>> = Object.freeze({
  property: 'property tax',
  general_sales: 'general sales tax',
  selective_sales: 'selective sales taxes',
  individual_income: 'individual income tax',
  corporate_income: 'corporate income tax',
  license: 'license taxes',
  other_tax: 'other taxes',
});

/** Exact Census `T` item code to tax kind mapping covering all 25 tax item codes. */
export const TAX_ITEM_KINDS: Readonly<Record<string, TaxKind>> = Object.freeze({
  T01: 'property',
  T09: 'general_sales',
  T10: 'selective_sales',
  T11: 'selective_sales',
  T12: 'selective_sales',
  T13: 'selective_sales',
  T14: 'selective_sales',
  T15: 'selective_sales',
  T16: 'selective_sales',
  T19: 'selective_sales',
  T20: 'license',
  T21: 'license',
  T22: 'license',
  T23: 'license',
  T24: 'license',
  T25: 'license',
  T27: 'license',
  T28: 'license',
  T29: 'license',
  T40: 'individual_income',
  T41: 'corporate_income',
  T50: 'other_tax',
  T51: 'other_tax',
  T53: 'other_tax',
  T99: 'other_tax',
});

export type AidKind = 'federal_aid' | 'state_aid' | 'local_transfers';

export const AID_KIND_LABELS: Readonly<Record<AidKind, string>> = Object.freeze({
  federal_aid: 'federal intergovernmental aid',
  state_aid: 'state intergovernmental aid',
  local_transfers: 'local intergovernmental transfers',
});

export type DebtKind =
  | 'long_term_debt_outstanding'
  | 'short_term_debt_outstanding'
  | 'long_term_debt_beginning'
  | 'long_term_debt_issued'
  | 'long_term_debt_retired'
  | 'short_term_debt_beginning';

export const DEBT_ITEM_KINDS: Readonly<
  Record<string, { readonly kind: DebtKind; readonly label: string; readonly isEndOfFy: boolean }>
> = Object.freeze({
  '49U': {
    kind: 'long_term_debt_outstanding',
    label: 'long-term debt outstanding (end of fiscal year)',
    isEndOfFy: true,
  },
  '64V': {
    kind: 'short_term_debt_outstanding',
    label: 'short-term debt outstanding (end of fiscal year)',
    isEndOfFy: true,
  },
  '19U': {
    kind: 'long_term_debt_beginning',
    label: 'long-term debt outstanding (beginning of fiscal year)',
    isEndOfFy: false,
  },
  '29U': {
    kind: 'long_term_debt_issued',
    label: 'long-term debt issued',
    isEndOfFy: false,
  },
  '39U': {
    kind: 'long_term_debt_retired',
    label: 'long-term debt retired',
    isEndOfFy: false,
  },
  '61V': {
    kind: 'short_term_debt_beginning',
    label: 'short-term debt outstanding (beginning of fiscal year)',
    isEndOfFy: false,
  },
});

export const INTEREST_CODES: ReadonlySet<string> = new Set(['I89', 'I91', 'I92', 'I93', 'I94']);
export const ASSISTANCE_CODES: ReadonlySet<string> = new Set(['J19']);
export const INSURANCE_BENEFIT_CODES: ReadonlySet<string> = new Set(['Y05', 'Y06', 'Y14', 'Y53']);

export type ClassifiedFinanceItem =
  | {
      readonly category: 'direct_function';
      readonly fn: FunctionMeta;
      readonly object: 'current' | 'capital';
    }
  | { readonly category: 'interest' }
  | { readonly category: 'assistance' }
  | { readonly category: 'insurance_benefits' }
  | { readonly category: 'insurance_other' }
  | {
      readonly category: 'intergovernmental_expenditure';
      readonly recipient: 'L' | 'M' | 'Q' | 'S';
    }
  | { readonly category: 'tax'; readonly taxKind: TaxKind }
  | { readonly category: 'aid'; readonly aidKind: AidKind }
  | { readonly category: 'debt'; readonly debtKind: DebtKind; readonly isEndOfFy: boolean }
  | { readonly category: 'charges' }
  | { readonly category: 'misc_revenue' };

/**
 * Classifies a 3-character Census finance item code into its expenditure, tax, aid, debt, or
 * revenue bucket. Returns `null` only for genuinely unrecognized codes.
 */
export function classifyFinanceItem(code: string): ClassifiedFinanceItem | null {
  if (Object.hasOwn(DEBT_ITEM_KINDS, code)) {
    const debt = DEBT_ITEM_KINDS[code];
    if (debt !== undefined) {
      return { category: 'debt', debtKind: debt.kind, isEndOfFy: debt.isEndOfFy };
    }
  }
  if (INTEREST_CODES.has(code)) {
    return { category: 'interest' };
  }
  if (ASSISTANCE_CODES.has(code)) {
    return { category: 'assistance' };
  }
  if (INSURANCE_BENEFIT_CODES.has(code)) {
    return { category: 'insurance_benefits' };
  }
  if (Object.hasOwn(TAX_ITEM_KINDS, code)) {
    const taxKind = TAX_ITEM_KINDS[code];
    if (taxKind !== undefined) {
      return { category: 'tax', taxKind };
    }
  }
  const object = code.charAt(0);
  const fnCode = code.slice(1, 3);
  if (object === 'E' || object === 'F' || object === 'G' || object === 'K') {
    const fn = Object.hasOwn(EXPENDITURE_FUNCTIONS, fnCode)
      ? EXPENDITURE_FUNCTIONS[fnCode]
      : undefined;
    if (fn === undefined) return null;
    return { category: 'direct_function', fn, object: object === 'E' ? 'current' : 'capital' };
  }
  if (object === 'L' || object === 'M' || object === 'Q' || object === 'S') {
    return Object.hasOwn(GOV_FINANCE_ITEMS, code)
      ? { category: 'intergovernmental_expenditure', recipient: object }
      : null;
  }
  if (object === 'B' && /^\d{2}$/.test(fnCode)) {
    return { category: 'aid', aidKind: 'federal_aid' };
  }
  if (object === 'C' && /^\d{2}$/.test(fnCode)) {
    return { category: 'aid', aidKind: 'state_aid' };
  }
  if (object === 'D' && /^\d{2}$/.test(fnCode)) {
    return { category: 'aid', aidKind: 'local_transfers' };
  }
  if (object === 'A' && Object.hasOwn(GOV_FINANCE_ITEMS, code)) {
    return { category: 'charges' };
  }
  if (object === 'U' && Object.hasOwn(GOV_FINANCE_ITEMS, code)) {
    return { category: 'misc_revenue' };
  }
  if (object === 'Y' && Object.hasOwn(GOV_FINANCE_ITEMS, code)) {
    return { category: 'insurance_other' };
  }
  return null;
}

/** One parsed Census Individual Unit File line, including its `R` (reported) vs `I` (imputed) flag. */
export type DetailedItemLine = {
  readonly id: string;
  readonly fips: string;
  /** 0 state, 1 county, 2 city, 3 township, 4 special district, 5 school district. */
  readonly type: number;
  readonly pid6: string;
  readonly item: string;
  readonly amountThousands: number;
  readonly amountCents: number;
  readonly year: number;
  /** Raw imputation flag at position 31 (1 or 2 characters, e.g. `R` or `I`). */
  readonly flag: string;
  /** True whenever the line is imputed (`I`) rather than reported (`R`). */
  readonly imputed: boolean;
};

const ID = /^\d{12}$/;
const ITEM = /^[0-9A-Z]{3}$/;
const AMOUNT = /^ *-?\d+$/;
const YEAR = /^\d{4}$/;
const FLAG = /^[A-Z ]{1,2}$/;

const DATA_ENTRY = /^[^/]+\/\d{4}FinEstDAT_[^/]*\.txt$/;
const PID_ENTRY = /^[^/]+\/Fin_PID_\d{4}\.txt$/;

/** True when a Census record flag marks an imputed line (`I`, `IR`, `RI`, `II`, etc.). */
export function isFlagImputed(flag: string): boolean {
  return flag.toUpperCase().includes('I');
}

/** True when a Census record flag affirmatively confirms a reported line (`R` or `RR`). */
export function isFlagReported(flag: string): boolean {
  const trimmed = flag.trim().toUpperCase();
  return trimmed.length > 0 && !trimmed.includes('I') && /^R+$/.test(trimmed);
}

const slice = (line: string, [start, end]: readonly [number, number]): string =>
  line.slice(start, end);

/**
 * Streams every non-blank data record from a Census Individual Unit File, validating the fixed
 * 32-character (or 33-character with 2-char flag) layout and reading the `R`/`I` imputation flag
 * at position 31.
 */
export async function* readDetailedItemLines(body: Readable): AsyncIterable<DetailedItemLine> {
  const L = UNIT_FILE_LAYOUT;
  const rl = createInterface({ input: body, crlfDelay: Infinity });
  let lineNumber = 0;
  for await (const line of rl) {
    lineNumber += 1;
    if (line.trim() === '') continue;
    const id = slice(line, L.id);
    const item = slice(line, L.item);
    const amount = slice(line, L.amount);
    const year = slice(line, L.year);
    const flag = line.slice(L.year[1]);
    if (
      line.length < L.recordLength ||
      line.length > L.recordLength + 1 ||
      !ID.test(id) ||
      !ITEM.test(item) ||
      !AMOUNT.test(amount) ||
      !YEAR.test(year) ||
      !FLAG.test(flag)
    ) {
      throw new GovFinanceLayoutError(`unit file line ${String(lineNumber)} is not of the layout`);
    }
    const amountThousands = Number(amount.trim());
    const amountCents = amountThousands * L.centsPerUnit;
    if (!Number.isSafeInteger(amountCents)) {
      throw new GovFinanceLayoutError(`unit file line ${String(lineNumber)}: amount out of range`);
    }
    const normalizedFlag = flag.trim().toUpperCase();
    // Treat any non-reported flag (including `I` or blank) conservatively as imputed unless `R`.
    const imputed = isFlagImputed(normalizedFlag) || !isFlagReported(normalizedFlag);
    yield {
      id,
      fips: slice(line, L.state),
      type: Number(slice(line, L.type)),
      pid6: slice(line, L.pid6),
      item,
      amountThousands,
      amountCents,
      year: Number(year),
      flag: normalizedFlag,
      imputed,
    };
  }
}

/** A summed finance bucket with its imputation taint and contributing item codes. */
export type FinanceBucket = {
  readonly amountThousands: number;
  readonly amountCents: number;
  /** True if ANY contributing line was imputed (`I`) or lacked a reported (`R`) flag. */
  readonly imputed: boolean;
  readonly lineCount: number;
  readonly itemCodes: readonly string[];
};

/** Direct spending for one 2-digit function (current `E` + capital `F`/`G`/`K`). */
export type FunctionSpendingBucket = {
  readonly code: string;
  readonly key: string;
  readonly label: string;
  readonly isRemaining: boolean;
  readonly currentThousands: number;
  readonly capitalThousands: number;
  readonly amountThousands: number;
  readonly amountCents: number;
  readonly imputed: boolean;
  readonly lineCount: number;
  readonly itemCodes: readonly string[];
};

export type UnitExpenditureSummary = {
  readonly functionsTotalThousands: number;
  readonly interestThousands: number;
  readonly assistanceThousands: number;
  readonly insuranceBenefitsThousands: number;
  readonly directTotalThousands: number;
  readonly intergovernmentalThousands: number;
  readonly totalExpenditureThousands: number;
};

export type UnitDebtDetail = {
  readonly longTermEndOfFy: FinanceBucket | null;
  readonly shortTermEndOfFy: FinanceBucket | null;
  readonly totalOutstandingThousands: number;
  readonly totalOutstandingCents: number;
  readonly totalOutstandingImputed: boolean;
  readonly longTermBeginning: FinanceBucket | null;
  readonly longTermIssued: FinanceBucket | null;
  readonly longTermRetired: FinanceBucket | null;
  readonly shortTermBeginning: FinanceBucket | null;
};

export type UnitFinanceDetail = {
  readonly id: string;
  readonly fips: string;
  readonly type: number;
  readonly pid6: string;
  readonly year: number;
  readonly hasImputedItems: boolean;
  readonly reportedLineCount: number;
  readonly imputedLineCount: number;
  /** Direct spending by 2-digit function code (`E`, `F`, `G`, `K`). */
  readonly functions: ReadonlyMap<string, FunctionSpendingBucket>;
  readonly interest: FinanceBucket | null;
  readonly assistance: FinanceBucket | null;
  readonly insuranceBenefits: FinanceBucket | null;
  readonly intergovernmentalExpenditure: FinanceBucket | null;
  readonly expenditureSummary: UnitExpenditureSummary;
  /** Taxes grouped by kind (`property`, `general_sales`, `selective_sales`, income, license, other). */
  readonly taxes: ReadonlyMap<TaxKind, FinanceBucket>;
  readonly totalTaxesThousands: number;
  readonly totalTaxesCents: number;
  readonly totalTaxesImputed: boolean;
  /** Intergovernmental revenue grouped by source (`federal_aid`, `state_aid`, `local_transfers`). */
  readonly aid: ReadonlyMap<AidKind, FinanceBucket>;
  readonly totalAidThousands: number;
  readonly totalAidCents: number;
  readonly totalAidImputed: boolean;
  readonly debt: UnitDebtDetail;
  readonly charges: FinanceBucket | null;
  readonly miscRevenue: FinanceBucket | null;
};

export type UnitFinanceDetailResult = {
  /** By FIPS state, then PID6. */
  readonly units: ReadonlyMap<string, ReadonlyMap<string, UnitFinanceDetail>>;
  readonly unknownCodes: readonly string[];
  readonly lines: number;
  readonly reportedLines: number;
  readonly imputedLines: number;
  readonly unlisted: number;
};

type MutableBucket = {
  amountThousands: number;
  imputed: boolean;
  lineCount: number;
  itemCodes: Set<string>;
};

type MutableFunctionBucket = {
  readonly fn: FunctionMeta;
  currentThousands: number;
  capitalThousands: number;
  imputed: boolean;
  lineCount: number;
  itemCodes: Set<string>;
};

type MutableUnit = {
  readonly id: string;
  readonly fips: string;
  readonly type: number;
  readonly pid6: string;
  readonly year: number;
  reportedLineCount: number;
  imputedLineCount: number;
  readonly functions: Map<string, MutableFunctionBucket>;
  interest: MutableBucket | null;
  assistance: MutableBucket | null;
  insuranceBenefits: MutableBucket | null;
  intergovernmentalExpenditure: MutableBucket | null;
  readonly taxes: Map<TaxKind, MutableBucket>;
  readonly aid: Map<AidKind, MutableBucket>;
  readonly debt: Map<DebtKind, MutableBucket>;
  charges: MutableBucket | null;
  miscRevenue: MutableBucket | null;
};

function addBucket(
  bucket: MutableBucket | null,
  amountThousands: number,
  imputed: boolean,
  item: string,
): MutableBucket {
  if (bucket === null) {
    return {
      amountThousands,
      imputed,
      lineCount: 1,
      itemCodes: new Set([item]),
    };
  }
  bucket.amountThousands += amountThousands;
  bucket.imputed = bucket.imputed || imputed;
  bucket.lineCount += 1;
  bucket.itemCodes.add(item);
  return bucket;
}

function freezeBucket(bucket: MutableBucket | null): FinanceBucket | null {
  if (bucket === null) return null;
  return {
    amountThousands: bucket.amountThousands,
    amountCents: bucket.amountThousands * UNIT_FILE_LAYOUT.centsPerUnit,
    imputed: bucket.imputed,
    lineCount: bucket.lineCount,
    itemCodes: [...bucket.itemCodes].sort(),
  };
}

function finalizeUnit(raw: MutableUnit): UnitFinanceDetail {
  const functions = new Map<string, FunctionSpendingBucket>();
  let functionsTotalThousands = 0;
  for (const [code, bucket] of [...raw.functions.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const amountThousands = bucket.currentThousands + bucket.capitalThousands;
    functionsTotalThousands += amountThousands;
    functions.set(code, {
      code: bucket.fn.code,
      key: bucket.fn.key,
      label: bucket.fn.label,
      isRemaining: bucket.fn.isRemaining,
      currentThousands: bucket.currentThousands,
      capitalThousands: bucket.capitalThousands,
      amountThousands,
      amountCents: amountThousands * UNIT_FILE_LAYOUT.centsPerUnit,
      imputed: bucket.imputed,
      lineCount: bucket.lineCount,
      itemCodes: [...bucket.itemCodes].sort(),
    });
  }

  const interest = freezeBucket(raw.interest);
  const assistance = freezeBucket(raw.assistance);
  const insuranceBenefits = freezeBucket(raw.insuranceBenefits);
  const intergovernmentalExpenditure = freezeBucket(raw.intergovernmentalExpenditure);

  const interestThousands = interest?.amountThousands ?? 0;
  const assistanceThousands = assistance?.amountThousands ?? 0;
  const insuranceBenefitsThousands = insuranceBenefits?.amountThousands ?? 0;
  const directTotalThousands =
    functionsTotalThousands + interestThousands + assistanceThousands + insuranceBenefitsThousands;
  const intergovernmentalThousands = intergovernmentalExpenditure?.amountThousands ?? 0;
  const totalExpenditureThousands = directTotalThousands + intergovernmentalThousands;

  const taxes = new Map<TaxKind, FinanceBucket>();
  let totalTaxesThousands = 0;
  let totalTaxesImputed = false;
  for (const [kind, bucket] of raw.taxes) {
    const frozen = freezeBucket(bucket);
    if (frozen !== null) {
      taxes.set(kind, frozen);
      totalTaxesThousands += frozen.amountThousands;
      totalTaxesImputed = totalTaxesImputed || frozen.imputed;
    }
  }

  const aid = new Map<AidKind, FinanceBucket>();
  let totalAidThousands = 0;
  let totalAidImputed = false;
  for (const [kind, bucket] of raw.aid) {
    const frozen = freezeBucket(bucket);
    if (frozen !== null) {
      aid.set(kind, frozen);
      totalAidThousands += frozen.amountThousands;
      totalAidImputed = totalAidImputed || frozen.imputed;
    }
  }

  const longTermEndOfFy = freezeBucket(raw.debt.get('long_term_debt_outstanding') ?? null);
  const shortTermEndOfFy = freezeBucket(raw.debt.get('short_term_debt_outstanding') ?? null);
  const totalOutstandingThousands =
    (longTermEndOfFy?.amountThousands ?? 0) + (shortTermEndOfFy?.amountThousands ?? 0);
  const totalOutstandingImputed =
    (longTermEndOfFy?.imputed ?? false) || (shortTermEndOfFy?.imputed ?? false);

  return {
    id: raw.id,
    fips: raw.fips,
    type: raw.type,
    pid6: raw.pid6,
    year: raw.year,
    hasImputedItems: raw.imputedLineCount > 0,
    reportedLineCount: raw.reportedLineCount,
    imputedLineCount: raw.imputedLineCount,
    functions,
    interest,
    assistance,
    insuranceBenefits,
    intergovernmentalExpenditure,
    expenditureSummary: {
      functionsTotalThousands,
      interestThousands,
      assistanceThousands,
      insuranceBenefitsThousands,
      directTotalThousands,
      intergovernmentalThousands,
      totalExpenditureThousands,
    },
    taxes,
    totalTaxesThousands,
    totalTaxesCents: totalTaxesThousands * UNIT_FILE_LAYOUT.centsPerUnit,
    totalTaxesImputed,
    aid,
    totalAidThousands,
    totalAidCents: totalAidThousands * UNIT_FILE_LAYOUT.centsPerUnit,
    totalAidImputed,
    debt: {
      longTermEndOfFy,
      shortTermEndOfFy,
      totalOutstandingThousands,
      totalOutstandingCents: totalOutstandingThousands * UNIT_FILE_LAYOUT.centsPerUnit,
      totalOutstandingImputed,
      longTermBeginning: freezeBucket(raw.debt.get('long_term_debt_beginning') ?? null),
      longTermIssued: freezeBucket(raw.debt.get('long_term_debt_issued') ?? null),
      longTermRetired: freezeBucket(raw.debt.get('long_term_debt_retired') ?? null),
      shortTermBeginning: freezeBucket(raw.debt.get('short_term_debt_beginning') ?? null),
    },
    charges: freezeBucket(raw.charges),
    miscRevenue: freezeBucket(raw.miscRevenue),
  };
}

/**
 * Aggregates every item code in a Census Individual Unit File stream into full per-unit spending
 * functions, taxes by kind, intergovernmental aid, debt, and revenue buckets while preserving
 * exact `R` vs `I` imputation provenance on every bucket.
 */
export async function sumUnitFinanceDetail(
  items: AsyncIterable<DetailedItemLine>,
  listed: ReadonlySet<string> | null,
): Promise<UnitFinanceDetailResult> {
  const rawUnits = new Map<string, Map<string, MutableUnit>>();
  const unknown = new Set<string>();
  let lines = 0;
  let reportedLines = 0;
  let imputedLines = 0;
  let unlisted = 0;

  for await (const line of items) {
    lines += 1;
    if (listed !== null && !listed.has(line.id)) {
      unlisted += 1;
      continue;
    }
    const classified = classifyFinanceItem(line.item);
    if (classified === null) {
      unknown.add(line.item);
      continue;
    }
    if (line.imputed) {
      imputedLines += 1;
    } else {
      reportedLines += 1;
    }

    let state = rawUnits.get(line.fips);
    if (state === undefined) {
      state = new Map();
      rawUnits.set(line.fips, state);
    }
    let unit = state.get(line.pid6);
    if (unit === undefined) {
      unit = {
        id: line.id,
        fips: line.fips,
        type: line.type,
        pid6: line.pid6,
        year: line.year,
        reportedLineCount: 0,
        imputedLineCount: 0,
        functions: new Map(),
        interest: null,
        assistance: null,
        insuranceBenefits: null,
        intergovernmentalExpenditure: null,
        taxes: new Map(),
        aid: new Map(),
        debt: new Map(),
        charges: null,
        miscRevenue: null,
      };
      state.set(line.pid6, unit);
    }
    if (line.imputed) {
      unit.imputedLineCount += 1;
    } else {
      unit.reportedLineCount += 1;
    }

    switch (classified.category) {
      case 'direct_function': {
        let bucket = unit.functions.get(classified.fn.code);
        if (bucket === undefined) {
          bucket = {
            fn: classified.fn,
            currentThousands: 0,
            capitalThousands: 0,
            imputed: false,
            lineCount: 0,
            itemCodes: new Set(),
          };
          unit.functions.set(classified.fn.code, bucket);
        }
        if (classified.object === 'current') {
          bucket.currentThousands += line.amountThousands;
        } else {
          bucket.capitalThousands += line.amountThousands;
        }
        bucket.imputed = bucket.imputed || line.imputed;
        bucket.lineCount += 1;
        bucket.itemCodes.add(line.item);
        break;
      }
      case 'interest':
        unit.interest = addBucket(unit.interest, line.amountThousands, line.imputed, line.item);
        break;
      case 'assistance':
        unit.assistance = addBucket(unit.assistance, line.amountThousands, line.imputed, line.item);
        break;
      case 'insurance_benefits':
        unit.insuranceBenefits = addBucket(
          unit.insuranceBenefits,
          line.amountThousands,
          line.imputed,
          line.item,
        );
        break;
      case 'intergovernmental_expenditure':
        unit.intergovernmentalExpenditure = addBucket(
          unit.intergovernmentalExpenditure,
          line.amountThousands,
          line.imputed,
          line.item,
        );
        break;
      case 'tax':
        unit.taxes.set(
          classified.taxKind,
          addBucket(
            unit.taxes.get(classified.taxKind) ?? null,
            line.amountThousands,
            line.imputed,
            line.item,
          ),
        );
        break;
      case 'aid':
        unit.aid.set(
          classified.aidKind,
          addBucket(
            unit.aid.get(classified.aidKind) ?? null,
            line.amountThousands,
            line.imputed,
            line.item,
          ),
        );
        break;
      case 'debt':
        unit.debt.set(
          classified.debtKind,
          addBucket(
            unit.debt.get(classified.debtKind) ?? null,
            line.amountThousands,
            line.imputed,
            line.item,
          ),
        );
        break;
      case 'charges':
        unit.charges = addBucket(unit.charges, line.amountThousands, line.imputed, line.item);
        break;
      case 'misc_revenue':
        unit.miscRevenue = addBucket(
          unit.miscRevenue,
          line.amountThousands,
          line.imputed,
          line.item,
        );
        break;
      case 'insurance_other':
        break;
    }
  }

  const units = new Map<string, ReadonlyMap<string, UnitFinanceDetail>>();
  for (const [fips, stateMap] of rawUnits) {
    const finalized = new Map<string, UnitFinanceDetail>();
    for (const [pid6, raw] of stateMap) {
      finalized.set(pid6, finalizeUnit(raw));
    }
    units.set(fips, finalized);
  }

  return {
    units,
    unknownCodes: [...unknown].sort(),
    lines,
    reportedLines,
    imputedLines,
    unlisted,
  };
}

/** Reads a stored Census Individual Unit File ZIP into full per-unit finance detail. */
export async function sumUnitFinanceDetailZip(path: string): Promise<UnitFinanceDetailResult> {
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
  return sumUnitFinanceDetail(
    readDetailedItemLines(await openZipEntry(path, dataEntry.name)),
    listed,
  );
}

/**
 * Verifies that a unit's categorized expenditure parts reconcile exactly to its direct and total
 * expenditure sums with zero unexplained residual.
 */
export function reconcileUnitExpenditure(unit: UnitFinanceDetail): {
  readonly directMatches: boolean;
  readonly totalMatches: boolean;
  readonly functionsSumThousands: number;
  readonly directSumThousands: number;
  readonly totalSumThousands: number;
} {
  let functionsSumThousands = 0;
  for (const fn of unit.functions.values()) {
    functionsSumThousands += fn.amountThousands;
  }
  const directSumThousands =
    functionsSumThousands +
    (unit.interest?.amountThousands ?? 0) +
    (unit.assistance?.amountThousands ?? 0) +
    (unit.insuranceBenefits?.amountThousands ?? 0);
  const totalSumThousands =
    directSumThousands + (unit.intergovernmentalExpenditure?.amountThousands ?? 0);
  return {
    directMatches: directSumThousands === unit.expenditureSummary.directTotalThousands,
    totalMatches: totalSumThousands === unit.expenditureSummary.totalExpenditureThousands,
    functionsSumThousands,
    directSumThousands,
    totalSumThousands,
  };
}

/** Combined individual + corporate income tax thousands for a unit, or `null` when absent. */
export function unitIncomeTaxBucket(unit: UnitFinanceDetail): FinanceBucket | null {
  const individual = unit.taxes.get('individual_income') ?? null;
  const corporate = unit.taxes.get('corporate_income') ?? null;
  if (individual === null && corporate === null) return null;
  const amountThousands = (individual?.amountThousands ?? 0) + (corporate?.amountThousands ?? 0);
  return {
    amountThousands,
    amountCents: amountThousands * UNIT_FILE_LAYOUT.centsPerUnit,
    imputed: (individual?.imputed ?? false) || (corporate?.imputed ?? false),
    lineCount: (individual?.lineCount ?? 0) + (corporate?.lineCount ?? 0),
    itemCodes: [...(individual?.itemCodes ?? []), ...(corporate?.itemCodes ?? [])].sort(),
  };
}

export type GovFinanceFactKind =
  | 'spending_function'
  | 'interest'
  | 'assistance'
  | 'insurance_benefits'
  | 'intergovernmental_expenditure'
  | 'tax'
  | 'aid'
  | 'debt';

/** A single verified, non-imputed finance fact ready for downstream storage. */
export type GovFinanceFact = {
  readonly id: string;
  readonly fips: string;
  readonly pid6: string;
  readonly unitType: number;
  readonly year: number;
  readonly kind: GovFinanceFactKind;
  readonly code: string;
  readonly category: string;
  readonly label: string;
  readonly amountThousands: number;
  readonly amountCents: number;
  readonly itemCodes: readonly string[];
};

export type ExtractFinanceFactsOptions = {
  /** Include state government rows (`type === 0`). Default `false` (local governments only). */
  readonly includeState?: boolean;
  /** Exclude independent school districts (`type === 5`, which prefer F-33 detail). Default `false`. */
  readonly excludeSchoolDistricts?: boolean;
  /** Include only remaining functions (`isRemaining === true`) for spending functions. Default `false`. */
  readonly remainingFunctionsOnly?: boolean;
};

/**
 * Extracts flat, reported-only (`R`) finance facts for one unit. Any bucket whose contributing
 * lines include an imputed (`I`) record is strictly omitted so imputed values are never presented
 * as reported, and non-positive net amounts (`<= 0`) are dropped.
 */
export function extractReportedFinanceFacts(
  unit: UnitFinanceDetail,
  opts: ExtractFinanceFactsOptions = {},
): readonly GovFinanceFact[] {
  if (unit.type === 0 && opts.includeState !== true) return [];
  if (unit.type === 5 && opts.excludeSchoolDistricts === true) return [];

  const facts: GovFinanceFact[] = [];
  const push = (
    kind: GovFinanceFactKind,
    code: string,
    category: string,
    label: string,
    amountThousands: number,
    amountCents: number,
    imputed: boolean,
    itemCodes: readonly string[],
  ): void => {
    if (imputed || amountThousands <= 0) return;
    facts.push({
      id: unit.id,
      fips: unit.fips,
      pid6: unit.pid6,
      unitType: unit.type,
      year: unit.year,
      kind,
      code,
      category,
      label,
      amountThousands,
      amountCents,
      itemCodes,
    });
  };

  for (const fn of unit.functions.values()) {
    if (opts.remainingFunctionsOnly === true && !fn.isRemaining) continue;
    push(
      'spending_function',
      fn.code,
      fn.key,
      fn.label,
      fn.amountThousands,
      fn.amountCents,
      fn.imputed,
      fn.itemCodes,
    );
  }
  if (unit.interest !== null) {
    push(
      'interest',
      'I',
      'interest_on_debt',
      'interest on debt',
      unit.interest.amountThousands,
      unit.interest.amountCents,
      unit.interest.imputed,
      unit.interest.itemCodes,
    );
  }
  if (unit.assistance !== null) {
    push(
      'assistance',
      'J',
      'assistance_and_subsidies',
      'assistance and subsidies',
      unit.assistance.amountThousands,
      unit.assistance.amountCents,
      unit.assistance.imputed,
      unit.assistance.itemCodes,
    );
  }
  if (unit.insuranceBenefits !== null) {
    push(
      'insurance_benefits',
      'Y',
      'insurance_trust_benefits',
      'insurance trust benefits',
      unit.insuranceBenefits.amountThousands,
      unit.insuranceBenefits.amountCents,
      unit.insuranceBenefits.imputed,
      unit.insuranceBenefits.itemCodes,
    );
  }
  if (unit.intergovernmentalExpenditure !== null) {
    push(
      'intergovernmental_expenditure',
      'IG',
      'intergovernmental_expenditure',
      'intergovernmental expenditure',
      unit.intergovernmentalExpenditure.amountThousands,
      unit.intergovernmentalExpenditure.amountCents,
      unit.intergovernmentalExpenditure.imputed,
      unit.intergovernmentalExpenditure.itemCodes,
    );
  }
  for (const [taxKind, bucket] of unit.taxes) {
    push(
      'tax',
      taxKind,
      taxKind,
      TAX_KIND_LABELS[taxKind],
      bucket.amountThousands,
      bucket.amountCents,
      bucket.imputed,
      bucket.itemCodes,
    );
  }
  for (const [aidKind, bucket] of unit.aid) {
    push(
      'aid',
      aidKind,
      aidKind,
      AID_KIND_LABELS[aidKind],
      bucket.amountThousands,
      bucket.amountCents,
      bucket.imputed,
      bucket.itemCodes,
    );
  }
  if (unit.debt.longTermEndOfFy !== null) {
    push(
      'debt',
      '49U',
      'long_term_debt_outstanding',
      'long-term debt outstanding',
      unit.debt.longTermEndOfFy.amountThousands,
      unit.debt.longTermEndOfFy.amountCents,
      unit.debt.longTermEndOfFy.imputed,
      unit.debt.longTermEndOfFy.itemCodes,
    );
  }
  if (unit.debt.shortTermEndOfFy !== null) {
    push(
      'debt',
      '64V',
      'short_term_debt_outstanding',
      'short-term debt outstanding',
      unit.debt.shortTermEndOfFy.amountThousands,
      unit.debt.shortTermEndOfFy.amountCents,
      unit.debt.shortTermEndOfFy.imputed,
      unit.debt.shortTermEndOfFy.itemCodes,
    );
  }
  return facts;
}

export type ReadUnitFinanceDetailFile = {
  readonly spec: UnitFileSpec;
  readonly detail: UnitFinanceDetailResult;
  readonly checkedAt: string;
};

export type GovFinanceDetailInputs = {
  readonly files: readonly ReadUnitFinanceDetailFile[];
};

const runFinanceDetail = new WeakMap<RunContext, Promise<GovFinanceDetailInputs>>();

async function loadGovFinanceDetail(ctx: RunContext): Promise<GovFinanceDetailInputs> {
  const files: ReadUnitFinanceDetailFile[] = [];
  for (const spec of UNIT_FILES) {
    const record = await readEditionRecord(ctx, spec.dataset, spec.edition);
    const key = bucketKeys.dataset(spec.dataset, spec.edition, spec.file);
    if (
      record?.files.some((file) => file.name === spec.file) !== true ||
      (await ctx.bucket.head(key)) === null
    ) {
      continue;
    }
    const temp = await datasetTempFile(ctx, key, '.zip');
    let detail: UnitFinanceDetailResult;
    try {
      detail = await sumUnitFinanceDetailZip(temp.path);
    } catch (error) {
      ctx.log.warn('gov_finance_detail.unreadable', {
        dataset: spec.dataset,
        error: error instanceof Error ? error.name : 'unknown',
      });
      continue;
    } finally {
      await temp.remove();
    }
    const day = record.confirmed_on ?? record.downloaded_on;
    files.push({ spec, detail, checkedAt: `${day}T00:00:00.000Z` });
  }
  return { files };
}

/**
 * Reads full per-unit spending, tax, aid, and debt detail from stored Census Individual Unit File
 * zips once per run. Returns empty when no unit file zip is stored in the bucket.
 */
export function readGovFinanceDetail(ctx: RunContext): Promise<GovFinanceDetailInputs> {
  let found = runFinanceDetail.get(ctx);
  if (found === undefined) {
    found = loadGovFinanceDetail(ctx);
    runFinanceDetail.set(ctx, found);
  }
  return found;
}
