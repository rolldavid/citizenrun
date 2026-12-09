// Pennsylvania's campaign-finance reports (PIPE-finance-reports): sections 1626 and 1627 of the
// Pennsylvania Election Code (25 P.S. §§ 3246, 3247), filed with the supervisor with whom the
// candidate filed nomination papers (section 1631): the Secretary of the Commonwealth (the
// Department of State) or the county board of elections. Quotes are copied from the Election
// Code's text on palegis.us; each `validFrom` is the date of the subsection's last amendment as
// that text states it. The Department of State's reporting dates move the annual report due on a
// Saturday or Sunday to the next business day, which the annual rule follows. Section 1626.1 lets
// a local candidate who stays under $250 file an affidavit instead; that is not modeled.
import type { Citation, IsoDate } from '../../types.ts';
import type { FiledWith, FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const ELECTION_CODE =
  'https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=1937&SessInd=0&ActNum=0320.';
const DEPARTMENT = 'Pennsylvania Department of State';

function cite(section: string, quote: string, validFrom: IsoDate): Citation {
  return {
    citation: `25 P.S. § ${section}`,
    sourceUrl: ELECTION_CODE,
    quote,
    validFrom,
    validTo: null,
  };
}

const STATEWIDE_PRE = cite(
  '3246(d)',
  'Pre-election reports by candidates for offices to be voted for by the electors of the State at large and all political committees, which have expended money for the purpose of influencing the election of such candidate, shall be filed not later than the sixth Tuesday before and the second Friday before an election, provided that the initial pre-election report shall be complete as of fifty (50) days prior to the election and the subsequent pre-election report shall be complete as of fifteen (15) days prior to the election.',
  '1980-07-11',
);
const OTHER_PRE = cite(
  '3246(d)',
  'Pre-election reports by all other candidates and political committees which have received contributions or made expenditures for the purpose of influencing an election shall be filed not later than the second Friday before an election, provided that such report be complete as of fifteen (15) days prior to the election.',
  '1980-07-11',
);
const POST = cite(
  '3246(e)',
  '(e) All candidates or political committees, required to file under this section, shall also file a post-election report not later than thirty (30) days after an election which shall be complete as of twenty (20) days after the election. In the case of a special election the post-election report shall be complete as of ten (10) days after such special election.',
  '1981-07-10',
);
const ANNUAL = cite(
  '3247(a)',
  '(a) All political committees and candidates, including those committees and candidates filing reports under section 1626 (d) and (e), shall file a report on January 31 of each year which shall be complete as of December 31 of the prior year.',
  '1980-07-11',
);

const STATEWIDE_OFFICES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'state-appellate-judge',
] as const;

type Group = {
  readonly suffix: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly filedWith: FiledWith;
  readonly agencyName: string | null;
};

const GROUPS: readonly Group[] = [
  {
    suffix: 'statewide',
    appliesTo: { levels: ['state'], officeTypeIds: STATEWIDE_OFFICES },
    filedWith: 'state_agency',
    agencyName: DEPARTMENT,
  },
  {
    suffix: 'legislative',
    appliesTo: { levels: ['state'], officeTypeIds: ['state-senate', 'state-house'] },
    filedWith: 'state_agency',
    agencyName: DEPARTMENT,
  },
  {
    // A judge of the court of common pleas files nomination petitions with the Secretary.
    suffix: 'judge',
    appliesTo: { levels: ['county'], officeTypeIds: ['trial-judge'] },
    filedWith: 'state_agency',
    agencyName: DEPARTMENT,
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
  return [
    {
      ...common,
      id: `pa_second_friday_${group.suffix}`,
      name: '2nd Friday Pre-Election Report',
      anchor: 'election',
      electionKinds: ['primary', 'general', 'special'],
      // The second Friday before a Tuesday election.
      dueOffsetDays: -11,
      periodEndOffsetDays: -15,
      calendar: null,
      weekend: 'none',
      citation: group.suffix === 'statewide' ? STATEWIDE_PRE : OTHER_PRE,
    },
    {
      ...common,
      id: `pa_post_election_${group.suffix}`,
      name: '30 Day Post-Election Report',
      anchor: 'election',
      electionKinds: ['primary', 'general'],
      dueOffsetDays: 30,
      periodEndOffsetDays: 20,
      calendar: null,
      weekend: 'none',
      citation: POST,
    },
    {
      ...common,
      id: `pa_post_special_${group.suffix}`,
      name: '30 Day Post-Election Report',
      anchor: 'election',
      electionKinds: ['special'],
      dueOffsetDays: 30,
      periodEndOffsetDays: 10,
      calendar: null,
      weekend: 'none',
      citation: POST,
    },
    {
      ...common,
      id: `pa_annual_${group.suffix}`,
      name: 'Annual Report',
      anchor: 'calendar',
      electionKinds: [],
      dueOffsetDays: null,
      periodEndOffsetDays: null,
      calendar: { month: 1, day: 31, years: 'every' },
      weekend: 'next_business_day',
      citation: ANNUAL,
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    id: 'pa_sixth_tuesday_statewide',
    name: '6th Tuesday Pre-Election Report',
    appliesTo: { levels: ['state'], officeTypeIds: STATEWIDE_OFFICES },
    filedWith: 'state_agency',
    agencyName: DEPARTMENT,
    anchor: 'election',
    electionKinds: ['primary', 'general', 'special'],
    // The sixth Tuesday before a Tuesday election.
    dueOffsetDays: -42,
    periodEndOffsetDays: -50,
    calendar: null,
    weekend: 'none',
    citation: STATEWIDE_PRE,
  },
  ...GROUPS.flatMap(rulesFor),
];
