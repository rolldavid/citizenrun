// New Mexico's campaign-finance reports (PIPE-finance-reports): NMSA 1978, § 1-19-29(B), the
// election-year schedule of the Campaign Reporting Act, filed with the Secretary of State
// (§ 1-19-29(A)). Quotes are copied from chapter 1 of the NMSA on nmonesource.com. The section
// states no effective date, so `validFrom` is the opening of the earliest filing period the
// Secretary of State's 2026 reporting schedule publishes (the Third General Report, from
// October 6, 2026). The reports due on the second Monday of April, May, September and October, and
// the biannual reports of § 1-19-29(A), fall on a weekday of the month, which the finance rules do
// not express, and are not modeled. The schedule names elections held with the state's primary and
// general elections; municipal and school offices elected at the regular local election are not
// modeled.
import type { Citation } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const CHAPTER_1 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';

function cite(paragraph: string, quote: string): Citation {
  return {
    citation: `NMSA 1978, § 1-19-29(B)${paragraph}`,
    sourceUrl: CHAPTER_1,
    quote,
    validFrom: '2026-10-06',
    validTo: null,
  };
}

const THURSDAY_BEFORE = cite(
  '(5)',
  '(5) no later than the Thursday before a primary, general or statewide special election, a report of all expenditures made and contributions received by 5:00 p.m. on the Tuesday before the election and not previously reported.',
);

const common = {
  appliesTo: { levels: ['state', 'county'], officeTypeIds: null },
  filedWith: 'state_agency',
  agencyName: 'New Mexico Secretary of State',
  weekend: 'none',
} as const;

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...common,
    id: 'nm_pre_primary',
    name: 'Pre-Primary Report',
    anchor: 'election',
    electionKinds: ['primary'],
    // The Thursday before a Tuesday election, complete as of the Tuesday before it.
    dueOffsetDays: -5,
    periodEndOffsetDays: -7,
    calendar: null,
    citation: THURSDAY_BEFORE,
  },
  {
    ...common,
    id: 'nm_third_general',
    name: 'Third General Report',
    anchor: 'election',
    electionKinds: ['general'],
    dueOffsetDays: -5,
    periodEndOffsetDays: -7,
    calendar: null,
    citation: THURSDAY_BEFORE,
  },
  {
    ...common,
    id: 'nm_post_primary',
    name: 'Post-Primary Report',
    anchor: 'election',
    electionKinds: ['primary'],
    dueOffsetDays: 30,
    periodEndOffsetDays: 25,
    calendar: null,
    citation: cite(
      '(6)',
      '(6) no later than the thirtieth day after a primary election, a report by all reporting individuals, except those individuals that become candidates after the primary election, of all expenditures made and contributions received on or before the twenty-fifth day after the primary election and not previously reported;',
    ),
  },
  {
    ...common,
    id: 'nm_fourth_general',
    name: 'Fourth General Report',
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // Through December 31 after the general election of the even year before.
    periodEndOffsetDays: null,
    calendar: { month: 1, day: 7, years: 'odd' },
    citation: cite(
      '(8)',
      '(8) no later than January 7 after a general election, a report of all expenditures made and contributions received on or before December 31 after the general election and not previously reported.',
    ),
  },
];
