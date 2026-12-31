// Free public-notice pay readers for South Dakota (SDCL 6-1-10 annual salary lists on
// `sdpublicnotices.com`) and Wisconsin (Wis. Stat. 59.22(1) county/city salary resolutions on
// `wna.eclipping.org`), plus statutory amount derivation helpers for Montana county officers
// (MCA 7-4-2107, 7-4-2503) and Georgia 3% qualifying-fee notices (O.C.G.A. 21-2-131).
//
// Strict invariants:
// - Zero paid Exa calls; reads only free public-notice search lists or official local minutes.
// - Zero person names or employee PII enter any `RegisterRecord` (D-084, D-116).
// - Elected offices only: deputy, staff, and appointed employee rows are strictly excluded.
// - Rejects biweekly, hourly, and percentage-raise-only lines so they are never misread as annual.
// - Rejects proposed/draft/tabled/failed-motion figures (`payStage === 'proposed'`); only adopted
//   (`decided`) or published (`paid`) rates become `RegisterRecord`s.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { classifyPayDecisionStage, isDisplayablePayStage } from '../../pay/authority-rules.ts';
import type { PayStage } from '../../pay/authority-rules.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import type { UnitKind } from '../../pay/units.ts';
import {
  buildAspxSearchForm,
  extractAspxFormFields,
  parseAspxGridRows,
} from '../notice-portals.ts';

export const SOURCE_IDS = ['sd-pay-notices', 'wi-pay-notices'] as const;

export const SD_PAY_NOTICES_ID = SOURCE_IDS[0];
export const WI_PAY_NOTICES_ID = SOURCE_IDS[1];

export const SD_PUBLIC_NOTICES_URL = 'https://sdpublicnotices.com/';
export const WI_ECLIPPING_URL = 'https://wna.eclipping.org/';

export const SD_PAY_SEARCH_QUERIES = ['6-1-10', 'salaries'] as const;
export const WI_PAY_SEARCH_QUERIES = ['sheriff salary 2030', 'county board salary 2027'] as const;

const HTML_MAX_BYTES = 5_000_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

/** True during South Dakota's statutory January–March 15 salary-list publication window. */
export function isSdSalaryNoticeSeason(isoDate: string): boolean {
  if (!ISO_DATE_RE.test(isoDate)) return false;
  const mmdd = isoDate.slice(5);
  return mmdd >= '01-01' && mmdd <= '03-15';
}

/** True during Wisconsin's January 15–May 15 statutory county/city salary-setting window. */
export function isWiSalaryNoticeSeason(isoDate: string): boolean {
  if (!ISO_DATE_RE.test(isoDate)) return false;
  const mmdd = isoDate.slice(5);
  return mmdd >= '01-15' && mmdd <= '05-15';
}

// ---------------------------------------------------------------------------------------------
// Elected office title matching & staff exclusion

type ElectedRoleSpec = {
  readonly position: string;
  readonly officeTypeId: string;
  readonly titleContains: string | null;
  readonly pattern: RegExp;
  readonly annualMinCents: number;
  readonly annualMaxCents: number;
  readonly unitKinds: readonly UnitKind[];
};

const STAFF_OR_NON_ELECTED_RE =
  /\b(?:deputy|dep\.?|assistant|asst\.?|chief\s+deputy|under\s*sheriff|secretary|custodian|dispatcher|jailer|corrections|patrol|sergeant|lieutenant|captain|corporal|detective|investigator|highway\s+superintendent|superintendent\s+of|road\s+foreman|foreman|mechanic|operator|maintenance|janitor|librarian|nurse|director|administrator|manager|finance\s+officer|business\s+manager|city\s+attorney|county\s+administrator|zoning|planner|building\s+inspector|inspector|engineer|appraiser|paralegal|receptionist|bookkeeper|payroll|human\s+resources|it\s+specialist|technician|intern|seasonal|part[-\s]?time\s+help|employee|staff|police\s+chief|fire\s+chief|chief\s+of\s+police|bailiff|court\s+reporter|probation|victim\s+witness|emergency\s+management|veterans?\s+service|weed\s+supervisor|extension|4-h|nutrition|bus\s+driver|teacher|principal|counselor|coach|paraprofessional)\b/iu;

const NON_ANNUAL_PERIOD_RE =
  /\b(?:bi-?weekly|every\s+two\s+weeks|two\s+weeks|2\s+weeks|per\s+pay\s+period|pay\s+period|semi-?monthly|twice\s+a\s+month|per\s+hour|hourly|\/\s*hr\b|\/\s*hour\b|per\s+diem|\/\s*day\b|per\s+day|daily)\b/iu;

const PERCENT_RAISE_ONLY_RE =
  /\b(?:\d+(?:\.\d+)?\s*(?:%|percent)\s*(?:raise|increase|cola|adjustment|step)?)\b/iu;

const SD_ELECTED_ROLES: readonly ElectedRoleSpec[] = Object.freeze([
  {
    position: 'Sheriff',
    officeTypeId: 'sheriff',
    titleContains: null,
    pattern: /\b(?:county\s+)?sheriff\b/iu,
    annualMinCents: 3_000_000,
    annualMaxCents: 30_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Auditor',
    officeTypeId: 'county-auditor',
    titleContains: null,
    pattern: /\b(?:county\s+)?auditor\b/iu,
    annualMinCents: 2_500_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Treasurer',
    officeTypeId: 'county-treasurer',
    titleContains: null,
    pattern: /\b(?:county\s+)?treasurer\b/iu,
    annualMinCents: 2_500_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'Register of Deeds',
    officeTypeId: 'county-row-other',
    titleContains: 'Register of Deeds',
    pattern: /\bregister\s+of\s+deeds\b/iu,
    annualMinCents: 2_500_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['county'],
  },
  {
    position: "State's Attorney",
    officeTypeId: 'district-attorney',
    titleContains: null,
    pattern: /\bstate['’]?s\s+attorney\b/iu,
    annualMinCents: 2_500_000,
    annualMaxCents: 30_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Coroner',
    officeTypeId: 'coroner',
    titleContains: null,
    pattern: /\b(?:county\s+)?coroner\b/iu,
    annualMinCents: 100_000,
    annualMaxCents: 20_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Commissioner',
    officeTypeId: 'county-commission',
    titleContains: null,
    pattern: /\b(?:county\s+)?commissioners?\b/iu,
    annualMinCents: 100_000,
    annualMaxCents: 15_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'Mayor',
    officeTypeId: 'mayor',
    titleContains: null,
    pattern: /\bmayor\b/iu,
    annualMinCents: 50_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['city'],
  },
  {
    position: 'City Council Member',
    officeTypeId: 'city-council',
    titleContains: null,
    pattern:
      /\b(?:city\s+)?(?:council\s*(?:member|man|woman|person)?|alder(?:man|woman|person))\b/iu,
    annualMinCents: 20_000,
    annualMaxCents: 15_000_000,
    unitKinds: ['city'],
  },
  {
    position: 'School Board Member',
    officeTypeId: 'school-board',
    titleContains: null,
    pattern: /\bschool\s+board\s+(?:member|president|chair(?:man|woman|person)?)\b/iu,
    annualMinCents: 10_000,
    annualMaxCents: 5_000_000,
    unitKinds: ['school_district'],
  },
]);

const WI_ELECTED_ROLES: readonly ElectedRoleSpec[] = Object.freeze([
  {
    position: 'Sheriff',
    officeTypeId: 'sheriff',
    titleContains: null,
    pattern: /\b(?:county\s+)?sheriff\b/iu,
    annualMinCents: 4_000_000,
    annualMaxCents: 30_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'Clerk of Circuit Court',
    officeTypeId: 'county-row-other',
    titleContains: 'Clerk of Circuit Court',
    pattern: /\bclerk\s+of\s+(?:circuit\s+)?courts?\b/iu,
    annualMinCents: 3_500_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'Coroner',
    officeTypeId: 'county-row-other',
    titleContains: 'Coroner',
    pattern: /\b(?:county\s+)?coroner\b/iu,
    annualMinCents: 100_000,
    annualMaxCents: 20_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Clerk',
    officeTypeId: 'county-clerk',
    titleContains: null,
    pattern: /\bcounty\s+clerk\b/iu,
    annualMinCents: 3_500_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Treasurer',
    officeTypeId: 'county-treasurer',
    titleContains: null,
    pattern: /\bcounty\s+treasurer\b/iu,
    annualMinCents: 3_500_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'Register of Deeds',
    officeTypeId: 'county-row-other',
    titleContains: 'Register of Deeds',
    pattern: /\bregister\s+of\s+deeds\b/iu,
    annualMinCents: 3_500_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'Mayor',
    officeTypeId: 'mayor',
    titleContains: null,
    pattern: /\bmayor\b/iu,
    annualMinCents: 50_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['city'],
  },
  {
    position: 'Alderperson',
    officeTypeId: 'city-council',
    titleContains: null,
    pattern: /\b(?:alder(?:person|man|woman)|city\s+council\s*member)\b/iu,
    annualMinCents: 20_000,
    annualMaxCents: 15_000_000,
    unitKinds: ['city'],
  },
]);

function rolesToTitleMap(roles: readonly ElectedRoleSpec[]): TitleMapRow[] {
  return roles.map((r) => ({
    position: r.position,
    office_type_id: r.officeTypeId,
    title_contains: r.titleContains,
  }));
}

function parseDollarToCents(raw: string): number | null {
  const cleaned = raw.replaceAll('$', '').replaceAll(',', '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/u.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100);
}

// ---------------------------------------------------------------------------------------------
// South Dakota SDCL 6-1-10 Salary Notice Parser

export type SdSalaryNoticeInput = {
  readonly text: string;
  readonly publishedDate: string;
  readonly sourceUrl: string;
  readonly unitName: string;
  readonly unitKind: UnitKind;
  readonly county: string;
};

export type SdSalaryNoticeEntry = {
  readonly year: number;
  readonly unitName: string;
  readonly unitKind: UnitKind;
  readonly county: string;
  readonly position: string;
  readonly officeTypeId: string;
  readonly amountCents: number;
  readonly period: 'year' | 'month' | 'meeting';
  readonly payStage: PayStage;
  readonly minutesDate: string;
  readonly sourceUrl: string;
  readonly citation: string;
};

export type SdSalaryNoticeParseResult = {
  readonly entries: readonly SdSalaryNoticeEntry[];
  readonly rejectedStaffLines: number;
  readonly rejectedNonAnnualLines: number;
  readonly payStage: PayStage;
};

const SD_AMOUNT_RE =
  /\$\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]{3,6}(?:\.[0-9]{1,2})?)/u;
const MONTHLY_RE = /\b(?:\/\s*mo(?:nth)?|per\s+month|monthly)\b/iu;
const PER_MEETING_RE = /\b(?:\/\s*(?:mtg|meeting)|per\s+meeting)\b/iu;
const ANNUAL_RE = /\b(?:\/\s*yr|\/\s*year|per\s+year|annual(?:ly)?)\b/iu;

function inferNoticeYear(text: string, publishedDate: string): number {
  const fyMatch = /\b(?:fiscal\s+year|fy|for\s+year|salaries\s+for)\s*(20[2-3]\d)\b/iu.exec(text);
  if (fyMatch?.[1] !== undefined) return Number(fyMatch[1]);
  const pubYear = Number(publishedDate.slice(0, 4));
  return Number.isInteger(pubYear) && pubYear >= 2020 ? pubYear : 2027;
}

/**
 * Parses a South Dakota SDCL 6-1-10 annual salary publication notice (county, city, or school
 * minutes) into zero-PII elected-office salary entries. Excludes all staff/appointed rows and
 * rejects biweekly, hourly, and percentage-raise-only lines.
 */
export function parseSdSalaryNoticeText(input: SdSalaryNoticeInput): SdSalaryNoticeParseResult {
  const stage = classifyPayDecisionStage(
    /\b6-1-10\b/iu.test(input.text) ? input.text : `SDCL 6-1-10 ${input.text}`,
  );
  if (!isDisplayablePayStage(stage)) {
    return { entries: [], rejectedStaffLines: 0, rejectedNonAnnualLines: 0, payStage: stage };
  }
  const year = inferNoticeYear(input.text, input.publishedDate);
  const segments = input.text
    .split(/[\n;]+/u)
    .map((line) => line.replace(/\s+/gu, ' ').trim())
    .filter((line) => line !== '');

  const entries: SdSalaryNoticeEntry[] = [];
  const seenRoles = new Set<string>();
  let rejectedStaffLines = 0;
  let rejectedNonAnnualLines = 0;

  for (const segment of segments) {
    if (STAFF_OR_NON_ELECTED_RE.test(segment)) {
      rejectedStaffLines += 1;
      continue;
    }
    const role = SD_ELECTED_ROLES.find(
      (spec) => spec.unitKinds.includes(input.unitKind) && spec.pattern.test(segment),
    );
    if (role === undefined) {
      continue;
    }
    if (NON_ANNUAL_PERIOD_RE.test(segment)) {
      rejectedNonAnnualLines += 1;
      continue;
    }
    const amountMatch = SD_AMOUNT_RE.exec(segment);
    if (amountMatch?.[1] === undefined) {
      if (PERCENT_RAISE_ONLY_RE.test(segment)) {
        rejectedNonAnnualLines += 1;
      }
      continue;
    }
    const cents = parseDollarToCents(amountMatch[1]);
    if (cents === null) continue;

    let period: 'year' | 'month' | 'meeting' = 'year';
    if (PER_MEETING_RE.test(segment)) {
      period = 'meeting';
    } else if (MONTHLY_RE.test(segment)) {
      period = 'month';
    } else if (!ANNUAL_RE.test(segment)) {
      // Without an explicit period marker, accept only plausible annual rates for this elected role
      // so biweekly or monthly figures without labels are never misread as annual salaries.
      if (cents < role.annualMinCents || cents > role.annualMaxCents) {
        rejectedNonAnnualLines += 1;
        continue;
      }
    }

    if (period === 'year' && (cents < role.annualMinCents || cents > role.annualMaxCents)) {
      rejectedNonAnnualLines += 1;
      continue;
    }
    if (period === 'month' && (cents < 2_500 || cents > 2_500_000)) {
      rejectedNonAnnualLines += 1;
      continue;
    }
    if (period === 'meeting' && (cents < 1_000 || cents > 100_000)) {
      rejectedNonAnnualLines += 1;
      continue;
    }

    const dedupeKey = `${role.position}|${period}`;
    if (seenRoles.has(dedupeKey)) continue;
    seenRoles.add(dedupeKey);

    entries.push({
      year,
      unitName: input.unitName,
      unitKind: input.unitKind,
      county: input.county,
      position: role.position,
      officeTypeId: role.officeTypeId,
      amountCents: cents,
      period,
      payStage: stage,
      minutesDate: input.publishedDate,
      sourceUrl: input.sourceUrl,
      citation: `SDCL 6-1-10 minutes (${input.publishedDate})`,
    });
  }

  return { entries, rejectedStaffLines, rejectedNonAnnualLines, payStage: stage };
}

// ---------------------------------------------------------------------------------------------
// Wisconsin County & City Salary Resolution Parser (Wis. Stat. 59.22(1) / 62.09(6))

export type WiSalaryResolutionInput = {
  readonly text: string;
  readonly publishedDate: string;
  readonly sourceUrl: string;
  readonly county: string;
  readonly unitName?: string;
  readonly unitKind?: UnitKind;
};

export type WiSalaryResolutionEntry = {
  readonly year: number;
  readonly unitName: string;
  readonly unitKind: UnitKind;
  readonly county: string;
  readonly position: string;
  readonly officeTypeId: string;
  readonly amountCents: number;
  readonly payStage: PayStage;
  readonly resolutionNumber: string | null;
  readonly adoptedDate: string;
  readonly sourceUrl: string;
};

export type WiSalaryResolutionParseResult = {
  readonly entries: readonly WiSalaryResolutionEntry[];
  readonly resolutionNumber: string | null;
  readonly payStage: PayStage;
  readonly rejectedReason: string | null;
};

const RESOLUTION_NUM_RE =
  /\b(?:resolution|res\.?|docket|ordinance)\s*(?:no\.?\s*)?([A-Z0-9]{1,6}(?:[-/][A-Z0-9]{1,6}){1,3})\b/iu;

const FAILED_MOTION_CLAUSE_RE =
  /(?:an\s+earlier\s+motion|earlier\s+motion|failed\s+amendment|motion\s+for\s+\$?[0-9,]+(?:\.\d{2})?\s+failed|amendment\s+to\s+set\s+[^.;]+failed)[^.;]*/giu;

const SLASH_SCHEDULE_RE =
  /\$?\s*([0-9]{2,3},[0-9]{3}(?:\.[0-9]{2})?)\s*\/\s*\$?\s*([0-9]{2,3},[0-9]{3}(?:\.[0-9]{2})?)\s*\/\s*\$?\s*([0-9]{2,3},[0-9]{3}(?:\.[0-9]{2})?)\s*\/\s*\$?\s*([0-9]{2,3},[0-9]{3}(?:\.[0-9]{2})?)/u;

const YEAR_AMOUNT_PAIR_RE =
  /\b(202[7-9]|2030)\s*(?::|-|at)?\s*\$\s*([0-9]{2,3},[0-9]{3}(?:\.[0-9]{2})?)/gu;

const AMOUNT_IN_YEAR_RE =
  /\$\s*([0-9]{2,3},[0-9]{3}(?:\.[0-9]{2})?)\s+(?:in|for)\s+(202[7-9]|2030)\b/gu;

const SINGLE_ANNUAL_RE = /\$\s*([0-9]{2,3},[0-9]{3}(?:\.[0-9]{2})?)/u;

/**
 * Parses a Wisconsin county board or city salary resolution notice (`Wis. Stat. 59.22(1)` /
 * `62.09(6)`) into zero-PII year-keyed elected-office salary entries.
 *
 * Refuses committee proposals, failed amendments, incomplete/divided votes, and percentage-only
 * resolutions without a base dollar figure.
 */
export function parseWiSalaryResolutionText(
  input: WiSalaryResolutionInput,
): WiSalaryResolutionParseResult {
  const unitKind: UnitKind = input.unitKind ?? 'county';
  const unitName = input.unitName ?? `${input.county} County`;
  const resMatch = RESOLUTION_NUM_RE.exec(input.text);
  const resolutionNumber = resMatch?.[1] ?? null;

  // Reject unresolved/incomplete/divided votes before attempting extraction
  if (
    /\b(?:vote\s+not\s+read|final\s+text\s+(?:was\s+)?not\s+seen|first\s+text\s+and\s+amendment\s+differ|divided\s+and\s+amended|office\s+of\s+the\s+amended\s+row\s+is\s+not\s+clear|referred\s+to\s+(?:the\s+)?board|committee\s+(?:proposes?|recommends?))\b/iu.test(
      input.text,
    )
  ) {
    return {
      entries: [],
      resolutionNumber,
      payStage: 'proposed',
      rejectedReason: 'unresolved_or_proposed_resolution',
    };
  }

  // Strip explicitly failed motion clauses so failed numbers (e.g. "$110,000 failed") are ignored
  const cleanedText = input.text.replace(FAILED_MOTION_CLAUSE_RE, ' ');
  const stage = classifyPayDecisionStage(cleanedText);
  if (!isDisplayablePayStage(stage)) {
    return {
      entries: [],
      resolutionNumber,
      payStage: stage,
      rejectedReason: 'not_adopted',
    };
  }

  // Detect default 4-year term start year (2027..2030 for Wis. Stat. 59.22(1) sheriff/clerk/coroner)
  const yearsHeaderMatch = /\b(202[6-9])\s*[-–/]\s*(20[2-3]\d)\b/u.exec(cleanedText);
  const baseStartYear =
    yearsHeaderMatch?.[1] !== undefined
      ? Number(yearsHeaderMatch[1])
      : /\b2027\b/u.test(cleanedText)
        ? 2027
        : Number(input.publishedDate.slice(0, 4)) + 1;

  const segments = cleanedText
    .split(/[\n;]+/u)
    .map((s) => s.replace(/\s+/gu, ' ').trim())
    .filter((s) => s !== '');

  const entries: WiSalaryResolutionEntry[] = [];
  const seen = new Set<string>();

  for (const segment of segments) {
    if (STAFF_OR_NON_ELECTED_RE.test(segment) || NON_ANNUAL_PERIOD_RE.test(segment)) {
      continue;
    }
    const role = WI_ELECTED_ROLES.find(
      (spec) => spec.unitKinds.includes(unitKind) && spec.pattern.test(segment),
    );
    if (role === undefined) continue;

    const addYearAmount = (year: number, rawAmount: string) => {
      const cents = parseDollarToCents(rawAmount);
      if (cents === null || cents < role.annualMinCents || cents > role.annualMaxCents) return;
      const key = `${role.position}|${String(year)}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push({
        year,
        unitName,
        unitKind,
        county: input.county,
        position: role.position,
        officeTypeId: role.officeTypeId,
        amountCents: cents,
        payStage: stage,
        resolutionNumber,
        adoptedDate: input.publishedDate,
        sourceUrl: input.sourceUrl,
      });
    };

    // Pattern 1: 4-year slash schedule ("$94,600 / $96,492 / $98,737 / $101,375" or without $)
    const slash = SLASH_SCHEDULE_RE.exec(segment);
    if (slash !== null) {
      for (let idx = 1; idx <= 4; idx += 1) {
        const val = slash[idx];
        if (val !== undefined) {
          addYearAmount(baseStartYear + (idx - 1), val);
        }
      }
      continue;
    }

    // Pattern 2: explicit year: $amount or $amount in year pairs
    let foundExplicit = false;
    YEAR_AMOUNT_PAIR_RE.lastIndex = 0;
    let ym: RegExpExecArray | null;
    while ((ym = YEAR_AMOUNT_PAIR_RE.exec(segment)) !== null) {
      if (ym[1] !== undefined && ym[2] !== undefined) {
        addYearAmount(Number(ym[1]), ym[2]);
        foundExplicit = true;
      }
    }
    AMOUNT_IN_YEAR_RE.lastIndex = 0;
    while ((ym = AMOUNT_IN_YEAR_RE.exec(segment)) !== null) {
      if (ym[1] !== undefined && ym[2] !== undefined) {
        addYearAmount(Number(ym[2]), ym[1]);
        foundExplicit = true;
      }
    }
    if (foundExplicit) continue;

    // Pattern 3: single annual dollar figure for the base start year
    const single = SINGLE_ANNUAL_RE.exec(segment);
    if (single?.[1] !== undefined) {
      addYearAmount(baseStartYear, single[1]);
    }
  }

  return {
    entries,
    resolutionNumber,
    payStage: stage,
    rejectedReason: entries.length === 0 ? 'no_adopted_dollar_amounts' : null,
  };
}

// ---------------------------------------------------------------------------------------------
// Statutory amount derivation helpers (Montana MCA 7-4-2107 / 7-4-2503; Georgia O.C.G.A. 21-2-131)

export type MontanaDerivedCountyPay = {
  readonly countyCommissionerCents: number;
  readonly sheriffBaseCents: number;
  readonly superintendentOfSchoolsCents: number;
  readonly clerkAndRecorderCents: number;
  readonly treasurerCents: number;
  readonly clerkOfDistrictCourtCents: number;
  readonly auditorCents: number;
};

/**
 * Under MCA 7-4-2107 and MCA 7-4-2503, one Montana county salary resolution establishing the
 * Clerk and Recorder base salary fixes the base salary of the county's elected row officers:
 * - County Commissioner = Clerk and Recorder + $2,000
 * - Sheriff = Clerk and Recorder + $2,000 (before longevity)
 * - County Superintendent of Schools = Clerk and Recorder + $400
 * - Treasurer, Clerk of District Court, Auditor = Clerk and Recorder base
 */
export function deriveMontanaCountyPayFromBase(
  clerkAndRecorderAnnualCents: number,
): MontanaDerivedCountyPay | null {
  if (
    !Number.isInteger(clerkAndRecorderAnnualCents) ||
    clerkAndRecorderAnnualCents < 1_000_000 ||
    clerkAndRecorderAnnualCents > 30_000_000
  ) {
    return null;
  }
  return {
    countyCommissionerCents: clerkAndRecorderAnnualCents + 200_000,
    sheriffBaseCents: clerkAndRecorderAnnualCents + 200_000,
    superintendentOfSchoolsCents: clerkAndRecorderAnnualCents + 40_000,
    clerkAndRecorderCents: clerkAndRecorderAnnualCents,
    treasurerCents: clerkAndRecorderAnnualCents,
    clerkOfDistrictCourtCents: clerkAndRecorderAnnualCents,
    auditorCents: clerkAndRecorderAnnualCents,
  };
}

/**
 * Under O.C.G.A. 21-2-131, Georgia municipal and county qualifying fees equal 3% of the office's
 * annual salary, except flat fees of $35 or less for low-paid/unpaid offices. Returns the implied
 * annual salary in cents, or null for flat fees (`<= $35`) or non-positive amounts.
 */
export function deriveGeorgiaSalaryFromQualifyingFee(feeCents: number): number | null {
  if (!Number.isInteger(feeCents) || feeCents <= 3_500 || feeCents > 2_000_000) {
    return null;
  }
  return Math.round((feeCents * 100) / 3);
}

// ---------------------------------------------------------------------------------------------
// Live PayRegister adapters (free public-notice portals, zero Exa, seasonal & robots-compliant)

const SD_EDITION_PREFIX = 'pay/sd-pay-notices';
const WI_EDITION_PREFIX = 'pay/wi-pay-notices';

type StoredPayNoticeRecord = {
  readonly year: number;
  readonly unitName: string;
  readonly unitKind: UnitKind;
  readonly county: string;
  readonly position: string;
  readonly amountCents: number;
  readonly period: 'year' | 'month' | 'meeting';
  readonly sourceUrl: string;
};

function inferUnitFromNoticeRow(
  text: string,
  countyFallback: string,
): { readonly unitName: string; readonly unitKind: UnitKind; readonly county: string } {
  const cityMatch = /\b(?:city|town)\s+of\s+([A-Z][A-Za-z .'-]{1,40})\b/u.exec(text);
  if (cityMatch?.[1] !== undefined) {
    return {
      unitName: cityMatch[1].trim(),
      unitKind: 'city',
      county: countyFallback,
    };
  }
  const schoolMatch = /\b([A-Z][A-Za-z .'-]{1,40})\s+School\s+District\b/u.exec(text);
  if (schoolMatch?.[1] !== undefined) {
    return {
      unitName: `${schoolMatch[1].trim()} School District`,
      unitKind: 'school_district',
      county: countyFallback,
    };
  }
  const countyMatch = /\b([A-Z][A-Za-z .'-]{1,30})\s+County\b/u.exec(text);
  const county = countyMatch?.[1]?.trim() ?? countyFallback;
  return {
    unitName: `${county} County`,
    unitKind: 'county',
    county,
  };
}

/** Parses Wisconsin Newspaper Association eClipping search result snippets into raw notices. */
export function parseWiEclippingSearchHtml(
  html: string,
  baseUrl: string = WI_ECLIPPING_URL,
): readonly {
  readonly text: string;
  readonly county: string | null;
  readonly publishedDate: string | null;
  readonly sourceUrl: string;
}[] {
  const $ = load(html);
  const results: {
    readonly text: string;
    readonly county: string | null;
    readonly publishedDate: string | null;
    readonly sourceUrl: string;
  }[] = [];
  $('.notice-item, .search-result, article, tr').each((_, el) => {
    const rawText = $(el).text().replace(/\s+/gu, ' ').trim();
    if (rawText.length < 40 || !/\bsalar(?:y|ies)|compensation|resolution\b/iu.test(rawText)) {
      return;
    }
    const countyMatch = /\b([A-Z][A-Za-z .'-]{2,24})\s+County\b/u.exec(rawText);
    const dateMatch = /\b(202[5-9]-\d{2}-\d{2})\b/u.exec(rawText);
    const href = $(el).find('a[href]').first().attr('href') ?? '';
    let sourceUrl = baseUrl;
    if (href !== '') {
      try {
        const resolved = new URL(href, baseUrl);
        if (resolved.protocol === 'https:') sourceUrl = resolved.toString();
      } catch {
        // keep baseUrl
      }
    }
    results.push({
      text: rawText,
      county: countyMatch?.[1]?.trim() ?? null,
      publishedDate: dateMatch?.[1] ?? null,
      sourceUrl,
    });
  });
  return results;
}

/** Converts parsed SD/WI notice records into zero-PII `RegisterRecord` rows. */
export function toRegisterRecords(
  records: readonly StoredPayNoticeRecord[],
): readonly RegisterRecord[] {
  return records.map((r) => ({
    year: r.year,
    unit: { name: r.unitName, county: r.county, kind: r.unitKind },
    position: r.position,
    rate: {
      kind: r.period === 'meeting' ? 'per_meeting' : 'salary',
      amount_cents: r.amountCents,
      period: r.period,
    },
    paid_cents: null,
    health_cents: null,
    retirement_cents: null,
    source_url: r.sourceUrl,
  }));
}

async function readStoredRecords(
  ctx: RunContext,
  prefix: string,
): Promise<readonly StoredPayNoticeRecord[]> {
  const bytes = await ctx.bucket.getBytes(`${prefix}/latest.json`);
  if (bytes === null) return [];
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as {
      records?: StoredPayNoticeRecord[];
    };
    return Array.isArray(parsed.records) ? parsed.records : [];
  } catch {
    return [];
  }
}

export const sdPayNoticesRegister: PayRegister = {
  id: SD_PAY_NOTICES_ID,
  states: ['SD'],
  async fetch(ctx: RunContext): Promise<RegisterEdition | null> {
    if (!isSdSalaryNoticeSeason(ctx.today)) {
      return null;
    }
    const landing = await ctx.fetcher.fetch({
      url: SD_PUBLIC_NOTICES_URL,
      class: 'adapter',
      state: 'SD',
      anonymousSession: true,
      maxBytes: HTML_MAX_BYTES,
    });
    if (landing.kind !== 'ok') return null;
    const landingBytes = await ctx.bucket.getBytes(landing.cacheKey);
    if (landingBytes === null) return null;
    const fields = extractAspxFormFields(new TextDecoder('utf-8').decode(landingBytes));
    if (Object.keys(fields).length === 0) return null;

    const records: StoredPayNoticeRecord[] = [];
    for (const query of SD_PAY_SEARCH_QUERIES) {
      const form = buildAspxSearchForm(fields, { query, matchType: 'AND' });
      const searchUrl = `${SD_PUBLIC_NOTICES_URL}?q=${encodeURIComponent(query)}`;
      const res = await ctx.fetcher.fetch({
        url: SD_PUBLIC_NOTICES_URL,
        class: 'adapter',
        state: 'SD',
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new TextEncoder().encode(form.toString()),
        anonymousSession: true,
        maxBytes: HTML_MAX_BYTES,
      });
      if (res.kind !== 'ok') continue;
      const bytes = await ctx.bucket.getBytes(res.cacheKey);
      if (bytes === null) continue;
      const grid = parseAspxGridRows(new TextDecoder('utf-8').decode(bytes));
      for (const row of grid.rows) {
        const unit = inferUnitFromNoticeRow(row.previewText, '');
        if (unit.county === '') continue;
        const parsed = parseSdSalaryNoticeText({
          text: row.previewText,
          publishedDate: row.publishedDate ?? ctx.today,
          sourceUrl: searchUrl,
          unitName: unit.unitName,
          unitKind: unit.unitKind,
          county: unit.county,
        });
        for (const entry of parsed.entries) {
          records.push({
            year: entry.year,
            unitName: entry.unitName,
            unitKind: entry.unitKind,
            county: entry.county,
            position: entry.position,
            amountCents: entry.amountCents,
            period: entry.period,
            sourceUrl: entry.sourceUrl,
          });
        }
      }
    }

    if (records.length === 0) return null;
    const edition = ctx.today;
    await ctx.bucket.putBytes(
      `${SD_EDITION_PREFIX}/latest.json`,
      new TextEncoder().encode(JSON.stringify({ edition, records })),
      'application/json',
    );
    return { edition, downloaded_on: ctx.today, source_url: SD_PUBLIC_NOTICES_URL };
  },
  async *rows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
    if (state !== 'SD') return;
    const stored = await readStoredRecords(ctx, SD_EDITION_PREFIX);
    for (const record of toRegisterRecords(stored)) {
      yield record;
    }
  },
  titleMap(): Promise<readonly TitleMapRow[]> {
    return Promise.resolve(rolesToTitleMap(SD_ELECTED_ROLES));
  },
};

export const wiPayNoticesRegister: PayRegister = {
  id: WI_PAY_NOTICES_ID,
  states: ['WI'],
  async fetch(ctx: RunContext): Promise<RegisterEdition | null> {
    if (!isWiSalaryNoticeSeason(ctx.today)) {
      return null;
    }
    const records: StoredPayNoticeRecord[] = [];
    for (const query of WI_PAY_SEARCH_QUERIES) {
      const searchUrl = `${WI_ECLIPPING_URL}?s=${encodeURIComponent(query)}`;
      const res = await ctx.fetcher.fetch({
        url: searchUrl,
        class: 'adapter',
        state: 'WI',
        maxBytes: HTML_MAX_BYTES,
      });
      if (res.kind !== 'ok') continue;
      const bytes = await ctx.bucket.getBytes(res.cacheKey);
      if (bytes === null) continue;
      const items = parseWiEclippingSearchHtml(
        new TextDecoder('utf-8').decode(bytes),
        WI_ECLIPPING_URL,
      );
      for (const item of items) {
        if (item.county === null) continue;
        const parsed = parseWiSalaryResolutionText({
          text: item.text,
          publishedDate: item.publishedDate ?? ctx.today,
          sourceUrl: item.sourceUrl,
          county: item.county,
        });
        for (const entry of parsed.entries) {
          records.push({
            year: entry.year,
            unitName: entry.unitName,
            unitKind: entry.unitKind,
            county: entry.county,
            position: entry.position,
            amountCents: entry.amountCents,
            period: 'year',
            sourceUrl: entry.sourceUrl,
          });
        }
      }
    }

    if (records.length === 0) return null;
    const edition = ctx.today;
    await ctx.bucket.putBytes(
      `${WI_EDITION_PREFIX}/latest.json`,
      new TextEncoder().encode(JSON.stringify({ edition, records })),
      'application/json',
    );
    return { edition, downloaded_on: ctx.today, source_url: WI_ECLIPPING_URL };
  },
  async *rows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
    if (state !== 'WI') return;
    const stored = await readStoredRecords(ctx, WI_EDITION_PREFIX);
    for (const record of toRegisterRecords(stored)) {
      yield record;
    }
  },
  titleMap(): Promise<readonly TitleMapRow[]> {
    return Promise.resolve(rolesToTitleMap(WI_ELECTED_ROLES));
  },
};
