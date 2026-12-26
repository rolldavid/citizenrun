// Louisiana's campaign-finance reports for candidates (PIPE-finance-reports), the Campaign Finance
// Disclosure Act, R.S. 18:1495.4, filed with the Supervisory Committee on Campaign Finance
// Disclosure by every candidate, state, parish and municipal alike (R.S. 18:1495.4(A)). Quotes are
// copied from the Legislature's text. A report due on a weekend or a federal or state holiday is
// due the first working day after (R.S. 18:1485(B)).
//
// Office classes (R.S. 18:1483): the 180th-day and 90th-day reports are owed by major-office
// candidates other than party primary candidates; the listed types are the statewide offices of
// R.S. 18:1483(18). A court of appeal judge, a large single-parish district judge and any office
// whose district holds more than 250,000 people are major offices too, but an office type does not
// tell them apart, so they are left out. The party primary offices (R.S. 18:2(9), 18:410.2) are the
// Public Service Commission and the State Board of Elementary and Secondary Education here; the
// Supreme Court shares `state-appellate-judge` with the courts of appeal, so its party primary
// reports are left out too.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const RS_1495_4 = 'https://legis.la.gov/legis/LawPrint.aspx?d=81461';

// The section's history: "Acts 2025, No. 386, §4, eff. June 20, 2025; Acts 2025, No. 398, §§ 1,
// 5, eff. June 20, 2025". The day of the annual report changed with "Acts 2026, No. 773, §1, eff.
// Jan. 1, 2027".
const FROM = '2025-06-20';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: RS_1495_4, quote, validFrom: FROM, validTo: null };
}

const MAJOR_OFFICES: FinanceAppliesTo = {
  levels: ['state'],
  officeTypeIds: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'insurance-commissioner',
  ],
};
const PARTY_PRIMARY_OFFICES: FinanceAppliesTo = {
  levels: ['state'],
  officeTypeIds: ['utility-commission', 'state-education-board'],
};
const EVERY_OFFICE: FinanceAppliesTo = {
  levels: ['state', 'county', 'local'],
  officeTypeIds: null,
};

const common = {
  weekend: 'next_business_day',
  filedWith: 'state_agency',
  agencyName: 'Louisiana Board of Ethics, Supervisory Committee on Campaign Finance Disclosure',
} as const;
const election = { ...common, anchor: 'election', calendar: null } as const;

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...election,
    id: 'la_180_day_primary',
    name: '180th day prior to primary (180-P)',
    appliesTo: MAJOR_OFFICES,
    electionKinds: ['primary'],
    dueOffsetDays: -180,
    periodEndOffsetDays: -190,
    citation: cite(
      'R.S. 18:1495.4(B)(1)',
      '(1) Each candidate for major office , excluding a candidate for party primary office, shall file a report no later than the one hundred eightieth day prior to the primary election, which shall be complete through the one hundred ninetieth day prior to the primary election.',
    ),
  },
  {
    ...election,
    id: 'la_90_day_primary',
    name: '90th day prior to primary (90-P)',
    appliesTo: MAJOR_OFFICES,
    electionKinds: ['primary'],
    dueOffsetDays: -90,
    periodEndOffsetDays: -100,
    citation: cite(
      'R.S. 18:1495.4(B)(2)',
      '(2) Each candidate for major office, excluding a candidate for party primary office, shall file a report no later than the ninetieth day prior to the primary election, which shall be complete through the one hundredth day prior to the primary election.',
    ),
  },
  {
    ...election,
    id: 'la_30_day_primary',
    name: '30th day prior to primary (30-P)',
    appliesTo: EVERY_OFFICE,
    electionKinds: ['primary'],
    dueOffsetDays: -30,
    periodEndOffsetDays: -40,
    citation: cite(
      'R.S. 18:1495.4(B)(3)',
      '(3) Each candidate shall file a report no later than the thirtieth day prior to the primary election, which shall be complete through the fortieth day prior to the primary election.',
    ),
  },
  {
    ...election,
    id: 'la_10_day_primary',
    name: '10th day prior to primary (10-P)',
    appliesTo: EVERY_OFFICE,
    electionKinds: ['primary'],
    dueOffsetDays: -10,
    periodEndOffsetDays: -20,
    citation: cite(
      'R.S. 18:1495.4(B)(4)(a)',
      '(a) Each candidate shall file a report no later than the tenth day prior to the primary election which shall be complete through the twentieth day prior to the primary election.',
    ),
  },
  {
    ...election,
    id: 'la_10_day_second_party_primary',
    name: '10th day prior to second party primary (10-SP)',
    appliesTo: PARTY_PRIMARY_OFFICES,
    electionKinds: ['primary_runoff'],
    dueOffsetDays: -10,
    periodEndOffsetDays: -20,
    citation: cite(
      'R.S. 18:1495.4(B)(4)(b)',
      '(b) If a second party primary election is held, each candidate shall file a report no later than the tenth day prior to the second party primary election which shall be complete through the twentieth day prior to the second party primary election.',
    ),
  },
  {
    ...election,
    id: 'la_90_day_general_party',
    name: '90th day prior to general (90-G)',
    appliesTo: PARTY_PRIMARY_OFFICES,
    electionKinds: ['general'],
    dueOffsetDays: -90,
    periodEndOffsetDays: -100,
    citation: cite(
      'R.S. 18:1495.4(B)(4)(c)',
      '(c) Each candidate for a party primary office shall file a report no later than the ninetieth day prior to the general election for a party primary office, which shall be complete through the one hundredth day prior to the general election for a party primary office.',
    ),
  },
  {
    ...election,
    id: 'la_30_day_general_party',
    name: '30th day prior to general (30-G)',
    appliesTo: PARTY_PRIMARY_OFFICES,
    electionKinds: ['general'],
    dueOffsetDays: -30,
    periodEndOffsetDays: -40,
    citation: cite(
      'R.S. 18:1495.4(B)(4)(d)',
      '(d) Each candidate participating in the general election for a party primary office shall file a report no later than the thirtieth day before the general election for a party primary office, which shall be complete through the fortieth day before the general election for a party primary office.',
    ),
  },
  {
    ...election,
    id: 'la_10_day_general',
    name: '10th day prior to general (10-G)',
    appliesTo: EVERY_OFFICE,
    electionKinds: ['general'],
    dueOffsetDays: -10,
    periodEndOffsetDays: -20,
    citation: cite(
      'R.S. 18:1495.4(B)(5)',
      '(5) Each candidate shall file a report no later than the tenth day prior to the general election which shall be complete through the twentieth day prior to the general election.',
    ),
  },
  {
    ...election,
    id: 'la_40_day_post_general',
    name: '40th day after general (40-G)',
    appliesTo: EVERY_OFFICE,
    electionKinds: ['general'],
    dueOffsetDays: 40,
    periodEndOffsetDays: 30,
    citation: cite(
      'R.S. 18:1495.4(B)(6)',
      '(6) Each candidate shall file a report no later than the fortieth day after the general election which shall be complete through the thirtieth day after the general election.',
    ),
  },
  {
    // Not owed by a candidate who filed another report after the preceding December 10, or who had
    // no contributions, expenditures or loans in the year (R.S. 18:1495.4(E)(1) to (3)).
    ...common,
    id: 'la_annual',
    name: 'Annual report',
    appliesTo: EVERY_OFFICE,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: { month: 2, day: 15, years: 'every' },
    citation: {
      ...cite(
        'R.S. 18:1495.4(E)',
        'E. A report shall be filed for each candidate, as defined by R.S. 18:1483, of all information required in R.S. 18:1495.5 no later than February fifteenth of each year which shall be complete as of the preceding December thirty-first.',
      ),
      validTo: '2026-12-31',
    },
  },
  {
    // Not owed by a candidate who filed another report after the preceding December 10, or who had
    // no contributions, expenditures or loans in the year (R.S. 18:1495.4(E)(1) to (3)).
    ...common,
    id: 'la_annual_2027',
    name: 'Annual report',
    appliesTo: EVERY_OFFICE,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: { month: 3, day: 15, years: 'every' },
    citation: {
      ...cite(
        'R.S. 18:1495.4(E)',
        'E. A report shall be filed for each candidate, as defined by R.S. 18:1483, of all information required in R.S. 18:1495.5 no later than March fifteenth of each year which shall be complete as of the preceding December thirty-first.',
      ),
      validFrom: '2027-01-01',
    },
  },
];
