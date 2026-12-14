// Iowa's campaign-finance reports, Iowa Code § 68A.402 (PIPE-finance-reports). Quotes are copied from
// the Iowa Code 2026 text of the section on the Legislature's site. Every committee files with the
// Iowa Ethics and Campaign Disclosure Board (subsection 1). The section names dates and no weekend
// rule, and the Board's published due dates keep them, so no rule rolls.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const IOWA_CODE_68A_402 = 'https://www.legis.iowa.gov/docs/code/68A.402.pdf';
const BOARD = 'Iowa Ethics and Campaign Disclosure Board';
// The section as last amended by 2018 Acts, ch 1059, § 3.
const VALID_FROM = '2019-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: IOWA_CODE_68A_402, quote, validFrom: VALID_FROM, validTo: null };
}

const STATE_AND_COUNTY: FinanceAppliesTo = { levels: ['state', 'county'], officeTypeIds: null };
const CITY: FinanceAppliesTo = {
  levels: ['local'],
  officeTypeIds: ['mayor', 'city-council', 'city-officer'],
};
// "school board or any other political subdivision office, except for county and city office"
const SCHOOL_AND_OTHER: FinanceAppliesTo = {
  levels: ['local'],
  officeTypeIds: ['school-board', 'community-college-board', 'township-board', 'township-officer'],
};

const ELECTION_YEAR = cite(
  'Iowa Code § 68A.402(2)(a)',
  'a. Election year. A candidate’s committee of a candidate for statewide office, the general assembly, or county office shall file reports in an election year as follows: Report due: Covering period: May 19 January 1 through May 14 July 19 May 15 or Wednesday preceding primary election through July 14 October 19 July 15 through October 14 January 19 (next October 15 or Wednesday calendar year) preceding general election through December 31',
);

const common = { weekend: 'none', filedWith: 'state_agency', agencyName: BOARD } as const;

/** A report of subsection 2(a), due on a fixed day of the even (election) year. */
function electionYearReport(id: string, name: string, month: number): FinanceReportRule {
  return {
    ...common,
    id,
    name,
    appliesTo: STATE_AND_COUNTY,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // Each period ends on the 14th of the month the report is due on the 19th.
    periodEndOffsetDays: -5,
    calendar: { month, day: 19, years: 'even' },
    citation: ELECTION_YEAR,
  };
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  electionYearReport('ia_may_report', 'May report', 5),
  electionYearReport('ia_july_report', 'July report', 7),
  electionYearReport('ia_october_report', 'October report', 10),
  {
    ...common,
    id: 'ia_january_report',
    name: 'January report',
    // Due every year: the election-year report the next January, and the nonelection-year report
    // (subsections 2(c), 3(b) and 4(b)), each covering through December 31.
    appliesTo: { levels: ['state', 'county', 'local'], officeTypeIds: null },
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: -19,
    calendar: { month: 1, day: 19, years: 'every' },
    citation: cite(
      'Iowa Code § 68A.402(2)(c)',
      'c. Nonelection year. A candidate’s committee of a candidate for statewide office, the general assembly, or county office shall file reports in a nonelection year as follows: Report due: Covering period: January 19 January 1 through December 31 of the previous year',
    ),
  },
  {
    ...common,
    id: 'ia_supplementary_report',
    name: 'Supplementary report',
    // Filed only when the committee receives the amounts of subsection 2(b)(1) after its last report.
    appliesTo: { levels: ['state'], officeTypeIds: null },
    anchor: 'election',
    electionKinds: ['primary', 'general', 'special'],
    // The Friday and the Tuesday before a Tuesday election.
    dueOffsetDays: -4,
    periodEndOffsetDays: -7,
    calendar: null,
    citation: cite(
      'Iowa Code § 68A.402(2)(b)(2)',
      'The report shall be filed by the Friday immediately preceding the election and be current through the Tuesday immediately preceding the election.',
    ),
  },
  {
    ...common,
    id: 'ia_city_pre_election',
    name: 'Pre-election report',
    appliesTo: CITY,
    anchor: 'election',
    electionKinds: ['primary', 'general', 'general_runoff'],
    dueOffsetDays: -5,
    periodEndOffsetDays: -10,
    calendar: null,
    citation: cite(
      'Iowa Code § 68A.402(3)(a)',
      'a. Election year. A candidate’s committee of a candidate for city office shall file a report in an election year as follows: Report due: Covering period: Five days before Date of initial activity primary election through ten days before primary election Five days before Nine days before primary general election election through ten days before general election',
    ),
  },
  {
    ...common,
    id: 'ia_school_pre_election',
    name: 'Pre-election report',
    appliesTo: SCHOOL_AND_OTHER,
    anchor: 'election',
    electionKinds: ['general'],
    dueOffsetDays: -5,
    periodEndOffsetDays: -10,
    calendar: null,
    citation: cite(
      'Iowa Code § 68A.402(4)(a)',
      'a. Election year. A candidate’s committee of a candidate for school board or any other political subdivision office, except for county and city office, shall file a report in an election year as follows: Report due: Covering period: Five days before Date of initial activity election through ten days before election',
    ),
  },
  {
    ...common,
    id: 'ia_special_pre_election',
    name: 'Special election report',
    appliesTo: { levels: ['state', 'county', 'local'], officeTypeIds: null },
    anchor: 'election',
    electionKinds: ['special'],
    dueOffsetDays: -5,
    periodEndOffsetDays: -10,
    calendar: null,
    citation: cite(
      'Iowa Code § 68A.402(5)(a)',
      'a. A candidate’s committee shall file a report by the fifth day prior to a special election that is current through the tenth day prior to the special election.',
    ),
  },
];
