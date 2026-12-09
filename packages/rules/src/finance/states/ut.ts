// Utah's campaign-finance reports (PIPE-finance-reports): Utah Code §§ 20A-11-203 and 20A-11-204
// for state office candidates and §§ 20A-11-302 and 20A-11-303 for legislative office candidates,
// filed with the Lieutenant Governor. Quotes are copied from the chapter's text on le.utah.gov.
// Each interim report is complete as of five calendar days before it is due (§§ 20A-11-204(5)(a),
// 20A-11-303(5)(a)). The chapter states no effective date, so `validFrom` is the opening of the
// earliest filing period the Lieutenant Governor's 2026 disclosure dates publish (January 1,
// 2026). The convention reports are dated from a party convention, which is not an election, and
// county and municipal candidates report under other titles; neither is modeled here.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const CHAPTER_11 = 'https://le.utah.gov/xcode/Title20A/Chapter11/C20A-11_1800010118000101.pdf';

function cite(section: string, quote: string): Citation {
  return {
    citation: `Utah Code § ${section}`,
    sourceUrl: CHAPTER_11,
    quote,
    validFrom: '2026-01-01',
    validTo: null,
  };
}

type Group = {
  readonly suffix: string;
  readonly interim: string; // the interim-report section
  readonly summary: Citation;
  readonly appliesTo: FinanceAppliesTo;
};

const GROUPS: readonly Group[] = [
  {
    suffix: 'state_office',
    interim: '20A-11-204',
    summary: cite(
      '20A-11-203(1)(a)',
      '(a) Each state office candidate shall file a summary report by January 10 of the year after the regular general election year.',
    ),
    appliesTo: {
      levels: ['state'],
      officeTypeIds: [
        'governor',
        'statewide-executive-other',
        'attorney-general',
        'state-treasurer',
      ],
    },
  },
  {
    suffix: 'legislative',
    interim: '20A-11-303',
    summary: cite(
      '20A-11-302(1)(a)',
      '(a) Each legislative office candidate shall file a summary report by January 10 of the year after the regular general election year.',
    ),
    appliesTo: { levels: ['state'], officeTypeIds: ['state-senate', 'state-house'] },
  },
];

function rulesFor(group: Group): FinanceReportRule[] {
  const common = {
    appliesTo: group.appliesTo,
    filedWith: 'state_agency',
    agencyName: 'Utah Lieutenant Governor',
    weekend: 'none',
  } as const;
  return [
    {
      ...common,
      id: `ut_primary_${group.suffix}`,
      name: 'Primary Report',
      anchor: 'election',
      electionKinds: ['primary'],
      dueOffsetDays: -7,
      periodEndOffsetDays: -12,
      calendar: null,
      citation: cite(
        `${group.interim}(2)(b)`,
        '(b) seven calendar days before the regular primary election date;',
      ),
    },
    {
      ...common,
      id: `ut_september_30_${group.suffix}`,
      name: 'September 30th Report',
      anchor: 'calendar',
      electionKinds: [],
      dueOffsetDays: null,
      periodEndOffsetDays: -5,
      calendar: { month: 9, day: 30, years: 'even' },
      citation: cite(`${group.interim}(2)(c)`, '(c) September 30; and'),
    },
    {
      ...common,
      id: `ut_general_${group.suffix}`,
      name: 'General Report',
      anchor: 'election',
      electionKinds: ['general'],
      dueOffsetDays: -7,
      periodEndOffsetDays: -12,
      calendar: null,
      citation: cite(
        `${group.interim}(2)(d)`,
        '(d) seven calendar days before the regular general election date.',
      ),
    },
    {
      ...common,
      id: `ut_year_end_${group.suffix}`,
      name: 'Year End Report',
      anchor: 'calendar',
      electionKinds: [],
      dueOffsetDays: null,
      // As of December 31 of the election year.
      periodEndOffsetDays: null,
      calendar: { month: 1, day: 10, years: 'odd' },
      citation: group.summary,
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = GROUPS.flatMap(rulesFor);
