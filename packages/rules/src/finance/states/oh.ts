// Ohio's campaign-finance statements (PIPE-finance-reports): R.C. 3517.10(A), filed where
// R.C. 3517.11(A) says: a statewide candidate's campaign committee with the Secretary of State, and
// every other candidate's with the board of elections where the candidate files petitions (a
// legislative or court of appeals candidate may instead file electronically with the Secretary,
// R.C. 3517.106(E)(1)(b)). Quotes are copied from codes.ohio.gov, where section 3517.10 is
// effective September 30, 2025. The Secretary of State's site refused the fetcher, so its
// calendar was not read and the names here are the statute's (R.C. 3517.11(B)(3)). The monthly
// statements of a statewide candidate are due three business days after each month, a weekday
// rule the finance rules do not express, and are not modeled.
import type { Citation } from '../../types.ts';
import type { FiledWith, FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const S_3517_10 = 'https://codes.ohio.gov/ohio-revised-code/section-3517.10';

function cite(division: string, quote: string): Citation {
  return {
    citation: `R.C. 3517.10(A)${division}`,
    sourceUrl: S_3517_10,
    quote,
    validFrom: '2025-09-30',
    validTo: null,
  };
}

const PRE_ELECTION = cite(
  '(1)',
  '(1) The twelfth day before the election to reflect contributions received and expenditures made from the close of business on the last day reflected in the last previously filed statement, if any, to the close of business on the twentieth day before the election;',
);
const POST_ELECTION = cite(
  '(2)',
  '(2) The thirty-eighth day after the election to reflect the contributions received and expenditures made from the close of business on the last day reflected in the last previously filed statement, if any, to the close of business on the seventh day before the filing of the statement;',
);
const ANNUAL = cite(
  '(3)',
  '(3) The last business day of January of every year to reflect the contributions received and expenditures made from the close of business on the last day reflected in the last previously filed statement, if any, to the close of business on the last day of December of the previous year;',
);
const SEMIANNUAL = cite(
  '(4)',
  '(4) The last business day of July of every year to reflect the contributions received and expenditures made from the close of business on the last day reflected in the last previously filed statement, if any, to the close of business on the last day of June of that year.',
);

type Group = {
  readonly suffix: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly filedWith: FiledWith;
  readonly agencyName: string | null;
};

const GROUPS: readonly Group[] = [
  {
    suffix: 'statewide',
    appliesTo: {
      levels: ['state'],
      officeTypeIds: [
        'governor',
        'statewide-executive-other',
        'attorney-general',
        'secretary-of-state',
        'state-treasurer',
        'state-appellate-judge',
      ],
    },
    filedWith: 'state_agency',
    agencyName: 'Ohio Secretary of State',
  },
  {
    suffix: 'district',
    appliesTo: {
      levels: ['state'],
      officeTypeIds: ['state-senate', 'state-house', 'state-education-board'],
    },
    filedWith: 'local_filing_officer',
    agencyName: null,
  },
  {
    suffix: 'local',
    appliesTo: { levels: ['county', 'local'], officeTypeIds: null },
    filedWith: 'local_filing_officer',
    agencyName: null,
  },
];

const KINDS = ['primary', 'general', 'special'] as const;

function rulesFor(group: Group): FinanceReportRule[] {
  const common = {
    appliesTo: group.appliesTo,
    filedWith: group.filedWith,
    agencyName: group.agencyName,
  } as const;
  return [
    {
      ...common,
      id: `oh_pre_election_${group.suffix}`,
      name: 'Pre-election statement',
      anchor: 'election',
      electionKinds: KINDS,
      dueOffsetDays: -12,
      periodEndOffsetDays: -20,
      calendar: null,
      weekend: 'none',
      citation: PRE_ELECTION,
    },
    {
      ...common,
      id: `oh_post_election_${group.suffix}`,
      name: 'Postelection statement',
      anchor: 'election',
      electionKinds: KINDS,
      dueOffsetDays: 38,
      // The seventh day before the thirty-eighth day after the election.
      periodEndOffsetDays: 31,
      calendar: null,
      weekend: 'none',
      citation: POST_ELECTION,
    },
    {
      ...common,
      id: `oh_annual_${group.suffix}`,
      name: 'Annual statement',
      anchor: 'calendar',
      electionKinds: [],
      dueOffsetDays: null,
      periodEndOffsetDays: null,
      // The last business day of January: January 31, moved back off a weekend.
      calendar: { month: 1, day: 31, years: 'every' },
      weekend: 'previous_business_day',
      citation: ANNUAL,
    },
    {
      ...common,
      id: `oh_semiannual_${group.suffix}`,
      name: 'Semiannual statement',
      anchor: 'calendar',
      electionKinds: [],
      dueOffsetDays: null,
      periodEndOffsetDays: null,
      calendar: { month: 7, day: 31, years: 'every' },
      weekend: 'previous_business_day',
      citation: SEMIANNUAL,
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = GROUPS.flatMap(rulesFor);
