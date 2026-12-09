// West Virginia's campaign-finance reports (PIPE-finance-reports): W. Va. Code § 3-8-5(b), filed
// where § 3-8-5b(a) says. Quotes are copied from code.wvlegislature.gov. The page states no
// effective date, so `validFrom` is the opening of the earliest filing period the Secretary of
// State's 2026 candidate calendar publishes (January 1, 2026). That calendar extends a deadline on
// a Saturday, Sunday or legal holiday to the next business day (W. Va. Code § 2-2-1), which the
// quarterly rules follow; the election reports fall on a Friday for a Tuesday election.
import type { Citation } from '../../types.ts';
import type { FiledWith, FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const CODE_3_8_5 = 'https://code.wvlegislature.gov/3-8-5/';
const SOS = 'West Virginia Secretary of State';
const VALID_FROM = '2026-01-01';

function cite(subdivision: string, quote: string): Citation {
  return {
    citation: `W. Va. Code § 3-8-5(b)${subdivision}`,
    sourceUrl: CODE_3_8_5,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

const QUARTER_1 = cite(
  '(1)(A)',
  '(A) On April 1 of each year, the person shall file a statement of all financial transactions dating from January 1 to March 31 of the same year, to be filed within six days thereafter;',
);
const QUARTER_2 = cite(
  '(1)(B)',
  '(B) On July 1 of each year, the person shall file a statement of all financial transactions dating from April 1 to June 30 of the same year, to be filed within six days thereafter;',
);
const QUARTER_3 = cite(
  '(1)(C)',
  '(C) On October 1 of each year, the person shall file a statement of all financial transactions dating from July 1 to September 30 of the same year, to be filed within six days thereafter; and',
);
const QUARTER_4 = cite(
  '(1)(D)',
  '(D) On January 1 of each year, the person shall file a statement of all financial transactions dating from October 1 to December 31 of the previous year, to be filed within six days thereafter.',
);
const PRIMARY = cite(
  '(2)(A)',
  '(A) On the 15th day preceding the primary election in which a candidate is on the ballot, the candidate or committee shall file a statement of all financial transactions subsequent to the previous statement, if any, to be filed within four business days after the 15th day; and',
);
const GENERAL = cite(
  '(2)(B)',
  '(B) On the 15th day preceding the general election in which a candidate, including an official write-in candidate, is on the ballot, the candidate or committee shall file a statement of all financial transactions subsequent to the previous statement, if any, to be filed within four business days after the 15th day.',
);

type Group = {
  readonly suffix: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly filedWith: FiledWith;
  readonly agencyName: string | null;
};

// § 3-8-5b(a): the Secretary of State for legislative offices, circuit and family court judges and
// offices elected beyond one county; the clerk of the county commission for the other offices of a
// single county; the proper municipal officer for municipal offices.
const GROUPS: readonly Group[] = [
  {
    suffix: 'state',
    appliesTo: { levels: ['state'], officeTypeIds: null },
    filedWith: 'state_agency',
    agencyName: SOS,
  },
  {
    suffix: 'judge',
    appliesTo: { levels: ['county'], officeTypeIds: ['trial-judge'] },
    filedWith: 'state_agency',
    agencyName: SOS,
  },
  {
    suffix: 'county',
    appliesTo: {
      levels: ['county'],
      officeTypeIds: [
        'county-commission',
        'county-executive',
        'sheriff',
        'district-attorney',
        'county-clerk',
        'county-treasurer',
        'county-assessor',
        'board-of-review',
        'justice-of-the-peace',
        'county-row-other',
        'school-superintendent',
      ],
    },
    filedWith: 'local_filing_officer',
    agencyName: null,
  },
  {
    suffix: 'local',
    appliesTo: { levels: ['local'], officeTypeIds: null },
    filedWith: 'local_filing_officer',
    agencyName: null,
  },
];

function rulesFor(group: Group): FinanceReportRule[] {
  const common = {
    appliesTo: group.appliesTo,
    filedWith: group.filedWith,
    agencyName: group.agencyName,
  } as const;
  const quarterly = (
    id: string,
    name: string,
    month: number,
    citation: Citation,
  ): FinanceReportRule => ({
    ...common,
    id: `wv_${id}_${group.suffix}`,
    name,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // Due six days after the first of the month; the period is the quarter before it.
    periodEndOffsetDays: null,
    calendar: { month, day: 7, years: 'every' },
    weekend: 'next_business_day',
    citation,
  });
  return [
    quarterly('q1', '1st Quarter Report', 4, QUARTER_1),
    quarterly('q2', '2nd Quarter Report', 7, QUARTER_2),
    quarterly('q3', '3rd Quarter Report', 10, QUARTER_3),
    quarterly('q4', '4th Quarter Report', 1, QUARTER_4),
    {
      ...common,
      id: `wv_primary_${group.suffix}`,
      name: 'Primary Report',
      anchor: 'election',
      electionKinds: ['primary'],
      // Four business days after the 15th day before a Tuesday election is the Friday, day 11.
      dueOffsetDays: -11,
      periodEndOffsetDays: null,
      calendar: null,
      weekend: 'none',
      citation: PRIMARY,
    },
    {
      ...common,
      id: `wv_general_${group.suffix}`,
      name: 'General Report',
      anchor: 'election',
      electionKinds: ['general'],
      dueOffsetDays: -11,
      periodEndOffsetDays: null,
      calendar: null,
      weekend: 'none',
      citation: GENERAL,
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = GROUPS.flatMap(rulesFor);
