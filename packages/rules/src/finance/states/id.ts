// Idaho's campaign-finance reports, Idaho Code § 67-6607(2) (PIPE-finance-reports). Quotes are
// copied from the Idaho Statutes on legislature.idaho.gov. A candidate files a monthly report for
// each month of the year of the election and an annual report for a year without one, so a rule
// can name the years only for offices elected every even year: the Legislature. Statewide, county,
// judicial and local offices, whose election years differ by office, have no rule yet. Reports
// are due by midnight of the day named (67-6607(4)), so no rule rolls.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const SOURCE = 'https://legislature.idaho.gov/statutesrules/idstat/Title67/T67CH66/SECT67-6607/';
const AGENCY = 'Idaho Secretary of State';

/** The first year the module serves: the earliest published calendar its fixtures reproduce. */
const SERVED_FROM = '2026-01-01';

const APPLIES_TO: FinanceAppliesTo = {
  levels: ['state'],
  officeTypeIds: ['state-senate', 'state-house'],
};

const MONTHLY: Citation = {
  citation: 'Idaho Code § 67-6607(2)(a)',
  sourceUrl: SOURCE,
  quote:
    '(a) In the year of the election, a monthly report shall be filed for each month of the year. Each report shall be filed by the tenth day of the month following the month being reported; and',
  validFrom: SERVED_FROM,
  validTo: null,
};

const ANNUAL: Citation = {
  citation: 'Idaho Code § 67-6607(2)(b)',
  sourceUrl: SOURCE,
  quote:
    '(b) For the nonelection year, an annual report covering the nonelection year shall be filed by January 10 of the following year.',
  validFrom: SERVED_FROM,
  validTo: null,
};

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/**
 * The monthly report for `month` (1..12) of an election year, due on the tenth of the next month;
 * ten days before the tenth is the last day of the month reported. December's report is due in
 * the odd year after the election.
 */
function monthly(month: number): FinanceReportRule {
  const name = MONTHS[month - 1] ?? '';
  return {
    id: `id_monthly_${name.toLowerCase()}`,
    name: `Monthly Report (${name})`,
    appliesTo: APPLIES_TO,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: -10,
    calendar: {
      month: month === 12 ? 1 : month + 1,
      day: 10,
      years: month === 12 ? 'odd' : 'even',
    },
    weekend: 'none',
    filedWith: 'state_agency',
    agencyName: AGENCY,
    citation: MONTHLY,
  };
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    id: 'id_annual',
    name: 'Annual Report',
    appliesTo: APPLIES_TO,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // The odd year without a legislative election, reported by January 10 of the even year.
    periodEndOffsetDays: -10,
    calendar: { month: 1, day: 10, years: 'even' },
    weekend: 'none',
    filedWith: 'state_agency',
    agencyName: AGENCY,
    citation: ANNUAL,
  },
  ...Array.from({ length: 12 }, (_, i) => monthly(i + 1)),
];
