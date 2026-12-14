// Wyoming's campaign-finance reports (PIPE-finance-reports): W.S. 22-25-106(a)(i) (each candidate's
// statement before an election, and its amendment after), filed where W.S. 22-25-107(a) says.
// Quotes are copied from title 22 on wyoleg.gov. The title states no effective date, so `validFrom`
// is the opening of the earliest filing period the Secretary of State's 2025-2026 election calendar
// publishes for a candidate (the primary statement, from August 4, 2026). The statute states no
// period end; a statement covers what was not reported before it.
import type { Citation } from '../../types.ts';
import type { FiledWith, FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const TITLE_22 = 'https://wyoleg.gov/statutes/compress/title22.pdf';
const SOS = 'Wyoming Secretary of State';

const STATEMENT: Citation = {
  citation: 'W.S. 22-25-106(a)(i)',
  sourceUrl: TITLE_22,
  quote:
    '(i) Every candidate, whether successful or not, shall file an itemized statement of contributions and expenditures at least seven (7) days but not more than fourteen (14) days before any primary, general or special election. Any contribution received or expenditure made after the statement has been filed, through the day of the election, whether a primary, general or special election, shall be filed as an amendment to the statement within ten (10) days after the election;',
  validFrom: '2026-08-04',
  validTo: null,
};

type Group = {
  readonly suffix: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly filedWith: FiledWith;
  readonly agencyName: string | null;
};

// W.S. 22-25-107(a): legislative, district judgeship and statewide candidates with the secretary of
// state; municipal, county, judicial, school and college board candidates with the county clerk.
const GROUPS: readonly Group[] = [
  {
    suffix: 'state',
    appliesTo: { levels: ['state'], officeTypeIds: null },
    filedWith: 'state_agency',
    agencyName: SOS,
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
    anchor: 'election',
    electionKinds: KINDS,
    periodEndOffsetDays: null,
    calendar: null,
    weekend: 'none',
    citation: STATEMENT,
  } as const;
  return [
    {
      ...common,
      id: `wy_statement_${group.suffix}`,
      name: 'Statement of Contributions and Expenditures',
      dueOffsetDays: -7,
    },
    {
      ...common,
      id: `wy_amendment_${group.suffix}`,
      name: 'Amendment to the Statement of Contributions and Expenditures',
      dueOffsetDays: 10,
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = GROUPS.flatMap(rulesFor);
