// Arizona's campaign-finance reports for candidate committees, A.R.S. § 16-927(B) and (C)
// (PIPE-finance-reports). Quotes are copied from the Arizona Revised Statutes on www.azleg.gov.
// Reports are filed with the Secretary of State. A statewide candidate files every quarter of every
// year; a legislative candidate files quarterly in the year of the general election for the
// office, every even year, and an annual report in the other years. County, city and town offices,
// whose general election years differ by office, have no rule yet. The section moves no deadline
// off a weekend, so no rule rolls.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const SOURCE = 'https://www.azleg.gov/ars/16/00927.htm';
const AGENCY = 'Arizona Secretary of State';

/** The first year the module serves: the earliest published calendar its fixtures reproduce. */
const SERVED_FROM = '2025-01-01';

const STATEWIDE: FinanceAppliesTo = {
  levels: ['state'],
  officeTypeIds: [
    'governor',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'statewide-executive-other',
    'utility-commission',
  ],
};

const LEGISLATIVE: FinanceAppliesTo = {
  levels: ['state'],
  officeTypeIds: ['state-senate', 'state-house'],
};

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: SOURCE, quote, validFrom: SERVED_FROM, validTo: null };
}

const STATEWIDE_QUARTERLY = cite(
  'A.R.S. § 16-927(B)(1)',
  '1. A quarterly report that is filed for each calendar quarter every year. A quarterly report shall be filed not later than the fifteenth day of the month after the calendar quarter.',
);

const STATEWIDE_POSTPRIMARY = cite(
  'A.R.S. § 16-927(B)(2)',
  '2. In addition to the reports prescribed by paragraph 1 of this subsection, a postprimary report that is complete through the primary election and that is filed not later than fifteen days after the primary election.',
);

const LEGISLATIVE_ANNUAL = cite(
  'A.R.S. § 16-927(C)(1)',
  "1. An annual report that is filed for each year other than the year of the general election for the office that candidate is seeking. For a city or town candidate, the year of the city's or town's second, runoff or general election for the office that candidate is seeking, however designated by the city or town, is deemed the year of the general election for that candidate. An annual report shall be complete through the end of the calendar year and shall be filed not later than January 15.",
);

const LEGISLATIVE_QUARTERLY = cite(
  'A.R.S. § 16-927(C)(2)',
  '2. A quarterly report that is filed for each calendar quarter in the year of the general election for the office that candidate is seeking. A quarterly report shall be filed not later than the fifteenth day of the month after the calendar quarter.',
);

const LEGISLATIVE_POSTPRIMARY = cite(
  'A.R.S. § 16-927(C)(3)',
  'A postprimary report shall be complete through the primary election and shall be filed not later than fifteen days after the primary election.',
);

const common = {
  weekend: 'none',
  filedWith: 'state_agency',
  agencyName: AGENCY,
} as const;

/** A quarterly report due on the fifteenth of the month after the quarter it covers. */
function quarterly(
  id: string,
  name: string,
  month: number,
  years: 'every' | 'even' | 'odd',
  appliesTo: FinanceAppliesTo,
  citation: Citation,
): FinanceReportRule {
  return {
    ...common,
    id,
    name,
    appliesTo,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: { month, day: 15, years },
    citation,
  };
}

function postPrimary(
  id: string,
  appliesTo: FinanceAppliesTo,
  citation: Citation,
): FinanceReportRule {
  return {
    ...common,
    id,
    name: 'Post Primary Election Report',
    appliesTo,
    anchor: 'election',
    electionKinds: ['primary'],
    dueOffsetDays: 15,
    periodEndOffsetDays: 0,
    calendar: null,
    citation,
  };
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  quarterly('az_sw_q4', '4th Quarter Report', 1, 'every', STATEWIDE, STATEWIDE_QUARTERLY),
  quarterly('az_sw_q1', '1st Quarter Report', 4, 'every', STATEWIDE, STATEWIDE_QUARTERLY),
  quarterly('az_sw_q2', '2nd Quarter Report', 7, 'every', STATEWIDE, STATEWIDE_QUARTERLY),
  quarterly('az_sw_q3', '3rd Quarter Report', 10, 'every', STATEWIDE, STATEWIDE_QUARTERLY),
  postPrimary('az_sw_post_primary', STATEWIDE, STATEWIDE_POSTPRIMARY),
  // The quarter ending December 31 of the election year is reported in the odd year after it.
  quarterly('az_leg_q4', '4th Quarter Report', 1, 'odd', LEGISLATIVE, LEGISLATIVE_QUARTERLY),
  quarterly('az_leg_q1', '1st Quarter Report', 4, 'even', LEGISLATIVE, LEGISLATIVE_QUARTERLY),
  quarterly('az_leg_q2', '2nd Quarter Report', 7, 'even', LEGISLATIVE, LEGISLATIVE_QUARTERLY),
  quarterly('az_leg_q3', '3rd Quarter Report', 10, 'even', LEGISLATIVE, LEGISLATIVE_QUARTERLY),
  {
    ...common,
    id: 'az_leg_annual',
    name: 'Cumulative Report',
    appliesTo: LEGISLATIVE,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // The odd year, complete through December 31 and filed by January 15 of the even year.
    periodEndOffsetDays: -15,
    calendar: { month: 1, day: 15, years: 'even' },
    citation: LEGISLATIVE_ANNUAL,
  },
  postPrimary('az_leg_post_primary', LEGISLATIVE, LEGISLATIVE_POSTPRIMARY),
];
