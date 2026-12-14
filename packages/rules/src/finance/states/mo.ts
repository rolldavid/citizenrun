// Missouri's campaign-finance reports, RSMo 130.046 (PIPE-finance-reports). Quotes are copied from
// the section on the Revisor of Statutes' site. Candidates for every office file with the Missouri
// Ethics Commission (RSMo 130.026.2). The section names days and no weekend rule, so no rule rolls;
// the Commission's calendar could not be read.
//
// Left out: the report 40 days before an election of 130.046.1, due only when the last quarterly
// report was filed before that day; the semiannual deficit reports of 130.046.6.
import type { Citation } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const RSMO_130_046 = 'https://revisor.mo.gov/main/OneSection.aspx?section=130.046';
// The 2006 text (H.B. 1900), in force from January 1, 2007, per the Revisor's note.
const VALID_FROM = '2007-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: RSMO_130_046, quote, validFrom: VALID_FROM, validTo: null };
}

const QUARTERLY = cite(
  'RSMo 130.046.3',
  'The reporting dates and periods covered for such quarterly reports shall not be later than the fifteenth day of January, April, July and October for periods closing on the thirty-first day of December, the thirty-first day of March, the thirtieth day of June and the thirtieth day of September. No candidate, treasurer or deputy treasurer shall be required to file the quarterly disclosure report required not later than the fifteenth day of any January immediately following a November election, provided that such candidate, treasurer or deputy treasurer shall file the information required on such quarterly report on the quarterly report to be filed not later than the fifteenth day of April immediately following such November election.',
);

const common = {
  appliesTo: { levels: ['state', 'county', 'local'], officeTypeIds: null },
  weekend: 'none',
  filedWith: 'state_agency',
  agencyName: 'Missouri Ethics Commission',
} as const;

function quarterly(
  id: string,
  name: string,
  month: number,
  years: 'every' | 'even',
): FinanceReportRule {
  return {
    ...common,
    id,
    name,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // Closing on the last day of the quarter before.
    periodEndOffsetDays: null,
    calendar: { month, day: 15, years },
    citation: QUARTERLY,
  };
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...common,
    id: 'mo_8_day_before_election',
    name: '8 Day Before Election Report',
    anchor: 'election',
    electionKinds: ['primary', 'general', 'special'],
    dueOffsetDays: -8,
    periodEndOffsetDays: -12,
    calendar: null,
    citation: cite(
      'RSMo 130.046.1(1)',
      '(1) Not later than the eighth day before an election for the period closing on the twelfth day before the election if the committee has made any contribution or expenditure either in support or opposition to any candidate or ballot measure;',
    ),
  },
  {
    ...common,
    id: 'mo_30_day_after_election',
    name: '30 Day After Election Report',
    anchor: 'election',
    electionKinds: ['primary', 'general', 'special'],
    dueOffsetDays: 30,
    periodEndOffsetDays: 25,
    calendar: null,
    citation: cite(
      'RSMo 130.046.1(2)',
      '(2) Not later than the thirtieth day after an election for a period closing on the twenty-fifth day after the election, if the committee has made any contribution or expenditure either in support of or opposition to any candidate or ballot measure;',
    ),
  },
  // Missouri's general elections fall in November of even years, so the January quarterly is
  // waived in odd years.
  quarterly('mo_january_quarterly', 'January Quarterly Report', 1, 'even'),
  quarterly('mo_april_quarterly', 'April Quarterly Report', 4, 'every'),
  quarterly('mo_july_quarterly', 'July Quarterly Report', 7, 'every'),
  quarterly('mo_october_quarterly', 'October Quarterly Report', 10, 'every'),
];
