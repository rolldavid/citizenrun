// Minnesota's campaign-finance reports, Minn. Stat. § 10A.20, subd. 2 (PIPE-finance-reports).
// Quotes are copied from the 2026 Minnesota Statutes on the Revisor's site. Principal campaign
// committees of legislative, constitutional-office and judicial candidates file with the Campaign
// Finance and Public Disclosure Board; local candidates report under chapter 211A, which is not read
// here. A due date on a Saturday, Sunday or legal holiday moves to the next business day
// (Minn. Stat. § 645.15), as the Board's 2026 calendars show. Subdivision 4 sets each period: from
// January 1 to seven days before the filing date, and the January 31 report through December 31.
//
// Left out: the April 14 and June 14 reports of subd. 2(e)(1) and (2), due only in the years a
// constitutional office or appellate seat is on the ballot, which a rule's year parity cannot state.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const MINN_STAT_10A_20 = 'https://www.revisor.mn.gov/statutes/cite/10A.20';
// Subdivision 2 as last amended by Laws 2015, chapter 73, section 11.
const VALID_FROM = '2016-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: MINN_STAT_10A_20, quote, validFrom: VALID_FROM, validTo: null };
}

const LEGISLATIVE_TYPES = ['state-senate', 'state-house', 'trial-judge'] as const;
const CONSTITUTIONAL_TYPES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-appellate-judge',
] as const;

// Legislative and district court offices, subd. 2(b).
const LEGISLATIVE: FinanceAppliesTo = {
  levels: ['state', 'county'],
  officeTypeIds: LEGISLATIVE_TYPES,
};
// Constitutional offices and appellate court seats, subd. 2(e).
const CONSTITUTIONAL: FinanceAppliesTo = { levels: ['state'], officeTypeIds: CONSTITUTIONAL_TYPES };
const ALL: FinanceAppliesTo = {
  levels: ['state', 'county'],
  officeTypeIds: [...LEGISLATIVE_TYPES, ...CONSTITUTIONAL_TYPES],
};

const LEGISLATIVE_SCHEDULE = cite(
  'Minn. Stat. § 10A.20, subd. 2(b)',
  '(b) In each year in which the name of a candidate for legislative or district court judicial office is on the ballot, the report of the principal campaign committee must be filed 15 days before a primary election and ten days before a general election, seven days before a special primary election and seven days before a special general election, and ten days after a special election cycle.',
);

const common = {
  weekend: 'next_business_day',
  filedWith: 'state_agency',
  agencyName: 'Minnesota Campaign Finance and Public Disclosure Board',
} as const;

function electionRule(
  id: string,
  name: string,
  appliesTo: FinanceAppliesTo,
  kind: 'primary' | 'general' | 'special',
  dueOffsetDays: number,
  periodEndOffsetDays: number,
  citation: Citation,
): FinanceReportRule {
  return {
    ...common,
    id,
    name,
    appliesTo,
    anchor: 'election',
    electionKinds: [kind],
    dueOffsetDays,
    periodEndOffsetDays,
    calendar: null,
    citation,
  };
}

// The period ends seven days before the filing date. Elections fall on Tuesdays, so the report 15
// days before a primary is due on a Monday, and the report ten days before a general election falls
// on a Saturday and is filed the Monday after: its period ends 15 days before the election.
export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...common,
    id: 'mn_year_end',
    name: 'Year-end report',
    appliesTo: ALL,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: -31,
    calendar: { month: 1, day: 31, years: 'every' },
    citation: cite(
      'Minn. Stat. § 10A.20, subd. 2(a)',
      '(a) The reports must be filed with the board on or before January 31 of each year and additional reports must be filed as required and in accordance with paragraphs (b) to (f).',
    ),
  },
  electionRule(
    'mn_pre_primary_legislative',
    'Pre-primary report',
    LEGISLATIVE,
    'primary',
    -15,
    -22,
    LEGISLATIVE_SCHEDULE,
  ),
  electionRule(
    'mn_pre_general_legislative',
    'Pre-general report',
    LEGISLATIVE,
    'general',
    -10,
    -15,
    LEGISLATIVE_SCHEDULE,
  ),
  electionRule(
    'mn_pre_primary_constitutional',
    'Pre-primary-election report',
    CONSTITUTIONAL,
    'primary',
    -15,
    -22,
    cite(
      'Minn. Stat. § 10A.20, subd. 2(e)(3)',
      '(3) a pre-primary-election report due 15 days before a primary election;',
    ),
  ),
  electionRule(
    'mn_pre_general_42_day',
    'Pre-general-election report (42 days)',
    CONSTITUTIONAL,
    'general',
    -42,
    -49,
    cite(
      'Minn. Stat. § 10A.20, subd. 2(e)(4)',
      '(4) a pre-general-election report due 42 days before the general election;',
    ),
  ),
  electionRule(
    'mn_pre_general_constitutional',
    'Pre-general-election report',
    CONSTITUTIONAL,
    'general',
    -10,
    -15,
    cite(
      'Minn. Stat. § 10A.20, subd. 2(e)(5)',
      '(5) a pre-general-election report due ten days before a general election; and',
    ),
  ),
  electionRule(
    'mn_special_pre_election',
    'Pre-special-election report',
    LEGISLATIVE,
    'special',
    -7,
    -14,
    LEGISLATIVE_SCHEDULE,
  ),
];
