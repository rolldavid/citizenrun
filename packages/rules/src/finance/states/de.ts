// Delaware's campaign-finance reports, 15 Del. C. § 8030 (PIPE-finance-reports). Quotes are copied
// from the Delaware Code Online. Chapter 80 covers every candidate for an office of the State or a
// political subdivision (§ 8002(1), (22)), so the rules cover state, county and local offices; the
// Department of Elections receives the reports. The statute excludes only state holidays from a
// due date, never a weekend, so no rule rolls.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const SOURCE = 'https://delcode.delaware.gov/title15/c080/sc04/index.html';
const AGENCY = 'Delaware Department of Elections';

/** The first year the module serves: the earliest published calendar its fixtures reproduce. */
const SERVED_FROM = '2025-01-01';

const APPLIES_TO: FinanceAppliesTo = { levels: ['state', 'county', 'local'], officeTypeIds: null };

const THIRTY_DAY: Citation = {
  citation: '15 Del. C. § 8030(b)(2), (c)(2)',
  sourceUrl: SOURCE,
  quote:
    '(2) 30 days before any election (except for committees of candidates not on the ballot at such election); … a. Filed by the political committee using the Department’s campaign finance reporting system and received by the Commissioner by 11:59 p.m. of the second day after the end of the reporting period which is not a state holiday under Chapter 5 of Title 1.',
  validFrom: SERVED_FROM,
  validTo: null,
};

const EIGHT_DAY: Citation = {
  citation: '15 Del. C. § 8030(b)(3), (c)(3)',
  sourceUrl: SOURCE,
  quote:
    '(3) 8 days before any election (except for committees of candidates not on the ballot at such election). … (3) Each report required by paragraph (b)(3) of this section must be filed by the political committee using the Department’s campaign finance reporting system and received by the Commissioner by 11:59 p.m. of the second day after the end of the reporting period which is not a State holiday under Chapter 5 of Title 1.',
  validFrom: SERVED_FROM,
  validTo: null,
};

const YEAR_END: Citation = {
  citation: '15 Del. C. § 8030(b)(1), (c)(1)',
  sourceUrl: SOURCE,
  quote:
    '(1) December 31 of every year, before or after an election, from the time the committee receives its first contribution or makes its first expenditure, until and including the year in which contributions and expenditures are balanced and the political committee terminates; … a. Filed by the political committee using the Department’s campaign finance reporting system and received by the Commissioner by 11:59 p.m. of the twentieth day after the end of the reporting period which is not a state holiday under Chapter 5 of Title 1.',
  validFrom: SERVED_FROM,
  validTo: null,
};

const common = {
  appliesTo: APPLIES_TO,
  weekend: 'none',
  filedWith: 'state_agency',
  agencyName: AGENCY,
} as const;

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...common,
    id: 'de_30_day',
    name: '30-Day Report',
    anchor: 'election',
    electionKinds: ['primary', 'general', 'primary_runoff', 'general_runoff', 'special'],
    // The period ends 30 days before the election; the report is due two days later.
    dueOffsetDays: -28,
    periodEndOffsetDays: -30,
    calendar: null,
    citation: THIRTY_DAY,
  },
  {
    ...common,
    id: 'de_8_day',
    name: '8-Day Report',
    anchor: 'election',
    electionKinds: ['primary', 'general', 'primary_runoff', 'general_runoff', 'special'],
    dueOffsetDays: -6,
    periodEndOffsetDays: -8,
    calendar: null,
    citation: EIGHT_DAY,
  },
  {
    ...common,
    id: 'de_year_end',
    name: 'Year End Report',
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // The period ends December 31; the report is due on the twentieth day after.
    periodEndOffsetDays: -20,
    calendar: { month: 1, day: 20, years: 'every' },
    citation: YEAR_END,
  },
];
