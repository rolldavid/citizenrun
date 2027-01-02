// The rules take a year, but a fiscal rate can start midyear and continue into the next.
// Keep the effective window with its citation so a reused stage cannot extend it.
import type { OfficeRef, StateRules } from '@citizenrun/rules';
import { FL_1001_47_URL, FL_CHAPTER_145_URL } from '@citizenrun/rules/states/fl-county-pay';
import { nhSurveys, NH_CURRENT, NH_NEXT } from './new-hampshire-county.ts';
import { AR_REGISTER, AR_URL, AR_YEAR } from './arkansas-county.ts';
import {
  KY_DLG_ARTICLE_URL,
  KY_DLG_PERIOD,
  KY_DLG_REGISTER,
  KY_DLG_YEAR,
  kyDlgPeriodInForce,
} from '../sources/pay/ky-dlg.ts';
import type { PayRegisterRow } from './schema.ts';

export const IA_ISAC_REGISTER = 'ia-isac-elected-salaries';
export const IA_ISAC_URL = 'https://ss.iowacounties.org/';
export const IA_ISAC_FY27 = { from: '2026-07-01', through: '2027-06-30' } as const;

// Preserve the check date and local run scope for current edition surveys.
export const countySurveys = new Map<
  string,
  {
    url: string;
    edition: string;
    year: number;
    from: string;
    through: string | null;
    fetchThrough?: string;
  }
>([
  ...nhSurveys.map((issue) => [issue.id, issue] as const),
  [IA_ISAC_REGISTER, { url: IA_ISAC_URL, edition: 'FY2027', year: 2026, ...IA_ISAC_FY27 }],
  [
    AR_REGISTER,
    { url: AR_URL, edition: '2026', year: 2026, ...AR_YEAR, fetchThrough: '2026-12-31' },
  ],
  [
    KY_DLG_REGISTER,
    {
      url: KY_DLG_ARTICLE_URL,
      edition: String(KY_DLG_YEAR),
      year: KY_DLG_YEAR,
      ...KY_DLG_PERIOD,
      fetchThrough: '2027-02-28',
    },
  ],
]);

const VA_ACT = 'https://budget.lis.virginia.gov/get/budget/5311/HB30/';
const NV_CODE = 'https://www.leg.state.nv.us/NRS/NRS-245.html';
const FL_REPORT = 'https://edr.state.fl.us/Content/local-government/reports/finsal';

export const FL_EDR_FY27 = FL_REPORT + '26.pdf';

function fiscalStart(today: string, month: string): number {
  return Number(today.slice(0, 4)) - (today.slice(5, 7) < month ? 1 : 0);
}

function floridaYear(today: string, type: string): number {
  // EDR reports the Legislature's state fiscal year alongside local salaries.
  const july =
    type === 'school-superintendent' || type === 'state-senate' || type === 'state-house';
  return fiscalStart(today, july ? '07' : '10');
}

export function countyPayOn(
  rules: StateRules,
  office: OfficeRef,
  today: string,
): ReturnType<StateRules['countyPay']> {
  const year =
    office.state === 'FL'
      ? floridaYear(today, office.officeTypeId)
      : office.state === 'VA'
        ? fiscalStart(today, '07')
        : Number(today.slice(0, 4));
  // Colorado's 2026 rate depends on the date for three counties. The
  // published 2027 column explicitly covers terms from August 12, 2026.
  // Its citation must include today before we can accept the amount.
  const requestedYear =
    office.state === 'CO' && year === 2026 && today >= '2026-08-12' ? 2027 : year;
  const answer = rules.countyPay({
    office,
    year: requestedYear,
    ...(office.state === 'VT' || office.state === 'OH' ? { asOf: today } : {}),
  });
  if (!answer) return null;
  const { validFrom, validTo, citation } = answer.citation;
  if (today < validFrom || (validTo !== null && today > validTo)) return null;
  // Keep the existing FY 2026-27 citation stable. Subsequent terms sharing the same
  // URL need an explicit window to distinguish the later column in cached evidence.
  if (validTo === null || year === 2026 || (office.state !== 'VA' && office.state !== 'FL'))
    return answer;
  return {
    ...answer,
    citation: {
      ...answer.citation,
      citation: citation + ' (' + validFrom + ' through ' + validTo + ')',
    },
  };
}

function currentFloridaReport(source: string, type: string, today: string): boolean {
  const year = floridaYear(today, type);
  return source === FL_REPORT + String(year).slice(-2) + '.pdf';
}

// Filter only the current display. Every edition still goes to office_pay_years.
export function registerPayInForce(row: PayRegisterRow, today: string): boolean {
  if (row.register === KY_DLG_REGISTER) {
    return row.year >= KY_DLG_YEAR && kyDlgPeriodInForce(today, row.year);
  }
  const survey = countySurveys.get(row.register);
  if (survey)
    return (
      row.source_url === survey.url &&
      row.year === survey.year &&
      today >= survey.from &&
      (survey.through === null || today <= survey.through)
    );
  if (
    row.source_url === IA_ISAC_URL ||
    row.source_url === AR_URL ||
    row.source_url === KY_DLG_ARTICLE_URL ||
    row.source_url === NH_CURRENT ||
    row.source_url === NH_NEXT
  )
    return false;
  return (
    row.register !== 'fl-edr-county-salaries' ||
    (row.year === floridaYear(today, row.office_type_id) &&
      currentFloridaReport(row.source_url, row.office_type_id, today))
  );
}

// An office reference is reused across contests. A fiscal report or formula does
// not establish the monthly salary on July 1 before each qualifying period.
export function floridaFiscalPay(source: string): boolean {
  return source === FL_1001_47_URL || source === FL_CHAPTER_145_URL || source.startsWith(FL_REPORT);
}

export function countyCacheInForce(
  source: string,
  citation: string | undefined,
  officeType: string | undefined,
  today: string,
): boolean {
  if (source.startsWith(FL_REPORT))
    return officeType !== undefined && currentFloridaReport(source, officeType, today);
  if (source === NV_CODE && citation?.startsWith('NRS 245.043(6)'))
    return today >= '2025-07-01' && today <= '2026-06-30';
  // Other items of the same Virginia Act cover statewide offices.
  const virginia =
    source === VA_ACT && /, Item (?:63 A|65 A\.1|66 A\.1)(?: |$)/.test(citation ?? '');
  if (!virginia && source !== FL_1001_47_URL && source !== FL_CHAPTER_145_URL) return true;
  const dates = /\((\d{4}-\d{2}-\d{2}) through (\d{4}-\d{2}-\d{2})\)$/.exec(citation ?? '');
  if (dates?.[1] && dates[2]) return dates[1] <= today && today <= dates[2];
  // Only the first fiscal year was live when the old undated citations were produced.
  if (virginia) return today >= '2026-08-01' && today <= '2027-06-30';
  return (
    floridaYear(today, source === FL_1001_47_URL ? 'school-superintendent' : 'county') === 2026
  );
}
