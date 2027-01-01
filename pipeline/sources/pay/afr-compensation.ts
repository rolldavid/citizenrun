// Promotes per-office elected-official compensation fields from the five existing state
// Comptroller/Auditor Annual Financial Report (AFR) readers (IL, MI, MN, NY, OH) directly into
// the `s03-pay` pay register stage (`PAY_REGISTER_ENTRIES`).
//
// Strict invariants:
// - Reuses each state's existing approved `data/sources.yaml` source entry and host allowlist.
// - ZERO PII (D-084, D-116): officer names, emails, phones, street addresses, and employee IDs
//   are never read into any `AfrPayRecord`, `RegisterRecord`, or stored bucket JSON.
// - Reuses each state AFR reader's elected-only title classifier and preparer/staff exclusions
//   so hired CPAs, attorneys, managers, and report preparers are never emitted.
// - Never assigns unit-wide aggregate payroll totals (`total_payroll`, `total_salaries_and_wages`,
//   whole-unit expenditure totals) to individual offices or divides board totals by seat count.
// - Rejects proposed/draft budget figures (`classifyPayDecisionStage`), hourly/biweekly rates,
//   and implausible out-of-range dollar amounts.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { classifyPayDecisionStage, isDisplayablePayStage } from '../../pay/authority-rules.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type {
  PayRegister,
  RegisterEdition,
  RegisterRate,
  RegisterRecord,
} from '../../pay/register.ts';
import type { UnitKind } from '../../pay/units.ts';
import {
  IL_COMPTROLLER_AFR_HOSTS,
  IL_COMPTROLLER_WAREHOUSE_URL,
  SOURCE_IDS as IL_AFR_SOURCE_IDS,
  classifyIlAfrTitle,
  classifyIlUnitKind,
} from '../audit-rosters/il-comptroller-afr.ts';
import {
  MI_TREASURY_F65_HOSTS,
  MI_TREASURY_F65_URL,
  SOURCE_IDS as MI_AFR_SOURCE_IDS,
  classifyMiF65Title,
  classifyMiUnitKind,
} from '../audit-rosters/mi-treasury-f65.ts';
import {
  MN_OSA_LOCAL_ROSTER_HOSTS,
  MN_OSA_LOCAL_ROSTER_URL,
  SOURCE_IDS as MN_AFR_SOURCE_IDS,
  classifyMnOsaTitle,
  classifyMnUnitKind,
} from '../audit-rosters/mn-osa-local-roster.ts';
import {
  NY_OSC_LOCAL_DATA_URL,
  NY_OSC_LOCAL_HOSTS,
  SOURCE_IDS as NY_AFR_SOURCE_IDS,
  classifyNyOscTitle,
  classifyNyUnitKind,
} from '../audit-rosters/ny-osc-local-officials.ts';
import {
  OH_AUDITOR_HINKLE_HOSTS,
  OH_AUDITOR_HINKLE_URL,
  SOURCE_IDS as OH_AFR_SOURCE_IDS,
  classifyOhHinkleTitle,
  classifyOhUnitKind,
} from '../audit-rosters/oh-auditor-hinkle.ts';
import { containsAnyPii, isPiiColumnHeader } from '../audit-rosters/officer-page-extract.ts';
import {
  EXCLUDED_PREPARER_STAFF_RE,
  cleanCountyName,
  cleanUnitLabel,
  extractJsonArray,
  findHeaderIndex,
  parseAfrAmount,
  parseCsvRows,
  parseFiscalYear,
  pickString,
  pickValue,
  streamAfrDocument,
  stripPiiRecordFields,
} from '../audit-rosters/state-afr-shared.ts';
import { words, type DirectoryUnitKind } from '../state-local-rosters/types.ts';

export type AfrPayStateCode = 'IL' | 'MI' | 'MN' | 'NY' | 'OH';

type AfrTitleClassification = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

type AfrStateConfig = {
  readonly state: AfrPayStateCode;
  readonly registerId: string;
  readonly sourceIds: readonly string[];
  readonly defaultUrl: string;
  readonly allowedHosts: ReadonlySet<string>;
  readonly classifyUnitKind: (unitName: string, rawType?: string | null) => DirectoryUnitKind;
  readonly classifyTitle: (
    rawTitle: string,
    unitKind: DirectoryUnitKind,
    rawSelection?: string | null,
  ) => AfrTitleClassification | null;
};

export const AFR_PAY_STATE_CONFIGS: Readonly<Record<AfrPayStateCode, AfrStateConfig>> =
  Object.freeze({
    IL: {
      state: 'IL',
      registerId: 'afr-pay-il',
      sourceIds: IL_AFR_SOURCE_IDS,
      defaultUrl: IL_COMPTROLLER_WAREHOUSE_URL,
      allowedHosts: new Set(IL_COMPTROLLER_AFR_HOSTS),
      classifyUnitKind: classifyIlUnitKind,
      classifyTitle: classifyIlAfrTitle,
    },
    MI: {
      state: 'MI',
      registerId: 'afr-pay-mi',
      sourceIds: MI_AFR_SOURCE_IDS,
      defaultUrl: MI_TREASURY_F65_URL,
      allowedHosts: new Set(MI_TREASURY_F65_HOSTS),
      classifyUnitKind: classifyMiUnitKind,
      classifyTitle: classifyMiF65Title,
    },
    MN: {
      state: 'MN',
      registerId: 'afr-pay-mn',
      sourceIds: MN_AFR_SOURCE_IDS,
      defaultUrl: MN_OSA_LOCAL_ROSTER_URL,
      allowedHosts: new Set(MN_OSA_LOCAL_ROSTER_HOSTS),
      classifyUnitKind: classifyMnUnitKind,
      classifyTitle: classifyMnOsaTitle,
    },
    NY: {
      state: 'NY',
      registerId: 'afr-pay-ny',
      sourceIds: NY_AFR_SOURCE_IDS,
      defaultUrl: NY_OSC_LOCAL_DATA_URL,
      allowedHosts: new Set(NY_OSC_LOCAL_HOSTS),
      classifyUnitKind: classifyNyUnitKind,
      classifyTitle: classifyNyOscTitle,
    },
    OH: {
      state: 'OH',
      registerId: 'afr-pay-oh',
      sourceIds: OH_AFR_SOURCE_IDS,
      defaultUrl: OH_AUDITOR_HINKLE_URL,
      allowedHosts: new Set(OH_AUDITOR_HINKLE_HOSTS),
      classifyUnitKind: classifyOhUnitKind,
      classifyTitle: classifyOhHinkleTitle,
    },
  });

/** Zero-PII per-office elected compensation record extracted from a state AFR filing. */
export type AfrPayRecord = {
  readonly state: AfrPayStateCode;
  readonly year: number;
  readonly unitName: string;
  readonly unitKind: UnitKind;
  readonly county: string;
  readonly position: string;
  readonly rate: RegisterRate | null;
  readonly paidCents: number | null;
  readonly annualObserved: boolean;
  readonly healthCents: number | null;
  readonly retirementCents: number | null;
  readonly sourceUrl: string;
};

export type AfrPayParseResult = {
  readonly records: readonly AfrPayRecord[];
  readonly skippedStaff: number;
  readonly skippedAggregateOrImplausible: number;
  readonly skippedNonAnnualPeriod: number;
  readonly skippedProposed: number;
};

const MAX_ANNUAL_LOCAL_OFFICER_CENTS = 50_000_000; // $500,000/year hard upper bound against unit-wide payroll leakage
const MAX_MONTHLY_LOCAL_OFFICER_CENTS = 4_500_000; // $45,000/month
const MAX_MEETING_LOCAL_OFFICER_CENTS = 200_000; // $2,000/meeting
const MAX_DAY_LOCAL_OFFICER_CENTS = 200_000; // $2,000/day
const MAX_BENEFIT_CENTS = 10_000_000; // $100,000/year employer health or retirement

/**
 * Aggregate unit-wide payroll headers that represent all employees of a municipality/district
 * rather than a single elected office and must NEVER be promoted as office compensation.
 */
const AGGREGATE_PAYROLL_HEADER_RE =
  /\b(?:total\s*payroll|unit\s*payroll|district\s*payroll|municipality\s*payroll|all\s*employees?|total\s*salaries\s*and\s*wages|total\s*wages|personal\s*services|total\s*expenditure|total\s*budget|general\s*fund|aggregate\s*compensation|entity\s*compensation|board\s*total)\b/iu;

const OFFICER_PAY_RATE_HEADER_RE =
  /\b(?:officer\s*(?:salary|compensation|pay|stipend)|official\s*(?:salary|compensation|pay|stipend)|annual\s*(?:salary|pay|stipend|rate|compensation)|base\s*(?:salary|pay|rate)|statutory\s*(?:salary|pay)|pay\s*rate|salary\s*rate|per\s*meeting|per\s*diem|stipend|^salary$|^compensation$)\b/iu;

const OFFICER_PAID_HEADER_RE =
  /\b(?:wages\s*paid|actual\s*compensation|compensation\s*paid|gross\s*(?:pay|wages)|total\s*paid|paid\s*compensation|officer\s*wages)\b/iu;

const HEALTH_HEADER_RE =
  /\b(?:health\s*(?:insurance|benefit|contribution|cost)|employer\s*health)\b/iu;
const RETIREMENT_HEADER_RE =
  /\b(?:retirement\s*(?:contribution|benefit|cost)|pension\s*(?:contribution|cost)|employer\s*retirement)\b/iu;
const PERIOD_HEADER_RE =
  /\b(?:pay\s*period|pay\s*basis|compensation\s*period|rate\s*period|frequency)\b/iu;
const STAGE_HEADER_RE =
  /\b(?:budget\s*status|pay\s*status|approval\s*status|resolution\s*status|stage)\b/iu;

const NON_ANNUAL_PERIOD_RE =
  /\b(?:bi-?weekly|every\s+two\s+weeks|semi-?monthly|per\s+hour|hourly|\/\s*hr\b|\/\s*hour\b|pay\s+period)\b/iu;

/** Maps a state AFR `DirectoryUnitKind` to the canonical `UnitKind` used by `pipeline/pay/units.ts`. */
export function toPayUnitKind(state: AfrPayStateCode, kind: DirectoryUnitKind): UnitKind {
  switch (kind) {
    case 'county':
      return 'county';
    case 'school_district':
      return 'school_district';
    case 'special_district':
      return 'special_district';
    case 'township':
      return 'township';
    case 'town':
      // NY, MN, and MI statutory towns are MCD/township units in Census GUS.
      return state === 'NY' || state === 'MN' || state === 'MI' ? 'township' : 'city';
    case 'city':
    case 'village':
    case 'municipality':
    case 'borough':
      return 'city';
  }
}

/**
 * Canonical title map for all elected office titles emitted by the 5 state AFR readers
 * (`il-comptroller-afr`, `mi-treasury-f65`, `mn-osa-local-roster`, `ny-osc-local-officials`,
 * `oh-auditor-hinkle`) into `data/office-types.yaml` office types.
 */
export const AFR_PAY_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  // Municipal executive & council
  { position: 'Mayor', office_type_id: 'mayor', title_contains: null },
  { position: 'Village President', office_type_id: 'mayor', title_contains: null },
  { position: 'Town President', office_type_id: 'mayor', title_contains: null },
  { position: 'Alderperson', office_type_id: 'city-council', title_contains: null },
  { position: 'Council Member', office_type_id: 'city-council', title_contains: null },
  { position: 'Village Trustee', office_type_id: 'city-council', title_contains: null },
  // Municipal elected officers
  { position: 'City Clerk', office_type_id: 'city-officer', title_contains: 'Clerk' },
  { position: 'Village Clerk', office_type_id: 'city-officer', title_contains: 'Clerk' },
  { position: 'City Treasurer', office_type_id: 'city-officer', title_contains: 'Treasurer' },
  { position: 'Village Treasurer', office_type_id: 'city-officer', title_contains: 'Treasurer' },
  { position: 'City Comptroller', office_type_id: 'city-officer', title_contains: 'Comptroller' },
  {
    position: 'Village Fiscal Officer',
    office_type_id: 'city-officer',
    title_contains: 'Fiscal Officer',
  },
  { position: 'Village Clerk-Treasurer', office_type_id: 'city-officer', title_contains: 'Clerk' },
  // Township board & officers
  { position: 'Supervisor', office_type_id: 'township-board', title_contains: null },
  { position: 'Township Supervisor', office_type_id: 'township-board', title_contains: null },
  { position: 'Town Supervisor', office_type_id: 'township-board', title_contains: null },
  { position: 'Township Trustee', office_type_id: 'township-board', title_contains: null },
  { position: 'Town Council Member', office_type_id: 'township-board', title_contains: null },
  { position: 'Town Supervisor', office_type_id: 'township-board', title_contains: null },
  { position: 'Township Clerk', office_type_id: 'township-officer', title_contains: 'Clerk' },
  { position: 'Town Clerk', office_type_id: 'township-officer', title_contains: 'Clerk' },
  {
    position: 'Township Treasurer',
    office_type_id: 'township-officer',
    title_contains: 'Treasurer',
  },
  { position: 'Town Treasurer', office_type_id: 'township-officer', title_contains: 'Treasurer' },
  {
    position: 'Township Fiscal Officer',
    office_type_id: 'township-officer',
    title_contains: 'Fiscal Officer',
  },
  {
    position: 'Highway Commissioner',
    office_type_id: 'township-officer',
    title_contains: 'Highway',
  },
  {
    position: 'Highway Superintendent',
    office_type_id: 'township-officer',
    title_contains: 'Highway',
  },
  { position: 'Assessor', office_type_id: 'township-officer', title_contains: 'Assessor' },
  { position: 'Collector', office_type_id: 'township-officer', title_contains: 'Collector' },
  { position: 'Receiver of Taxes', office_type_id: 'township-officer', title_contains: 'Tax' },
  // County board & row officers
  { position: 'County Executive', office_type_id: 'county-executive', title_contains: null },
  { position: 'County Legislator', office_type_id: 'county-commission', title_contains: null },
  { position: 'County Commissioner', office_type_id: 'county-commission', title_contains: null },
  { position: 'County Clerk', office_type_id: 'county-clerk', title_contains: null },
  { position: 'County Treasurer', office_type_id: 'county-treasurer', title_contains: null },
  {
    position: 'County Comptroller',
    office_type_id: 'county-row-other',
    title_contains: 'Comptroller',
  },
  { position: 'County Auditor', office_type_id: 'county-row-other', title_contains: 'Auditor' },
  // School & special districts
  { position: 'School Board Member', office_type_id: 'school-board', title_contains: null },
  { position: 'Fire Commissioner', office_type_id: 'fire-district-board', title_contains: null },
  { position: 'Trustee', office_type_id: 'special-district-other', title_contains: null },
  { position: 'Commissioner', office_type_id: 'special-district-other', title_contains: null },
  { position: 'Board Member', office_type_id: 'special-district-other', title_contains: null },
]);

function dedupedTitleMap(): readonly TitleMapRow[] {
  const seen = new Set<string>();
  const rows: TitleMapRow[] = [];
  for (const row of AFR_PAY_TITLE_MAP) {
    const key = row.position.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }
  return rows;
}

const CANONICAL_AFR_TITLE_MAP: readonly TitleMapRow[] = Object.freeze(dedupedTitleMap());

function inferPeriodAndKind(
  header: string,
  periodHint: string,
  rawCell: string,
): {
  readonly period: 'year' | 'month' | 'meeting' | 'day';
  readonly kind: 'salary' | 'stipend' | 'per_meeting';
} | null {
  const combined = `${header} ${periodHint} ${rawCell}`.toLowerCase();
  if (NON_ANNUAL_PERIOD_RE.test(combined)) return null;
  if (/\b(?:per\s*meeting|\/\s*meeting|meeting\s*rate|meeting\s*fee)\b/iu.test(combined)) {
    return { period: 'meeting', kind: 'per_meeting' };
  }
  if (/\b(?:per\s*diem|per\s*day|\/\s*day|daily)\b/iu.test(combined)) {
    return { period: 'day', kind: 'stipend' };
  }
  if (/\b(?:per\s*month|monthly|\/\s*mo(?:nth)?)\b/iu.test(combined)) {
    return { period: 'month', kind: 'stipend' };
  }
  if (/\bstipend\b/iu.test(combined)) {
    return { period: 'year', kind: 'stipend' };
  }
  return { period: 'year', kind: 'salary' };
}

function isPlausibleAmount(cents: number, period: 'year' | 'month' | 'meeting' | 'day'): boolean {
  if (!Number.isInteger(cents) || cents < 0) return false;
  switch (period) {
    case 'year':
      return cents <= MAX_ANNUAL_LOCAL_OFFICER_CENTS;
    case 'month':
      return cents <= MAX_MONTHLY_LOCAL_OFFICER_CENTS;
    case 'meeting':
      return cents <= MAX_MEETING_LOCAL_OFFICER_CENTS;
    case 'day':
      return cents > 0 && cents <= MAX_DAY_LOCAL_OFFICER_CENTS;
  }
}

function parseBenefitCents(raw: unknown): number | null {
  const amount = parseAfrAmount(raw);
  if (amount === null || amount < 0) return null;
  const cents = Math.round(amount * 100);
  return cents <= MAX_BENEFIT_CENTS ? cents : null;
}

const RATE_PERIOD_SUFFIX_RE =
  /\s*(?:(?:per|\/)\s*(?:year|yr|annum|month|mo|meeting|day|diem)|annually|yearly|monthly|daily|each\s+meeting)\b.*$/iu;

function parseAfrRateAmount(raw: unknown): number | null {
  if (typeof raw === 'number') return parseAfrAmount(raw);
  if (typeof raw !== 'string') return null;
  const stripped = words(raw).replace(RATE_PERIOD_SUFFIX_RE, '').trim();
  return parseAfrAmount(stripped);
}

function normalizePositionForUnitKind(
  classified: AfrTitleClassification,
  unitKind: UnitKind,
): string {
  if (unitKind === 'school_district' && classified.officeTitle === 'Board Member') {
    return 'School Board Member';
  }
  if (unitKind === 'county' && classified.officeTitle === 'Commissioner') {
    return 'County Commissioner';
  }
  if (unitKind === 'city' && classified.officeTitle === 'Trustee') {
    return 'Village Trustee';
  }
  return classified.officeTitle;
}

type RawAfrPayRow = {
  readonly unitName: string;
  readonly rawType: string;
  readonly county: string;
  readonly officerTitle: string;
  readonly selection: string;
  readonly fiscalYear: unknown;
  readonly rateValue: unknown;
  readonly rateHeader: string;
  readonly paidValue: unknown;
  readonly periodHint: string;
  readonly stageHint: string;
  readonly healthValue: unknown;
  readonly retirementValue: unknown;
};

function buildAfrPayRecords(
  config: AfrStateConfig,
  rawRows: readonly RawAfrPayRow[],
  sourceUrl: string,
): AfrPayParseResult {
  const records: AfrPayRecord[] = [];
  let skippedStaff = 0;
  let skippedAggregateOrImplausible = 0;
  let skippedNonAnnualPeriod = 0;
  let skippedProposed = 0;

  for (const row of rawRows) {
    if (row.stageHint.trim() !== '') {
      const stage = classifyPayDecisionStage(row.stageHint);
      if (!isDisplayablePayStage(stage)) {
        skippedProposed += 1;
        continue;
      }
    }

    const unitName = cleanUnitLabel(row.unitName);
    if (unitName === null) continue;
    const rawUnitKind = config.classifyUnitKind(unitName, row.rawType);
    const unitKind = toPayUnitKind(config.state, rawUnitKind);
    const county =
      cleanCountyName(row.county) ??
      (unitKind === 'county' ? (cleanCountyName(unitName) ?? '') : '');
    const year = parseFiscalYear(row.fiscalYear);
    if (year === null) continue;

    const cleanTitle = words(row.officerTitle);
    if (cleanTitle === '' || EXCLUDED_PREPARER_STAFF_RE.test(cleanTitle)) {
      if (cleanTitle !== '') skippedStaff += 1;
      continue;
    }
    const classified = config.classifyTitle(cleanTitle, rawUnitKind, row.selection);
    if (classified === null) {
      skippedStaff += 1;
      continue;
    }
    const position = normalizePositionForUnitKind(classified, unitKind);
    if (looksPersonal(position) || containsAnyPii(position)) {
      skippedStaff += 1;
      continue;
    }

    const healthCents = parseBenefitCents(row.healthValue);
    const retirementCents = parseBenefitCents(row.retirementValue);

    let rate: RegisterRate | null = null;
    let paidCents: number | null = null;
    let annualObserved = false;

    const rawRateStr = typeof row.rateValue === 'string' ? row.rateValue : '';
    const rawPaidStr = typeof row.paidValue === 'string' ? row.paidValue : '';
    if (NON_ANNUAL_PERIOD_RE.test(`${row.periodHint} ${rawRateStr} ${rawPaidStr}`)) {
      skippedNonAnnualPeriod += 1;
      continue;
    }

    const rateNum = parseAfrRateAmount(row.rateValue);
    const paidNum = parseAfrRateAmount(row.paidValue);

    if (rateNum !== null) {
      const inferred = inferPeriodAndKind(row.rateHeader, row.periodHint, rawRateStr);
      if (inferred === null) {
        skippedNonAnnualPeriod += 1;
        continue;
      }
      const cents = Math.round(rateNum * 100);
      if (cents === 0 && inferred.period === 'year') {
        // Explicit $0 annual rate: preserve annual_observed without fabricating a positive salary.
        annualObserved = true;
      } else if (!isPlausibleAmount(cents, inferred.period)) {
        skippedAggregateOrImplausible += 1;
        continue;
      } else {
        rate = { kind: inferred.kind, amount_cents: cents, period: inferred.period };
        if (inferred.period === 'year') annualObserved = true;
      }
    } else if (paidNum !== null) {
      const cents = Math.round(paidNum * 100);
      if (cents === 0) {
        annualObserved = true;
      } else if (!isPlausibleAmount(cents, 'year')) {
        skippedAggregateOrImplausible += 1;
        continue;
      } else {
        paidCents = cents;
        annualObserved = true;
      }
    }

    if (
      rate === null &&
      paidCents === null &&
      !annualObserved &&
      healthCents === null &&
      retirementCents === null
    ) {
      continue;
    }

    records.push({
      state: config.state,
      year,
      unitName,
      unitKind,
      county,
      position,
      rate,
      paidCents,
      annualObserved,
      healthCents,
      retirementCents,
      sourceUrl,
    });
  }

  return {
    records,
    skippedStaff,
    skippedAggregateOrImplausible,
    skippedNonAnnualPeriod,
    skippedProposed,
  };
}

function findSafePayHeaderIndex(headers: readonly string[], pattern: RegExp): number {
  for (let i = 0; i < headers.length; i += 1) {
    const h = headers[i] ?? '';
    if (isPiiColumnHeader(h) || AGGREGATE_PAYROLL_HEADER_RE.test(h)) continue;
    if (pattern.test(h)) return i;
  }
  return -1;
}

/** Parses per-office elected-official compensation from a state AFR CSV export (zero PII). */
export function parseAfrCompensationCsv(
  state: AfrPayStateCode,
  csvText: string,
  options: { readonly sourceUrl?: string } = {},
): AfrPayParseResult {
  const config = AFR_PAY_STATE_CONFIGS[state];
  const sourceUrl = options.sourceUrl ?? config.defaultUrl;
  const grid = parseCsvRows(csvText);
  if (grid.length < 2) {
    return {
      records: [],
      skippedStaff: 0,
      skippedAggregateOrImplausible: 0,
      skippedNonAnnualPeriod: 0,
      skippedProposed: 0,
    };
  }
  const headers = (grid[0] ?? []).map((h) => words(h).toLowerCase());

  const unitCol = findHeaderIndex(
    headers,
    /\b(?:unit\s*name|government\s*name|entity\s*name|district\s*name|municipality|local\s*unit)\b/u,
  );
  const typeCol = findHeaderIndex(
    headers,
    /\b(?:unit\s*type|description|government\s*type|entity\s*type|class|type)\b/u,
  );
  const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
  const titleCol = findHeaderIndex(
    headers,
    /\b(?:officer\s*title|official\s*title|office\s*title|position|^title$|role)\b/u,
  );
  const selCol = findHeaderIndex(headers, /\b(?:selection|elected|appointed|status)\b/u);
  const fyCol = findHeaderIndex(headers, /\b(?:fiscal\s*year|^fy$|report\s*year|^year$)\b/u);
  const rateCol = findSafePayHeaderIndex(headers, OFFICER_PAY_RATE_HEADER_RE);
  const paidCol = findSafePayHeaderIndex(headers, OFFICER_PAID_HEADER_RE);
  const periodCol = findHeaderIndex(headers, PERIOD_HEADER_RE);
  const stageCol = findHeaderIndex(headers, STAGE_HEADER_RE);
  const healthCol = findSafePayHeaderIndex(headers, HEALTH_HEADER_RE);
  const retirementCol = findSafePayHeaderIndex(headers, RETIREMENT_HEADER_RE);

  if (
    unitCol < 0 ||
    titleCol < 0 ||
    fyCol < 0 ||
    (rateCol < 0 && paidCol < 0 && healthCol < 0 && retirementCol < 0)
  ) {
    return {
      records: [],
      skippedStaff: 0,
      skippedAggregateOrImplausible: 0,
      skippedNonAnnualPeriod: 0,
      skippedProposed: 0,
    };
  }

  const rateHeader = rateCol >= 0 ? (headers[rateCol] ?? '') : '';
  const rawRows: RawAfrPayRow[] = [];
  for (const row of grid.slice(1)) {
    const cell = (idx: number): string =>
      idx >= 0 && idx < row.length ? words(row[idx] ?? '') : '';
    rawRows.push({
      unitName: cell(unitCol),
      rawType: cell(typeCol),
      county: cell(countyCol),
      officerTitle: cell(titleCol),
      selection: cell(selCol),
      fiscalYear: cell(fyCol),
      rateValue: cell(rateCol),
      rateHeader,
      paidValue: cell(paidCol),
      periodHint: cell(periodCol),
      stageHint: cell(stageCol),
      healthValue: cell(healthCol),
      retirementValue: cell(retirementCol),
    });
  }

  return buildAfrPayRecords(config, rawRows, sourceUrl);
}

const JSON_RATE_KEYS = [
  'officer_salary',
  'official_salary',
  'officer_compensation',
  'official_compensation',
  'annual_salary',
  'annual_pay',
  'base_salary',
  'pay_rate',
  'salary',
  'stipend',
  'per_meeting',
  'per_diem',
  'compensation',
] as const;

const JSON_PAID_KEYS = [
  'wages_paid',
  'actual_compensation',
  'compensation_paid',
  'gross_pay',
  'gross_wages',
  'paid_compensation',
] as const;

function pickRateField(obj: Readonly<Record<string, unknown>>): {
  readonly value: unknown;
  readonly header: string;
} {
  for (const key of JSON_RATE_KEYS) {
    if (key in obj && obj[key] !== null && obj[key] !== undefined && obj[key] !== '') {
      return { value: obj[key], header: key.replaceAll('_', ' ') };
    }
  }
  return { value: null, header: '' };
}

/** Parses per-office elected-official compensation from a state AFR JSON payload (zero PII). */
export function parseAfrCompensationJson(
  state: AfrPayStateCode,
  jsonText: string,
  options: { readonly sourceUrl?: string } = {},
): AfrPayParseResult {
  const config = AFR_PAY_STATE_CONFIGS[state];
  const sourceUrl = options.sourceUrl ?? config.defaultUrl;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      records: [],
      skippedStaff: 0,
      skippedAggregateOrImplausible: 0,
      skippedNonAnnualPeriod: 0,
      skippedProposed: 0,
    };
  }

  const items = extractJsonArray(parsed, ['units', 'records', 'data', 'officials', 'officers']);
  if (items.length === 0) {
    return {
      records: [],
      skippedStaff: 0,
      skippedAggregateOrImplausible: 0,
      skippedNonAnnualPeriod: 0,
      skippedProposed: 0,
    };
  }

  const rawRows: RawAfrPayRow[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const safe = stripPiiRecordFields(item as Record<string, unknown>);
    const unitName = pickString(safe, [
      'unit_name',
      'unitname',
      'government_name',
      'entity_name',
      'municipality',
      'name',
    ]);
    const rawType = pickString(safe, [
      'unit_type',
      'unittype',
      'description',
      'government_type',
      'entity_type',
      'type',
    ]);
    const county = pickString(safe, ['county', 'county_name']);
    const fiscalYear = pickValue(safe, ['fiscal_year', 'fy', 'report_year', 'year']);
    const parentStage = pickString(safe, [
      'budget_status',
      'pay_status',
      'approval_status',
      'stage',
    ]);

    const nestedOfficers = safe['officers'] ?? safe['officials'] ?? safe['board_members'];
    if (Array.isArray(nestedOfficers)) {
      for (const off of nestedOfficers) {
        if (typeof off !== 'object' || off === null) continue;
        const safeOff = stripPiiRecordFields(off as Record<string, unknown>);
        const picked = pickRateField(safeOff);
        rawRows.push({
          unitName,
          rawType,
          county,
          officerTitle: pickString(safeOff, ['title', 'office_title', 'position', 'role']),
          selection: pickString(safeOff, ['selection', 'elected_status', 'method']),
          fiscalYear: pickValue(safeOff, ['fiscal_year', 'fy', 'year']) ?? fiscalYear,
          rateValue: picked.value,
          rateHeader: picked.header,
          paidValue: pickValue(safeOff, JSON_PAID_KEYS),
          periodHint: pickString(safeOff, ['pay_period', 'period', 'frequency', 'pay_basis']),
          stageHint:
            pickString(safeOff, ['budget_status', 'pay_status', 'approval_status', 'stage']) ||
            parentStage,
          healthValue: pickValue(safeOff, [
            'health_insurance',
            'health_benefit',
            'employer_health',
          ]),
          retirementValue: pickValue(safeOff, [
            'retirement_contribution',
            'pension_contribution',
            'employer_retirement',
          ]),
        });
      }
    } else {
      const picked = pickRateField(safe);
      rawRows.push({
        unitName,
        rawType,
        county,
        officerTitle: pickString(safe, ['officer_title', 'official_title', 'title', 'position']),
        selection: pickString(safe, ['selection', 'elected_status', 'method']),
        fiscalYear,
        rateValue: picked.value,
        rateHeader: picked.header,
        paidValue: pickValue(safe, JSON_PAID_KEYS),
        periodHint: pickString(safe, ['pay_period', 'period', 'frequency', 'pay_basis']),
        stageHint: parentStage,
        healthValue: pickValue(safe, ['health_insurance', 'health_benefit', 'employer_health']),
        retirementValue: pickValue(safe, [
          'retirement_contribution',
          'pension_contribution',
          'employer_retirement',
        ]),
      });
    }
  }

  return buildAfrPayRecords(config, rawRows, sourceUrl);
}

/** Parses per-office elected-official compensation from a state AFR HTML table (zero PII). */
export function parseAfrCompensationHtml(
  state: AfrPayStateCode,
  html: string,
  options: { readonly sourceUrl?: string } = {},
): AfrPayParseResult {
  const config = AFR_PAY_STATE_CONFIGS[state];
  const sourceUrl = options.sourceUrl ?? config.defaultUrl;
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const pageTitle = words($('h1, h2').first().text());
  const fyMatch = /\b(?:FY|Fiscal\s+Year)\s*(20\d{2})\b/iu.exec($.text());
  const pageFy = fyMatch?.[1] ?? '';

  const rawRows: RawAfrPayRow[] = [];
  $('table').each((_idx, table) => {
    const headers = $(table)
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (headers.length < 2) return;

    const unitCol = findHeaderIndex(
      headers,
      /\b(?:unit|government|entity|district|municipality)\b/u,
    );
    const typeCol = findHeaderIndex(headers, /\b(?:type|description|category)\b/u);
    const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
    const titleCol = findHeaderIndex(headers, /\b(?:title|office|position|role)\b/u);
    const fyCol = findHeaderIndex(headers, /\b(?:fy|fiscal\s*year|year)\b/u);
    const rateCol = findSafePayHeaderIndex(headers, OFFICER_PAY_RATE_HEADER_RE);
    const paidCol = findSafePayHeaderIndex(headers, OFFICER_PAID_HEADER_RE);
    const periodCol = findHeaderIndex(headers, PERIOD_HEADER_RE);
    const stageCol = findHeaderIndex(headers, STAGE_HEADER_RE);
    const healthCol = findSafePayHeaderIndex(headers, HEALTH_HEADER_RE);
    const retirementCol = findSafePayHeaderIndex(headers, RETIREMENT_HEADER_RE);

    if (titleCol < 0 || (rateCol < 0 && paidCol < 0 && healthCol < 0 && retirementCol < 0)) return;
    const rateHeader = rateCol >= 0 ? (headers[rateCol] ?? '') : '';

    const bodyRows = $(table).find('tbody tr');
    const targetRows = bodyRows.length > 0 ? bodyRows : $(table).find('tr').slice(1);
    targetRows.each((_rIdx, tr) => {
      const cells = $(tr).children('td');
      if (cells.length === 0) return;
      const cell = (col: number): string => {
        if (col < 0 || col >= cells.length) return '';
        const header = headers[col] ?? '';
        if (isPiiColumnHeader(header)) return '';
        return words($(cells[col]).text());
      };
      rawRows.push({
        unitName: unitCol >= 0 ? cell(unitCol) : pageTitle,
        rawType: cell(typeCol),
        county: cell(countyCol),
        officerTitle: cell(titleCol),
        selection: '',
        fiscalYear: fyCol >= 0 ? cell(fyCol) : pageFy,
        rateValue: cell(rateCol),
        rateHeader,
        paidValue: cell(paidCol),
        periodHint: cell(periodCol),
        stageHint: cell(stageCol),
        healthValue: cell(healthCol),
        retirementValue: cell(retirementCol),
      });
    });
  });

  return buildAfrPayRecords(config, rawRows, sourceUrl);
}

/** Auto-detects CSV, JSON, or HTML and parses zero-PII elected-official AFR pay records. */
export function parseAfrCompensationDocument(
  state: AfrPayStateCode,
  body: string,
  options: { readonly sourceUrl?: string } = {},
): AfrPayParseResult {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseAfrCompensationJson(state, body, options);
  }
  if (/^<(?:!doctype|html|table|div|section|main|body)/iu.test(trimmed)) {
    return parseAfrCompensationHtml(state, body, options);
  }
  return parseAfrCompensationCsv(state, body, options);
}

/** Converts zero-PII `AfrPayRecord`s into `s03-pay` `RegisterRecord`s. */
export function afrPayToRegisterRecords(
  records: readonly AfrPayRecord[],
): readonly RegisterRecord[] {
  return records.map((rec) => ({
    year: rec.year,
    unit: { name: rec.unitName, county: rec.county, kind: rec.unitKind },
    position: rec.position,
    ...(rec.annualObserved ? { annual_observed: true } : {}),
    rate: rec.rate,
    paid_cents: rec.paidCents,
    health_cents: rec.healthCents,
    retirement_cents: rec.retirementCents,
    source_url: rec.sourceUrl,
  }));
}

function afrPayBucketKey(registerId: string): string {
  return `pay/afr/${registerId}/latest.json`;
}

async function readStoredAfrPayRecords(
  ctx: RunContext,
  registerId: string,
): Promise<readonly AfrPayRecord[]> {
  const bytes = await ctx.bucket.getBytes(afrPayBucketKey(registerId));
  if (bytes === null) return [];
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as {
      records?: AfrPayRecord[];
    };
    return Array.isArray(parsed.records) ? parsed.records : [];
  } catch {
    return [];
  }
}

/** Creates a `PayRegister` promoting elected-official compensation from a state AFR source. */
export function makeAfrPayRegister(state: AfrPayStateCode): PayRegister {
  const config = AFR_PAY_STATE_CONFIGS[state];
  return {
    id: config.registerId,
    states: [config.state],
    async fetch(ctx: RunContext): Promise<RegisterEdition | null> {
      const fetched = await streamAfrDocument(
        ctx,
        config.defaultUrl,
        config.state,
        config.allowedHosts,
      );
      if (fetched.kind !== 'ok') return null;
      const parsed = parseAfrCompensationDocument(config.state, fetched.text, {
        sourceUrl: fetched.finalUrl,
      });
      if (parsed.records.length === 0) return null;
      const edition = ctx.today;
      await ctx.bucket.putBytes(
        afrPayBucketKey(config.registerId),
        new TextEncoder().encode(JSON.stringify({ edition, records: parsed.records })),
        'application/json',
      );
      return { edition, downloaded_on: ctx.today, source_url: fetched.finalUrl };
    },
    async *rows(ctx: RunContext, requestedState: string): AsyncIterable<RegisterRecord> {
      if (requestedState !== config.state) return;
      const stored = await readStoredAfrPayRecords(ctx, config.registerId);
      for (const record of afrPayToRegisterRecords(stored)) {
        yield record;
      }
    },
    titleMap(): Promise<readonly TitleMapRow[]> {
      return Promise.resolve(CANONICAL_AFR_TITLE_MAP);
    },
  };
}

export const ilAfrPayRegister: PayRegister = makeAfrPayRegister('IL');
export const miAfrPayRegister: PayRegister = makeAfrPayRegister('MI');
export const mnAfrPayRegister: PayRegister = makeAfrPayRegister('MN');
export const nyAfrPayRegister: PayRegister = makeAfrPayRegister('NY');
export const ohAfrPayRegister: PayRegister = makeAfrPayRegister('OH');

export const AFR_PAY_REGISTER_ENTRIES = Object.freeze([
  { register: ilAfrPayRegister, sourceIds: AFR_PAY_STATE_CONFIGS.IL.sourceIds },
  { register: miAfrPayRegister, sourceIds: AFR_PAY_STATE_CONFIGS.MI.sourceIds },
  { register: mnAfrPayRegister, sourceIds: AFR_PAY_STATE_CONFIGS.MN.sourceIds },
  { register: nyAfrPayRegister, sourceIds: AFR_PAY_STATE_CONFIGS.NY.sourceIds },
  { register: ohAfrPayRegister, sourceIds: AFR_PAY_STATE_CONFIGS.OH.sourceIds },
]);
