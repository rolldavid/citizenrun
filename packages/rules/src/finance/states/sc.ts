// South Carolina's campaign-finance reports (PIPE-finance-reports): S.C. Code § 8-13-1308, filed
// with the appropriate supervisory office of § 8-13-1300(2): the State Ethics Commission, except
// that a candidate for the State Senate files with the Senate Ethics Committee and a candidate for
// the House of Representatives with the House Ethics Committee. Quotes are copied from chapter 13
// of title 8 on scstatehouse.gov; the text is in force from May 29, 2008 (2008 Act No. 245). No
// runoff takes a report of its own (§ 8-13-1308(D)(3)).
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const CHAPTER_13 = 'https://www.scstatehouse.gov/code/t08c013.php';

function cite(subsection: string, quote: string): Citation {
  return {
    citation: `S.C. Code § 8-13-1308${subsection}`,
    sourceUrl: CHAPTER_13,
    quote,
    validFrom: '2008-05-29',
    validTo: null,
  };
}

const QUARTERLY = cite(
  '(B)',
  '(B) Following the filing of an initial certified campaign report, additional certified campaign reports must be filed within ten days following the end of each calendar quarter in which contributions are received or expenditures are made, whether before or after an election until the campaign account undergoes final disbursement pursuant to the provisions of Section 8-13-1370.',
);
const PRE_ELECTION = cite(
  '(D)(1)',
  '(D)(1) At least fifteen days before an election, a certified campaign report must be filed showing contributions of more than one hundred dollars and expenditures to or by the candidate or committee for the period ending twenty days before the election.',
);
const COMBINED = cite(
  '(E)',
  '(E) Notwithstanding the provisions of subsections (B) and (D), if a pre-election campaign report provided for in subsection (D) is required to be filed within thirty days of the end of the prior quarter, a candidate or committee must combine the quarterly report provided for in subsection (B) and the pre-election report and file the combined report subject to the provisions of subsection (D) no later than fifteen days before the election.',
);

type Group = {
  readonly suffix: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly agencyName: string;
};

const COMMISSION = 'South Carolina State Ethics Commission';

const GROUPS: readonly Group[] = [
  {
    suffix: 'state',
    appliesTo: {
      levels: ['state'],
      officeTypeIds: [
        'governor',
        'statewide-executive-other',
        'attorney-general',
        'secretary-of-state',
        'state-treasurer',
      ],
    },
    agencyName: COMMISSION,
  },
  {
    suffix: 'local',
    appliesTo: { levels: ['county', 'local'], officeTypeIds: null },
    agencyName: COMMISSION,
  },
  {
    suffix: 'senate',
    appliesTo: { levels: ['state'], officeTypeIds: ['state-senate'] },
    agencyName: 'South Carolina Senate Ethics Committee',
  },
  {
    suffix: 'house',
    appliesTo: { levels: ['state'], officeTypeIds: ['state-house'] },
    agencyName: 'South Carolina House of Representatives Ethics Committee',
  },
];

function rulesFor(group: Group): FinanceReportRule[] {
  const common = {
    appliesTo: group.appliesTo,
    filedWith: 'state_agency',
    agencyName: group.agencyName,
    weekend: 'none',
  } as const;
  const preElectionId = `sc_pre_election_${group.suffix}`;
  const quarter = (n: number, month: number): FinanceReportRule => ({
    ...common,
    id: `sc_quarter_${String(n)}_${group.suffix}`,
    name: `Quarter ${String(n)} Campaign Disclosure`,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: { month, day: 10, years: 'every' },
    citation: QUARTERLY,
    // Combined with a pre-election report due within thirty days of the quarter's end.
    waivedBy: {
      ruleIds: [preElectionId],
      fromDayAfterPeriodEnd: 1,
      toDayAfterPeriodEnd: 30,
      citation: COMBINED,
    },
  });
  return [
    quarter(1, 4),
    quarter(2, 7),
    quarter(3, 10),
    quarter(4, 1),
    {
      ...common,
      id: preElectionId,
      name: 'Pre-Election Campaign Disclosure',
      anchor: 'election',
      electionKinds: ['primary', 'general', 'special'],
      dueOffsetDays: -15,
      periodEndOffsetDays: -20,
      calendar: null,
      citation: PRE_ELECTION,
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = GROUPS.flatMap(rulesFor);
