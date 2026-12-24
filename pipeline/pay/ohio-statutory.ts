// Statutory salary schedules enacted for 2020 through 2028 by R.C. 101.27(B)(2)
// (General Assembly members, 2019 base $63,007 in division (A)(1)) and
// R.C. 141.011(A) (elective state executive officers, 2019 bases $154,248 for
// Governor and $113,947 for the other five officers in R.C. 141.01(A)-(F)).
// Each schedule compounds the 2019 base by +4% in 2020, +3% in 2021, and
// +1.75% in each calendar year from 2022 through 2028, rounded to whole dollars.
export const OHIO_LSC_GUIDEBOOK =
  'https://lsc.ohio.gov/assets/organizations/legislative-service-commission/files/a-guidebook-for-ohio-legislators-2025.pdf';

export const OHIO_LEGISLATURE_STATUTE = 'https://codes.ohio.gov/ohio-revised-code/section-101.27';

export const OHIO_EXECUTIVE_STATUTE = 'https://codes.ohio.gov/ohio-revised-code/section-141.011';

export const OHIO_LEGISLATURE_QUOTE =
  '(B)(1) The salary amounts under divisions (A)(1) and (3) of this section are for calendar year 2019. The salary amount under division (A)(4) of this section is for calendar year 2025. (2) Each calendar year from 2020 through 2028 the salary amounts under divisions (A)(1) and (3) of this section, and each calendar year from 2026 through 2028 the salary amount under division (A)(4) of this section, shall be increased as follows: (a) In calendar year 2020, by four per cent; (b) In calendar year 2021, by three per cent; (c) In calendar year 2022, by one and three-quarters per cent; (d) In calendar year 2023, by one and three-quarters per cent; (e) In calendar year 2024, by one and three-quarters per cent; (f) In calendar year 2025, by one and three-quarters per cent; (g) In calendar year 2026, by one and three-quarters per cent; (h) In calendar year 2027, by one and three-quarters per cent; (i) In calendar year 2028, by one and three-quarters per cent.';

export const OHIO_EXECUTIVE_QUOTE =
  '(A) Each calendar year from 2020 through 2028, the annual salaries of the elective officers of the state as prescribed by divisions (A) to (F) of section 141.01 of the Revised Code shall be increased as follows: (1) In calendar year 2020, by four per cent; (2) In calendar year 2021, by three per cent; (3) In calendar year 2022, by one and three-quarters per cent; (4) In calendar year 2023, by one and three-quarters per cent; (5) In calendar year 2024, by one and three-quarters per cent; (6) In calendar year 2025, by one and three-quarters per cent; (7) In calendar year 2026, by one and three-quarters per cent; (8) In calendar year 2027, by one and three-quarters per cent; (9) In calendar year 2028, by one and three-quarters per cent.';

const OHIO_EXECUTIVE_LEGACY_2026_QUOTE =
  '(A) Each calendar year from 2020 through 2028, the annual salaries of the elective officers of the state as prescribed by divisions (A) to (F) of section 141.01 of the Revised Code shall be increased as follows: (1) In calendar year 2020, by four per cent; (2) In calendar year 2021, by three per cent; (3) In calendar year 2022, by one and three-quarters per cent; (4) In calendar year 2023, by one and three-quarters per cent;';

const LEGISLATOR_BASE_2019 = 63_007;
const GOVERNOR_BASE_2019 = 154_248;
const OTHER_EXECUTIVE_BASE_2019 = 113_947;

type ExecutiveRow = {
  readonly type: string;
  readonly base2019: number;
  readonly base2026: number;
  readonly section: string;
};

const GOVERNOR_ROW: ExecutiveRow = {
  type: 'governor',
  base2019: GOVERNOR_BASE_2019,
  base2026: 18_020_300,
  section: 'R.C. 141.01(A) ($154,248 base)',
};

const OTHER_EXEC_BASE = {
  base2019: OTHER_EXECUTIVE_BASE_2019,
  base2026: 13_312_100,
  section: 'R.C. 141.01(B)-(F) ($113,947 base)',
} as const;

const EXECUTIVES = new Map<string, ExecutiveRow>([
  ['governor', GOVERNOR_ROW],
  ['lieutenant-governor', { type: 'statewide-executive-other', ...OTHER_EXEC_BASE }],
  ['secretary-of-state', { type: 'secretary-of-state', ...OTHER_EXEC_BASE }],
  ['attorney-general', { type: 'attorney-general', ...OTHER_EXEC_BASE }],
  ['treasurer-of-state', { type: 'state-treasurer', ...OTHER_EXEC_BASE }],
  ['auditor-of-state', { type: 'statewide-executive-other', ...OTHER_EXEC_BASE }],
]);

const OTHER_EXECUTIVE_TYPES = new Set([
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'statewide-executive-other',
]);

/** Exact rational compounding of a 2019 Ohio statutory base (+4%, +3%, then +1.75% per year) rounded to whole dollars. */
function compoundOhioBaseDollars(base2019: number, year: number): number {
  const steps175 = BigInt(year - 2021);
  const numerator = BigInt(base2019) * 104n * 103n * 407n ** steps175;
  const denominator = 100n * 100n * 400n ** steps175;
  return Number((2n * numerator + denominator) / (2n * denominator));
}

function calendarYear(today: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(today)) return null;
  const year = Number(today.slice(0, 4));
  return Number.isInteger(year) ? year : null;
}

function formatDollars(dollars: number): string {
  return '$' + dollars.toLocaleString('en-US');
}

/** Statutory member salary for calendar years 2027 and 2028 under R.C. 101.27(A)(1), (B)(2)(a)-(i). */
export function ohioLegislatorSalary(
  quote: string | null | undefined,
  today: string,
  officeType?: string,
): { readonly amount: number; readonly base2027: number; readonly citation: string } | null {
  if (quote !== OHIO_LEGISLATURE_QUOTE) return null;
  if (officeType !== undefined && officeType !== 'state-senate' && officeType !== 'state-house') {
    return null;
  }
  const year = calendarYear(today);
  if (year !== 2027 && year !== 2028) return null;
  const dollars = compoundOhioBaseDollars(LEGISLATOR_BASE_2019, year);
  const clause = year === 2027 ? 'h' : 'i';
  return {
    amount: dollars * 100,
    base2027: compoundOhioBaseDollars(LEGISLATOR_BASE_2019, 2027) * 100,
    citation: `R.C. 101.27(A)(1), (B)(2)(a)-(${clause}) (${String(year)} statutory schedule rate ${formatDollars(dollars)})`,
  };
}

/** Statutory salary for Ohio's six elective executive officers for calendar years 2026 through 2028 under R.C. 141.01 and 141.011(A). */
export function ohioExecutiveSalary(
  quote: string | null | undefined,
  today: string,
  officeType: string,
  key: string,
): { readonly amount: number; readonly base2026: number; readonly citation: string } | null {
  const row = EXECUTIVES.get(key);
  if (!row || row.type !== officeType) return null;
  const year = calendarYear(today);
  if (year === null || year < 2026 || year > 2028) return null;
  const quoteOk =
    year === 2026
      ? quote === OHIO_EXECUTIVE_QUOTE || quote === OHIO_EXECUTIVE_LEGACY_2026_QUOTE
      : quote === OHIO_EXECUTIVE_QUOTE;
  if (!quoteOk) return null;
  const dollars = compoundOhioBaseDollars(row.base2019, year);
  const step = year - 2019;
  return {
    amount: dollars * 100,
    base2026: row.base2026,
    citation: `${row.section} and R.C. 141.011(A)(1)-(${String(step)}) (${String(year)} statutory schedule rate ${formatDollars(dollars)})`,
  };
}

/** Checks that a cached Ohio executive pay row carries the active calendar year's statutory rate and quote. */
export function ohioExecutiveCachedInForce(
  meta: { quote: string | null; rule_citation?: string | undefined },
  today: string,
  annual: number | null,
  officeType?: string,
): boolean {
  if (annual === null) return false;
  const year = calendarYear(today);
  if (year === null || year < 2026 || year > 2028) return false;
  const quoteOk =
    year === 2026
      ? meta.quote === OHIO_EXECUTIVE_QUOTE || meta.quote === OHIO_EXECUTIVE_LEGACY_2026_QUOTE
      : meta.quote === OHIO_EXECUTIVE_QUOTE;
  if (!quoteOk) return false;
  const govCents = compoundOhioBaseDollars(GOVERNOR_BASE_2019, year) * 100;
  const otherCents = compoundOhioBaseDollars(OTHER_EXECUTIVE_BASE_2019, year) * 100;
  if (officeType !== undefined) {
    if (officeType === 'governor') return annual === govCents;
    if (OTHER_EXECUTIVE_TYPES.has(officeType)) return annual === otherCents;
    return false;
  }
  if (meta.rule_citation?.includes('141.01(A)')) return annual === govCents;
  if (meta.rule_citation?.includes('141.01(B)-(F)')) return annual === otherCents;
  return annual === govCents || annual === otherCents;
}
