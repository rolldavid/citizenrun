// Montana's campaign-finance reports, MCA 13-37-226 (PIPE-finance-reports). Quotes are copied from
// the Montana Code Annotated 2025 on the Legislature's site. Every candidate files with the
// Commissioner of Political Practices (MCA 13-37-225(1)(a)). Each periodic report covers through the
// fifth day before it is due (MCA 13-37-228(2)). The section names days and no weekend rule, so no
// rule rolls; the Commissioner's calendar could not be read.
//
// State and county offices are elected in even years and municipal offices in odd years (MCA
// 13-37-226(4)), and the rules use those years. Left out: the two-business-day reports of
// 13-37-226(1)(c) and (d), and school district offices, whose elections are not tied to a year's
// parity.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const MCA_13_37_226 =
  'https://mca.legmt.gov/bills/mca/title_0130/chapter_0370/part_0020/section_0260/0130-0370-0020-0260.html';
// The section as amended by the 2025 Legislature (Ch. 390 and Ch. 722, L. 2025).
const VALID_FROM = '2026-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: MCA_13_37_226, quote, validFrom: VALID_FROM, validTo: null };
}

const STATE_AND_COUNTY: FinanceAppliesTo = { levels: ['state', 'county'], officeTypeIds: null };
const MUNICIPAL: FinanceAppliesTo = {
  levels: ['local'],
  officeTypeIds: ['mayor', 'city-council', 'city-officer'],
};
const ALL: FinanceAppliesTo = { levels: ['state', 'county', 'local'], officeTypeIds: null };

const PRE_ELECTION_YEAR = cite(
  'MCA 13-37-226(1)(a)',
  '(a) quarterly, due on the 5th day following a calendar quarter, beginning with the calendar quarter in which funds are received or expended during the year or years prior to the election year that the candidate expects to be on the ballot and ending in the final quarter of the year preceding the year of an election in which the candidate participates;',
);
const ELECTION_YEAR = cite(
  'MCA 13-37-226(1)(b)',
  '(b) except as provided in subsection (4)(a), the 20th day of March, April, May, June, August, September, October, and November in the year of an election in which the candidate participates;',
);
const SEMIANNUAL = cite(
  'MCA 13-37-226(1)(e)',
  '(e) semiannually on the 10th day of March and September, starting in the year following an election in which the candidate participates until the candidate files a closing report as specified in 13-37-228(3); and',
);
const MUNICIPAL_ELECTION_YEAR = cite(
  'MCA 13-37-226(4)(a)',
  '(4) (a) A candidate for a municipal office who participates in an election held in an odd-numbered year shall file the reports required in subsection (1) on the 20th day of June, July, August, September, October, and November of the year of the election in which the candidate participates.',
);
const SPECIAL = cite(
  'MCA 13-37-226(3)',
  '(3) In addition to the reports required by subsections (1), (2), and (4), if a candidate, political committee, or joint fundraising committee participates in a special election, the candidate, political committee, or joint fundraising committee shall file reports as follows: (a) a report on the 60th, 35th, and 12th days preceding the date of the special election; and (b) 20 days after the special election.',
);

const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

const common = {
  weekend: 'none',
  filedWith: 'state_agency',
  agencyName: 'Montana Commissioner of Political Practices',
} as const;

function calendarRule(
  id: string,
  name: string,
  appliesTo: FinanceAppliesTo,
  month: number,
  day: number,
  years: 'even' | 'odd',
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
    periodEndOffsetDays: -5,
    calendar: { month, day, years },
    citation,
  };
}

function monthName(month: number): string {
  return MONTH_NAMES[month - 1] ?? String(month);
}

function specialRule(dueOffsetDays: number): FinanceReportRule {
  const before = dueOffsetDays < 0;
  const days = Math.abs(dueOffsetDays);
  return {
    ...common,
    id: before
      ? `mt_special_${String(days)}_day_pre_election`
      : `mt_special_${String(days)}_day_post_election`,
    name: before
      ? `${String(days)}-day pre-election report`
      : `${String(days)}-day post-election report`,
    appliesTo: ALL,
    anchor: 'election',
    electionKinds: ['special'],
    dueOffsetDays,
    periodEndOffsetDays: dueOffsetDays - 5,
    calendar: null,
    citation: SPECIAL,
  };
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  // The year before an even-year election: the quarters of the odd year, the last due in January.
  calendarRule(
    'mt_quarterly_april',
    'Quarterly report (April)',
    STATE_AND_COUNTY,
    4,
    5,
    'odd',
    PRE_ELECTION_YEAR,
  ),
  calendarRule(
    'mt_quarterly_july',
    'Quarterly report (July)',
    STATE_AND_COUNTY,
    7,
    5,
    'odd',
    PRE_ELECTION_YEAR,
  ),
  calendarRule(
    'mt_quarterly_october',
    'Quarterly report (October)',
    STATE_AND_COUNTY,
    10,
    5,
    'odd',
    PRE_ELECTION_YEAR,
  ),
  calendarRule(
    'mt_quarterly_january',
    'Quarterly report (January)',
    STATE_AND_COUNTY,
    1,
    5,
    'even',
    PRE_ELECTION_YEAR,
  ),
  ...[3, 4, 5, 6, 8, 9, 10, 11].map((month) =>
    calendarRule(
      `mt_election_year_${monthName(month)}`,
      'Periodic report',
      STATE_AND_COUNTY,
      month,
      20,
      'even',
      ELECTION_YEAR,
    ),
  ),
  ...[6, 7, 8, 9, 10, 11].map((month) =>
    calendarRule(
      `mt_municipal_${monthName(month)}`,
      'Periodic report',
      MUNICIPAL,
      month,
      20,
      'odd',
      MUNICIPAL_ELECTION_YEAR,
    ),
  ),
  calendarRule(
    'mt_semiannual_march',
    'Semiannual report (March)',
    STATE_AND_COUNTY,
    3,
    10,
    'odd',
    SEMIANNUAL,
  ),
  calendarRule(
    'mt_semiannual_september',
    'Semiannual report (September)',
    STATE_AND_COUNTY,
    9,
    10,
    'odd',
    SEMIANNUAL,
  ),
  specialRule(-60),
  specialRule(-35),
  specialRule(-12),
  specialRule(20),
];
