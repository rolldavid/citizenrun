// Virginia's campaign-finance reports for candidates (PIPE-finance-reports), the Campaign Finance
// Disclosure Act of 2006, Code of Virginia §§ 24.2-947.6 (November elections) and 24.2-947.8
// (special elections). Every candidate, statewide, General Assembly, local and constitutional,
// files with the State Board, the Department of Elections (§ 24.2-947.5(A), (B)). Quotes are
// copied from the Code as the Legislative Information System publishes it. A deadline on a
// Saturday, Sunday or legal holiday may be met on the next business day (§ 1-210(E)).
//
// The election-year reports of April 15, September 15 and October 15 (§ 24.2-947.6(A)(3), (6),
// (7)) fall on fixed days in the year a candidate's office is on the ballot. The rule shape ties a
// fixed day to the year's parity only, so they are computed for the House of Delegates alone,
// elected every odd year; for every other office they are recorded in the fixture. The May
// election schedule (§ 24.2-947.7) is not modelled: the Department's 2026 schedule names only the
// November and special schedules.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const VA_CODE = 'https://law.lis.virginia.gov/vacode/title24.2/chapter9.3';
const SECTION_947_6 = `${VA_CODE}/section24.2-947.6/`;
const SECTION_947_8 = `${VA_CODE}/section24.2-947.8/`;

// The official pages state no effective date for these texts (last amended 2015, c. 646);
// validFrom is the first day of the earliest published reporting period the fixtures reproduce
// under them (PIPE-rules-api).
const FROM_2026_SCHEDULE = '2026-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FROM_2026_SCHEDULE, validTo: null };
}

const EVERY_OFFICE: FinanceAppliesTo = {
  levels: ['state', 'county', 'local'],
  officeTypeIds: null,
};
const HOUSE_OF_DELEGATES: FinanceAppliesTo = { levels: ['state'], officeTypeIds: ['state-house'] };

const common = {
  weekend: 'next_business_day',
  filedWith: 'state_agency',
  agencyName: 'Virginia Department of Elections',
} as const;
const election = {
  ...common,
  appliesTo: EVERY_OFFICE,
  anchor: 'election',
  calendar: null,
} as const;
const calendar = { ...common, anchor: 'calendar', electionKinds: [], dueOffsetDays: null } as const;

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...calendar,
    id: 'va_july_15',
    name: 'July 15 report',
    appliesTo: EVERY_OFFICE,
    periodEndOffsetDays: null,
    calendar: { month: 7, day: 15, years: 'every' },
    citation: cite(
      'Va. Code § 24.2-947.6(A)(1), (5)',
      SECTION_947_6,
      '1. Not later than July 15 in a nonelection year for the period January 1 through June 30;\n5. Not later than July 15 complete through June 30;',
    ),
  },
  {
    ...calendar,
    id: 'va_january_15',
    name: 'January 15 report',
    appliesTo: EVERY_OFFICE,
    periodEndOffsetDays: null,
    calendar: { month: 1, day: 15, years: 'every' },
    citation: cite(
      'Va. Code § 24.2-947.6(A)(2), (10)',
      SECTION_947_6,
      '2. Not later than January 15 following a nonelection year for the period July 1 through December 31;\n10. Not later than January 15 following an election year complete through December 31,',
    ),
  },
  {
    ...calendar,
    id: 'va_april_15_house',
    name: 'April 15 report',
    appliesTo: HOUSE_OF_DELEGATES,
    periodEndOffsetDays: null,
    calendar: { month: 4, day: 15, years: 'odd' },
    citation: cite(
      'Va. Code § 24.2-947.6(A)(3)',
      SECTION_947_6,
      '3. In an election year, not later than April 15 for the period January 1 through March 31 and pursuant to subdivisions 4 through 9 of this section;',
    ),
  },
  {
    ...calendar,
    id: 'va_september_15_house',
    name: 'September 15 report',
    appliesTo: HOUSE_OF_DELEGATES,
    // Complete through August 31, 15 days before the due date.
    periodEndOffsetDays: -15,
    calendar: { month: 9, day: 15, years: 'odd' },
    citation: cite(
      'Va. Code § 24.2-947.6(A)(6)',
      SECTION_947_6,
      '6. Not later than September 15 complete through August 31;',
    ),
  },
  {
    ...calendar,
    id: 'va_october_15_house',
    name: 'October 15 report',
    appliesTo: HOUSE_OF_DELEGATES,
    periodEndOffsetDays: null,
    calendar: { month: 10, day: 15, years: 'odd' },
    citation: cite(
      'Va. Code § 24.2-947.6(A)(7)',
      SECTION_947_6,
      '7. Not later than October 15 complete through September 30;',
    ),
  },
  {
    ...election,
    id: 'va_pre_primary',
    name: 'Pre-primary report',
    electionKinds: ['primary'],
    dueOffsetDays: -8,
    periodEndOffsetDays: -12,
    citation: cite(
      'Va. Code § 24.2-947.6(A)(4)',
      SECTION_947_6,
      '4. Not later than the eighth day before the primary date complete through the twelfth day before the primary date;',
    ),
  },
  {
    ...election,
    id: 'va_pre_november',
    name: 'Pre-election report',
    electionKinds: ['general'],
    dueOffsetDays: -8,
    periodEndOffsetDays: -12,
    citation: cite(
      'Va. Code § 24.2-947.6(A)(8)',
      SECTION_947_6,
      '8. Not later than the eighth day before the November election date complete through the twelfth day before the election date;',
    ),
  },
  {
    ...election,
    id: 'va_post_november',
    name: 'Post-election report',
    electionKinds: ['general'],
    dueOffsetDays: 30,
    periodEndOffsetDays: 23,
    citation: cite(
      'Va. Code § 24.2-947.6(A)(9)',
      SECTION_947_6,
      '9. Not later than the thirtieth day after the November election date complete through the twenty-third day after the election date; and',
    ),
  },
  {
    ...election,
    id: 'va_pre_special',
    name: 'Pre-election report',
    electionKinds: ['special'],
    dueOffsetDays: -8,
    periodEndOffsetDays: -12,
    citation: cite(
      'Va. Code § 24.2-947.8(B)(1)',
      SECTION_947_8,
      '1. A report not later than the eighth day before the special election date complete through the twelfth day before that date;',
    ),
  },
  {
    ...election,
    id: 'va_post_special',
    name: 'Post-election report',
    electionKinds: ['special'],
    dueOffsetDays: 30,
    periodEndOffsetDays: null,
    citation: cite(
      'Va. Code § 24.2-947.8(B)(2)',
      SECTION_947_8,
      '2. A postelection report no later than the thirtieth day after the election and prior to taking office; and',
    ),
  },
];
