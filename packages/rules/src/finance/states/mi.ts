// Michigan's campaign-finance reports, MCL 169.233 and 169.235 (PIPE-finance-reports). Quotes are
// copied from the sections on the Legislature's site. A candidate committee for a state elective or
// judicial office files with the Secretary of State; any other committee whose candidate runs within
// one county files with that county's clerk (MCL 169.236). The sections name days and no weekend
// rule, so no rule rolls; the Department of State's calendar could not be read.
//
// The reports of a year with no election for the office (MCL 169.233(1)(c)) are stated for state
// and judicial offices, elected in even years; county and local offices are elected in different
// years from place to place, so they are left out there.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FiledWith, FinanceReportRule } from '../types.ts';

const MCL_169_233 = 'https://legislature.mi.gov/Laws/MCL?objectName=mcl-169-233';
const MCL_169_235 = 'https://legislature.mi.gov/Laws/MCL?objectName=mcl-169-235';

// MCL 169.233 as last amended by 2017 PA 119 (Sept. 20, 2017); MCL 169.235 by 2019 PA 93
// (Oct. 10, 2019).
function cite233(citation: string, quote: string): Citation {
  return { citation, sourceUrl: MCL_169_233, quote, validFrom: '2017-09-20', validTo: null };
}
function cite235(citation: string, quote: string): Citation {
  return { citation, sourceUrl: MCL_169_235, quote, validFrom: '2019-10-10', validTo: null };
}

const STATE_NOT_JUDICIAL = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
  'utility-commission',
  'oil-gas-land-commission',
  'insurance-commissioner',
  'labor-commissioner',
  'state-education-board',
  'university-regent',
] as const;
const JUDICIAL = ['state-appellate-judge', 'trial-judge'] as const;
const COUNTY_AND_LOCAL = [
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
  'mayor',
  'city-council',
  'township-board',
  'township-officer',
  'city-officer',
  'school-board',
  'community-college-board',
] as const;

const SOS_FILERS: FinanceAppliesTo = {
  levels: ['state', 'county'],
  officeTypeIds: [...STATE_NOT_JUDICIAL, ...JUDICIAL],
};
// MCL 169.235(2): the annual statement does not apply to a judge's candidate committee.
const SOS_FILERS_NOT_JUDICIAL: FinanceAppliesTo = {
  levels: ['state'],
  officeTypeIds: STATE_NOT_JUDICIAL,
};
const CLERK_FILERS: FinanceAppliesTo = {
  levels: ['county', 'local'],
  officeTypeIds: COUNTY_AND_LOCAL,
};

const PRE_ELECTION = cite233(
  'MCL 169.233(1)(a)',
  '(a) A preelection campaign statement must be filed not later than the eleventh day before an election. The closing date for a campaign statement filed under this subdivision is the sixteenth day before the election.',
);
const POST_ELECTION = cite233(
  'MCL 169.233(1)(b)',
  '(b) A postelection campaign statement must be filed not later than the thirtieth day following the election. The closing date for a campaign statement filed under this subdivision is the twentieth day following the election.',
);
const NO_ELECTION_YEAR = cite233(
  'MCL 169.233(1)(c)',
  '(c) For candidate committees only, in a year in which there is no election for the candidate the candidate committee is supporting or opposing: (i) Not later than July 25 with a closing date of July 20 of that year. (ii) Not later than October 25 with a closing date of October 20 of that year.',
);
const ANNUAL = cite235(
  'MCL 169.235(1)',
  '(1) In addition to any other requirements of this act for filing a campaign statement, a committee shall also file a campaign statement not later than January 31 of each year. The campaign statement has a closing date of December 31 of the previous year.',
);
const ANNUAL_WAIVER = cite235(
  'MCL 169.235(1)',
  'A campaign statement filed under this subsection is waived if a postelection campaign statement has been filed that has a filing deadline within 30 days of the closing date of the campaign statement required by this subsection.',
);

type Filer = {
  readonly suffix: string;
  readonly elections: FinanceAppliesTo;
  readonly annual: FinanceAppliesTo;
  readonly filedWith: FiledWith;
  readonly agencyName: string;
};

const FILERS: readonly Filer[] = [
  {
    suffix: '',
    elections: SOS_FILERS,
    annual: SOS_FILERS_NOT_JUDICIAL,
    filedWith: 'state_agency',
    agencyName: 'Michigan Secretary of State',
  },
  {
    suffix: '_county',
    elections: CLERK_FILERS,
    annual: CLERK_FILERS,
    filedWith: 'local_filing_officer',
    agencyName: 'County clerk',
  },
];

function rulesFor(filer: Filer): FinanceReportRule[] {
  const common = {
    weekend: 'none',
    filedWith: filer.filedWith,
    agencyName: filer.agencyName,
  } as const;
  const postId = `mi_post_election${filer.suffix}`;
  return [
    {
      ...common,
      id: `mi_pre_election${filer.suffix}`,
      name: 'Pre-election campaign statement',
      appliesTo: filer.elections,
      anchor: 'election',
      electionKinds: ['primary', 'general', 'special'],
      dueOffsetDays: -11,
      periodEndOffsetDays: -16,
      calendar: null,
      citation: PRE_ELECTION,
    },
    {
      ...common,
      id: postId,
      name: 'Post-election campaign statement',
      appliesTo: filer.elections,
      anchor: 'election',
      electionKinds: ['primary', 'general', 'special'],
      dueOffsetDays: 30,
      periodEndOffsetDays: 20,
      calendar: null,
      citation: POST_ELECTION,
    },
    {
      ...common,
      id: `mi_annual${filer.suffix}`,
      name: 'Annual campaign statement',
      appliesTo: filer.annual,
      anchor: 'calendar',
      electionKinds: [],
      dueOffsetDays: null,
      periodEndOffsetDays: -31,
      calendar: { month: 1, day: 31, years: 'every' },
      citation: ANNUAL,
      waivedBy: {
        ruleIds: [postId],
        fromDayAfterPeriodEnd: -30,
        toDayAfterPeriodEnd: 30,
        citation: ANNUAL_WAIVER,
      },
    },
  ];
}

/** MCL 169.233(1)(c) for state and judicial offices, elected in even years. */
function noElectionYear(): FinanceReportRule[] {
  const common = {
    appliesTo: SOS_FILERS,
    weekend: 'none',
    filedWith: 'state_agency',
    agencyName: 'Michigan Secretary of State',
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: -5,
    citation: NO_ELECTION_YEAR,
  } as const;
  return [
    {
      ...common,
      id: 'mi_july_no_election_year',
      name: 'July campaign statement',
      calendar: { month: 7, day: 25, years: 'odd' },
    },
    {
      ...common,
      id: 'mi_october_no_election_year',
      name: 'October campaign statement',
      calendar: { month: 10, day: 25, years: 'odd' },
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  ...FILERS.flatMap(rulesFor),
  ...noElectionYear(),
];
