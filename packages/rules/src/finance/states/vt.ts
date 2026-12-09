// Vermont's campaign-finance reports (PIPE-finance-reports): 17 V.S.A. § 2964(a)(1) for candidates
// for State office and the General Assembly, filed with the Secretary of State. Quotes are copied
// from legislature.vermont.gov; the text is in force from April 30, 2026 (2025, No. 91 (Adj.
// Sess.), § 104). Each report covers activity to 5:00 p.m. on the third day before it is due
// (17 V.S.A. § 2963(b)(4)), so every period ends three days before the due date. The general
// election cycle is two years and ends with the general election of an even year. A four-year
// county office and a local election follow other schedules, which are not modeled here.
import type { Citation } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const S_2964 = 'https://legislature.vermont.gov/statutes/section/17/061/02964';

function cite(clause: string, quote: string): Citation {
  return {
    citation: `17 V.S.A. § 2964(a)(1)${clause}`,
    sourceUrl: S_2964,
    quote,
    validFrom: '2026-04-30',
    validTo: null,
  };
}

const FIRST_YEAR = cite(
  '(A)',
  '(A) in the first year of the two-year general election cycle, on July 1; and',
);
const MARCH = cite('(B)(i)', '(i) on March 15;');
const SUMMER = cite('(B)(ii)', '(ii) on July 1 and August 1;');
const SEPTEMBER = cite('(B)(iii)', '(iii) on September 1;');
const OCTOBER = cite(
  '(B)(iv)',
  '(iv) on October 1, October 15, and the Friday before the general election; and',
);
const AFTER = cite('(B)(v)', '(v) two weeks after the general election.');

const common = {
  appliesTo: { levels: ['state'], officeTypeIds: null },
  filedWith: 'state_agency',
  agencyName: 'Vermont Secretary of State',
  weekend: 'none',
} as const;

function onDay(
  id: string,
  month: number,
  day: number,
  years: 'even' | 'odd',
  citation: Citation,
): FinanceReportRule {
  return {
    ...common,
    id,
    name: 'Campaign Finance Report',
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: -3,
    calendar: { month, day, years },
    citation,
  };
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  onDay('vt_july_1_first_year', 7, 1, 'odd', FIRST_YEAR),
  onDay('vt_march_15', 3, 15, 'even', MARCH),
  onDay('vt_july_1', 7, 1, 'even', SUMMER),
  onDay('vt_august_1', 8, 1, 'even', SUMMER),
  onDay('vt_september_1', 9, 1, 'even', SEPTEMBER),
  onDay('vt_october_1', 10, 1, 'even', OCTOBER),
  onDay('vt_october_15', 10, 15, 'even', OCTOBER),
  {
    ...common,
    id: 'vt_friday_before_general',
    name: 'Campaign Finance Report',
    anchor: 'election',
    electionKinds: ['general'],
    // The Friday before a Tuesday general election.
    dueOffsetDays: -4,
    periodEndOffsetDays: -7,
    calendar: null,
    citation: OCTOBER,
  },
  {
    ...common,
    id: 'vt_two_weeks_after_general',
    name: 'Campaign Finance Report',
    anchor: 'election',
    electionKinds: ['general'],
    dueOffsetDays: 14,
    periodEndOffsetDays: 11,
    calendar: null,
    citation: AFTER,
  },
];
