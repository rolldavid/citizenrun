// North Dakota's campaign-finance statements (PIPE-finance-reports): N.D.C.C. § 16.1-08.1-02.3,
// filed with the secretary of state, or by a county candidate with the county auditor
// (subsection 6). Quotes are copied from chapter 16.1-08.1 on ndlegis.gov. The chapter states no
// effective date, so `validFrom` is the opening of the earliest filing period the Secretary of
// State's reporting due dates publish (the 2025 year-end statement, January 1, 2025). A statement
// due "prior to the thirty-first day before" an election is due on the thirty-second day before
// it. City and school district candidates file with their auditor or business manager, but small
// cities and school districts are exempt (subsection 5), so local offices are not modeled.
import type { Citation } from '../../types.ts';
import type { FiledWith, FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const CHAPTER = 'https://ndlegis.gov/cencode/t16-1c08-1.pdf';

function cite(subsection: string, quote: string): Citation {
  return {
    citation: `N.D.C.C. § 16.1-08.1-02.3(${subsection})`,
    sourceUrl: CHAPTER,
    quote,
    validFrom: '2025-01-01',
    validTo: null,
  };
}

const PRE_ELECTION = cite(
  '1',
  '1. Prior to the thirty-first day before a primary, general, or special election, a candidate or candidate committee formed on behalf of the candidate, a multicandidate political committee, or a political party other than a statewide political party soliciting or accepting contributions shall file a campaign disclosure statement that includes all contributions received from January first through the fortieth day before the election.',
);
const YEAR_END = cite(
  '3',
  '3. Prior to February first, a candidate or candidate committee, a multicandidate political committee, or a nonstatewide political party soliciting or accepting contributions shall file a campaign disclosure statement that includes all contributions received and expenditures, by expenditure category, made from January first through December thirty-first of the previous year.',
);

type Group = {
  readonly suffix: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly filedWith: FiledWith;
  readonly agencyName: string | null;
};

const GROUPS: readonly Group[] = [
  {
    suffix: 'state',
    appliesTo: { levels: ['state'], officeTypeIds: null },
    filedWith: 'state_agency',
    agencyName: 'North Dakota Secretary of State',
  },
  {
    suffix: 'county',
    appliesTo: { levels: ['county'], officeTypeIds: null },
    filedWith: 'local_filing_officer',
    agencyName: null,
  },
];

function rulesFor(group: Group): FinanceReportRule[] {
  const common = {
    appliesTo: group.appliesTo,
    filedWith: group.filedWith,
    agencyName: group.agencyName,
    weekend: 'none',
  } as const;
  const pre = (
    id: string,
    name: string,
    kind: 'primary' | 'general' | 'special',
  ): FinanceReportRule => ({
    ...common,
    id: `nd_${id}_${group.suffix}`,
    name,
    anchor: 'election',
    electionKinds: [kind],
    dueOffsetDays: -32,
    periodEndOffsetDays: -40,
    calendar: null,
    citation: PRE_ELECTION,
  });
  return [
    pre('pre_primary', 'Pre-Primary', 'primary'),
    pre('pre_general', 'Pre-General', 'general'),
    pre('pre_special', 'Pre-Election', 'special'),
    {
      ...common,
      id: `nd_year_end_${group.suffix}`,
      name: 'Year-End Statement',
      anchor: 'calendar',
      electionKinds: [],
      dueOffsetDays: null,
      periodEndOffsetDays: null,
      calendar: { month: 1, day: 31, years: 'every' },
      citation: YEAR_END,
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = GROUPS.flatMap(rulesFor);
