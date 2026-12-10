// The FEC's reports for the principal campaign committee of a House or Senate candidate,
// 52 U.S.C. 30104(a)(2) (PIPE-finance-reports). Quotes are copied from the official text of the
// section. The FEC does not extend a deadline that falls on a weekend or holiday, so no rule rolls.
import type { Citation } from '../types.ts';
import type { FinanceAppliesTo, FinanceReportRule, FinanceWaiver } from './types.ts';

const USC_30104 = 'https://uscode.house.gov/us/usc/t52/s30104/';
const FEC = 'Federal Election Commission';

const APPLIES_TO: FinanceAppliesTo = {
  levels: ['federal'],
  officeTypeIds: ['us-house', 'us-senate'],
};

// Pub. L. 108-199, div. F, title VI, § 641(1), Jan. 23, 2004, last amended clause (A)(i).
const PRE_ELECTION: Citation = {
  citation: '52 U.S.C. 30104(a)(2)(A)(i)',
  sourceUrl: USC_30104,
  quote:
    '(i) a pre-election report, which shall be filed no later than the 12th day before (or posted by any of the following: registered mail, certified mail, priority mail having a delivery confirmation, or express mail having a delivery confirmation, or delivered to an overnight delivery service with an on-line tracking system, if posted or delivered no later than the 15th day before) any election in which such candidate is seeking election, or nomination for election, and which shall be complete as of the 20th day before such election;',
  validFrom: '2004-01-23',
  validTo: null,
};

// Pub. L. 96-187, Jan. 8, 1980, which revised the section; clause (A)(ii) is unamended since.
const POST_GENERAL: Citation = {
  citation: '52 U.S.C. 30104(a)(2)(A)(ii)',
  sourceUrl: USC_30104,
  quote:
    '(ii) a post-general election report, which shall be filed no later than the 30th day after any general election in which such candidate has sought election, and which shall be complete as of the 20th day after such general election; and',
  validFrom: '1980-01-08',
  validTo: null,
};

// Pub. L. 96-187, Jan. 8, 1980; clause (A)(iii) is unamended since.
const QUARTERLY_ELECTION_YEAR: Citation = {
  citation: '52 U.S.C. 30104(a)(2)(A)(iii)',
  sourceUrl: USC_30104,
  quote:
    '(iii) additional quarterly reports, which shall be filed no later than the 15th day after the last day of each calendar quarter, and which shall be complete as of the last day of each calendar quarter: except that the report for the quarter ending December 31 shall be filed no later than January 31 of the following calendar year; and',
  validFrom: '1980-01-08',
  validTo: null,
};

// Pub. L. 107-155, § 503(a), effective Nov. 6, 2002 (§ 402 of that Act).
const QUARTERLY_OTHER_YEAR: Citation = {
  citation: '52 U.S.C. 30104(a)(2)(B)',
  sourceUrl: USC_30104,
  quote:
    '(B) in any other calendar year the treasurer shall file quarterly reports, which shall be filed not later than the 15th day after the last day of each calendar quarter, and which shall be complete as of the last day of each calendar quarter, except that the report for the quarter ending December 31 shall be filed not later than January 31 of the following calendar year.',
  validFrom: '2002-11-06',
  validTo: null,
};

// Pub. L. 104-79, § 3(b)(1), Dec. 28, 1995, last amended subparagraph (6)(A).
const FORTY_EIGHT_HOUR: Citation = {
  citation: '52 U.S.C. 30104(a)(6)(A)',
  sourceUrl: USC_30104,
  quote:
    'The principal campaign committee of a candidate shall notify the Secretary or the Commission, and the Secretary of State, as appropriate, in writing, of any contribution of $1,000 or more received by any authorized committee of such candidate after the 20th day, but more than 48 hours before, any election. This notification shall be made within 48 hours after the receipt of such contribution',
  validFrom: '1995-12-28',
  validTo: null,
};

// Pub. L. 96-187, Jan. 8, 1980; paragraph (8) is unamended since.
const QUARTERLY_WAIVER: FinanceWaiver = {
  ruleIds: ['fec_pre_election', 'fec_pre_general'],
  fromDayAfterPeriodEnd: 5,
  toDayAfterPeriodEnd: 15,
  citation: {
    citation: '52 U.S.C. 30104(a)(8)',
    sourceUrl: USC_30104,
    quote:
      '(8) The requirement for a political committee to file a quarterly report under paragraph (2)(A)(iii) or paragraph (4)(A)(i) shall be waived if such committee is required to file a pre-election report under paragraph (2)(A)(i), or paragraph (4)(A)(ii) during the period beginning on the 5th day after the close of the calendar quarter and ending on the 15th day after the close of the calendar quarter.',
    validFrom: '1980-01-08',
    validTo: null,
  },
};

const common = {
  appliesTo: APPLIES_TO,
  weekend: 'none',
  filedWith: 'fec',
  agencyName: FEC,
} as const;

/**
 * A quarterly report under (A)(iii), filed in the even years of the regular federal elections,
 * or under (B) in the other years. The year-end report is due in the year after the one it
 * covers, so its parity is the opposite one.
 */
function quarterly(
  id: string,
  name: string,
  month: number,
  day: number,
  electionYear: boolean,
  dueInEvenYears: boolean,
): FinanceReportRule {
  return {
    ...common,
    id,
    name,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: { month, day, years: dueInEvenYears ? 'even' : 'odd' },
    citation: electionYear ? QUARTERLY_ELECTION_YEAR : QUARTERLY_OTHER_YEAR,
    ...(electionYear ? { waivedBy: QUARTERLY_WAIVER } : {}),
  };
}

/** The FEC's reports for `us-house` and `us-senate` candidates' principal campaign committees. */
export const federalFinanceRules: readonly FinanceReportRule[] = [
  {
    ...common,
    id: 'fec_pre_election',
    name: 'Pre-election report',
    anchor: 'election',
    // Special elections take the dates the Commission sets for them, 52 U.S.C. 30104(a)(9).
    electionKinds: ['primary', 'primary_runoff', 'general_runoff'],
    dueOffsetDays: -12,
    periodEndOffsetDays: -20,
    calendar: null,
    citation: PRE_ELECTION,
  },
  {
    ...common,
    id: 'fec_pre_general',
    name: 'Pre-General',
    anchor: 'election',
    electionKinds: ['general'],
    dueOffsetDays: -12,
    periodEndOffsetDays: -20,
    calendar: null,
    citation: PRE_ELECTION,
  },
  {
    ...common,
    id: 'fec_post_general',
    name: 'Post-General',
    anchor: 'election',
    electionKinds: ['general'],
    dueOffsetDays: 30,
    periodEndOffsetDays: 20,
    calendar: null,
    citation: POST_GENERAL,
  },
  quarterly('fec_april_quarterly_election_year', 'April Quarterly', 4, 15, true, true),
  quarterly('fec_july_quarterly_election_year', 'July Quarterly', 7, 15, true, true),
  quarterly('fec_october_quarterly_election_year', 'October Quarterly', 10, 15, true, true),
  quarterly('fec_year_end_election_year', 'Year-End', 1, 31, true, false),
  quarterly('fec_april_quarterly_other_year', 'April Quarterly', 4, 15, false, false),
  quarterly('fec_july_quarterly_other_year', 'July Quarterly', 7, 15, false, false),
  quarterly('fec_october_quarterly_other_year', 'October Quarterly', 10, 15, false, false),
  quarterly('fec_year_end_other_year', 'Year-End', 1, 31, false, true),
  {
    ...common,
    id: 'fec_48_hour_notice',
    name: '48-Hour Notice',
    anchor: 'election',
    electionKinds: ['primary', 'general', 'primary_runoff', 'general_runoff', 'special'],
    // Due 48 hours after each contribution of $1,000 or more, not on a date of its own.
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: null,
    citation: FORTY_EIGHT_HOUR,
  },
];
