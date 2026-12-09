// Nevada's campaign-finance reports, NRS 294A.120 (PIPE-finance-reports). Quotes are copied from
// chapter 294A of the NRS on the Legislature's site. Reports are filed electronically with the
// Secretary of State (subsection 8). A filing deadline on a Saturday, Sunday or holiday moves to the
// next business day (NRS 293.1275(2), which governs title 24). The Secretary of State's calendar
// could not be read.
//
// The election-year reports are stated for even years, when Nevada's primary and general elections
// are held (NRS 293.12755); the city elections some charters hold in odd years are not told apart.
// Left out: the special-election report due four days before early voting begins (3(a)), which is
// not dated from the election day.
import type { Citation } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const NRS_294A = 'https://www.leg.state.nv.us/NRS/NRS-294A.html';
// NRS 294A.120 as last amended in 2019.
const VALID_FROM = '2020-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: NRS_294A, quote, validFrom: VALID_FROM, validTo: null };
}

const common = {
  appliesTo: { levels: ['state', 'county', 'local'], officeTypeIds: null },
  weekend: 'next_business_day',
  filedWith: 'state_agency',
  agencyName: 'Nevada Secretary of State',
} as const;

function quarterly(
  id: string,
  name: string,
  month: number,
  years: 'even' | 'odd',
  citation: Citation,
): FinanceReportRule {
  return {
    ...common,
    id,
    name,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // Each period ends with the calendar quarter before the due date.
    periodEndOffsetDays: null,
    calendar: { month, day: 15, years },
    citation,
  };
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  quarterly(
    'nv_january_election_year',
    'Contributions and Expenses Report 1 (January 15)',
    1,
    'even',
    cite(
      'NRS 294A.120(1)',
      '1. Every candidate for office at a primary election or general election shall, not later than January 15 of the election year, for the period beginning January 1 of the previous year and ending on December 31 of the previous year, report:',
    ),
  ),
  quarterly(
    'nv_april_election_year',
    'Contributions and Expenses Report (April 15)',
    4,
    'even',
    cite(
      'NRS 294A.120(2)(a)',
      '(a) April 15 of the election year, for the period beginning January 1 and ending on March 31 of the election year;',
    ),
  ),
  quarterly(
    'nv_july_election_year',
    'Contributions and Expenses Report (July 15)',
    7,
    'even',
    cite(
      'NRS 294A.120(2)(b)',
      '(b) July 15 of the election year, for the period beginning April 1 and ending on June 30 of the election year;',
    ),
  ),
  quarterly(
    'nv_october_election_year',
    'Contributions and Expenses Report (October 15)',
    10,
    'even',
    cite(
      'NRS 294A.120(2)(c)',
      '(c) October 15 of the election year, for the period beginning July 1 and ending on September 30 of the election year; and',
    ),
  ),
  quarterly(
    'nv_january_after_election_year',
    'Contributions and Expenses Report (January 15, after the election year)',
    1,
    'odd',
    cite(
      'NRS 294A.120(2)(d)',
      '(d) January 15 of the year immediately following the election year, for the period beginning October 1 and ending on December 31 of the election year,',
    ),
  ),
  {
    ...common,
    id: 'nv_special_pre_election',
    name: 'Special election report (4 days before)',
    anchor: 'election',
    electionKinds: ['special'],
    dueOffsetDays: -4,
    periodEndOffsetDays: -5,
    calendar: null,
    citation: cite(
      'NRS 294A.120(3)(b)',
      '(b) Four days before the special election, for the period from 4 days before the beginning of early voting by personal appearance for the special election through 5 days before the special election; and',
    ),
  },
  {
    ...common,
    id: 'nv_special_post_election',
    name: 'Special election report (30 days after)',
    anchor: 'election',
    electionKinds: ['special'],
    dueOffsetDays: 30,
    periodEndOffsetDays: 0,
    calendar: null,
    citation: cite(
      'NRS 294A.120(3)(c)',
      '(c) Thirty days after the special election, for the remaining period through the date of the special election,',
    ),
  },
];
