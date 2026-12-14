// North Carolina's campaign-finance reports (PIPE-finance-reports), G.S. Chapter 163, Article 22A:
// Part 1 (G.S. 163-278.9) for State, legislative, judicial and county candidates, and Part 2
// (G.S. 163-278.40 to 163-278.40J) for municipal candidates. Quotes are copied from the article as
// the General Assembly publishes it. A due date on a Saturday, Sunday or holiday moves to the next
// day the office is open, G.S. 103-5(a).
//
// The rule shape has no count of working days and no "last Friday of the month", so these reports
// are recorded in the fixture and not computed: the second and fourth quarterly reports (G.S.
// 163-278.9(a)(3), "seven working days after the end of each calendar quarter") and the semiannual
// reports (G.S. 163-278.9(a)(4) and 163-278.40B(4) to 163-278.40E(3), "the last Friday in July" and
// "the last Friday in January").
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const ARTICLE_22A =
  'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/ByArticle/Chapter_163/Article_22A.html';
const STATE_BOARD = 'North Carolina State Board of Elections';
const COUNTY_BOARD = 'County board of elections';

// The official pages state no effective date for these texts; validFrom is the first day of the
// earliest published reporting period the fixtures reproduce under them (PIPE-rules-api).
const FROM_2025_SCHEDULE = '2025-01-01';

function cite(citation: string, quote: string): Citation {
  return {
    citation,
    sourceUrl: ARTICLE_22A,
    quote,
    validFrom: FROM_2025_SCHEDULE,
    validTo: null,
  };
}

// G.S. 163-278.6(3): "the State Board of Elections with respect to all candidates for State,
// legislative, and judicial offices and the county board of elections with respect to all
// candidates for county and municipal offices". County school boards elect under Part 1.
const STATE_OFFICES: FinanceAppliesTo = { levels: ['state'], officeTypeIds: null };
const COUNTY_OFFICES: FinanceAppliesTo = { levels: ['county'], officeTypeIds: null };
const SCHOOL_BOARDS: FinanceAppliesTo = { levels: ['local'], officeTypeIds: ['school-board'] };
// Part 2 covers city elections only (G.S. 163-278.40(2): "any incorporated city, town, or
// village").
const MUNICIPAL_OFFICES: FinanceAppliesTo = {
  levels: ['local'],
  officeTypeIds: ['mayor', 'city-council', 'city-officer'],
};

const FIRST_QUARTER = cite(
  'G.S. 163-278.9(a)(3)a.',
  'a. The report for the first quarter shall also cover the period in April through the seventeenth day before the primary, the first quarter report shall be due seven days after that date, and the second quarter report shall not include that period if a first quarter report was required to be filed; and',
);
const THIRD_QUARTER = cite(
  'G.S. 163-278.9(a)(3)b.',
  'b. The report for the third quarter shall also cover the period in October through the seventeenth day before the election, the third quarter report shall be due seven days after that date, and the fourth quarter report shall not include that period if a third quarter report was required to be filed.',
);
const THIRTY_FIVE_DAY = cite(
  'G.S. 163-278.40D(1)',
  '(1) Thirty-five-day Report. - The treasurer shall file a report with the board 35 days before the primary if the candidate is in a primary or the same length of time before the election if the candidate is not in a primary.',
);
const PRE_PRIMARY = cite(
  'G.S. 163-278.40B(2)',
  '(2) Pre-primary Report. - The treasurer shall file a report with the board no later than the tenth day preceding each primary election.',
);
const PRE_ELECTION = cite(
  'G.S. 163-278.40E(2)',
  '(2) Pre-election Report. - The treasurer shall file a report 10 days before the election.',
);
const PRE_RUNOFF = cite(
  'G.S. 163-278.40C(3)',
  '(3) Pre-runoff Report. - The treasurer shall file a report with the board 10 days before the runoff if the candidate is in a runoff.',
);

type Filer = { readonly suffix: string; readonly appliesTo: FinanceAppliesTo } & (
  | { readonly filedWith: 'state_agency'; readonly agencyName: string }
  | { readonly filedWith: 'local_filing_officer'; readonly agencyName: string }
);

const PART_1_FILERS: readonly Filer[] = [
  {
    suffix: 'state',
    appliesTo: STATE_OFFICES,
    filedWith: 'state_agency',
    agencyName: STATE_BOARD,
  },
  {
    suffix: 'county',
    appliesTo: COUNTY_OFFICES,
    filedWith: 'local_filing_officer',
    agencyName: COUNTY_BOARD,
  },
  {
    suffix: 'school_board',
    appliesTo: SCHOOL_BOARDS,
    filedWith: 'local_filing_officer',
    agencyName: COUNTY_BOARD,
  },
];

function part1(filer: Filer): FinanceReportRule[] {
  const base = {
    appliesTo: filer.appliesTo,
    weekend: 'next_business_day',
    filedWith: filer.filedWith,
    agencyName: filer.agencyName,
    anchor: 'election',
    calendar: null,
  } as const;
  return [
    {
      ...base,
      id: `nc_first_quarter_${filer.suffix}`,
      name: 'First Quarter',
      electionKinds: ['primary'],
      dueOffsetDays: -10,
      periodEndOffsetDays: -17,
      citation: FIRST_QUARTER,
    },
    {
      ...base,
      id: `nc_third_quarter_${filer.suffix}`,
      name: 'Third Quarter',
      electionKinds: ['general'],
      dueOffsetDays: -10,
      periodEndOffsetDays: -17,
      citation: THIRD_QUARTER,
    },
  ];
}

const municipal = {
  appliesTo: MUNICIPAL_OFFICES,
  weekend: 'next_business_day',
  filedWith: 'local_filing_officer',
  agencyName: COUNTY_BOARD,
  anchor: 'election',
  calendar: null,
} as const;

// Each Part 2 report "shall be current within seven days prior to the date the report is due"
// (G.S. 163-278.40G). The 35th day before a Tuesday election is a Tuesday, so its period ends 42
// days before the election; the 10-day reports fall on a Saturday and move, so their period end
// follows the moved date and is left to the calendar (recorded in the fixture).
const MUNICIPAL_RULES: readonly FinanceReportRule[] = [
  {
    ...municipal,
    id: 'nc_municipal_35_day_primary',
    name: 'Thirty-five-day Report',
    electionKinds: ['primary'],
    dueOffsetDays: -35,
    periodEndOffsetDays: -42,
    citation: THIRTY_FIVE_DAY,
  },
  {
    ...municipal,
    id: 'nc_municipal_35_day_election',
    name: 'Thirty-five-day Report',
    electionKinds: ['general'],
    dueOffsetDays: -35,
    periodEndOffsetDays: -42,
    citation: THIRTY_FIVE_DAY,
    // Filed before the primary instead when the city holds one (G.S. 163-278.40B(1), 40D(1)).
    waivedBy: {
      ruleIds: ['nc_municipal_35_day_primary'],
      fromDayAfterPeriodEnd: -120,
      toDayAfterPeriodEnd: 0,
      citation: THIRTY_FIVE_DAY,
    },
  },
  {
    ...municipal,
    id: 'nc_municipal_pre_primary',
    name: 'Pre-primary Report',
    electionKinds: ['primary'],
    dueOffsetDays: -10,
    periodEndOffsetDays: null,
    citation: PRE_PRIMARY,
  },
  {
    ...municipal,
    id: 'nc_municipal_pre_election',
    name: 'Pre-election Report',
    electionKinds: ['general'],
    dueOffsetDays: -10,
    periodEndOffsetDays: null,
    citation: PRE_ELECTION,
  },
  {
    ...municipal,
    id: 'nc_municipal_pre_runoff',
    name: 'Pre-runoff Report',
    electionKinds: ['general_runoff'],
    dueOffsetDays: -10,
    periodEndOffsetDays: null,
    citation: PRE_RUNOFF,
  },
];

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  ...PART_1_FILERS.flatMap(part1),
  ...MUNICIPAL_RULES,
];
