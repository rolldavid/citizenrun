// Kansas's campaign-finance reports, K.S.A. 25-4148(a) (PIPE-finance-reports). Quotes are copied
// from the section on the Revisor of Statutes' site. Candidates for state office file with the
// Secretary of State and candidates for local office with the county election officer. The Kansas
// Public Disclosure Commission's published due dates keep a January 10 that falls on a weekend, so
// no rule rolls.
//
// The Campaign Finance Act reaches only some city and school offices (first-class cities, the
// Wichita school board, the Kansas City Board of Public Utilities), which office types do not tell
// apart, so the local-office rules cover county offices only.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FiledWith, FinanceReportRule } from '../types.ts';

const KSA_25_4148 = 'https://www.ksrevisor.gov/statutes/chapters/ch25/025_041_0048.html';
// The section was last amended by L. 2026, ch. 75, § 7 (July 1, 2026); the Commission's
// calendars for the 2025 and 2026 cycles show the same schedule.
const VALID_FROM = '2025-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: KSA_25_4148, quote, validFrom: VALID_FROM, validTo: null };
}

const PRE_PRIMARY = cite(
  'K.S.A. 25-4148(a)(1)',
  '(1) The eighth day preceding the primary election, which report shall be for the period beginning on January 1 of the election year for the office the candidate is seeking and ending 12 days before the primary election, inclusive;',
);
const PRE_GENERAL = cite(
  'K.S.A. 25-4148(a)(2)',
  '(2) the eighth day preceding a general election, which report shall be for the period beginning 11 days before the primary election and ending 12 days before the general election, inclusive;',
);
const JANUARY = cite(
  'K.S.A. 25-4148(a)(3), (4)',
  '(3) January 10 of the year after an election year, which report shall be for the period beginning 11 days before the general election and ending on December 31, inclusive; (4) for any calendar year when no election is held, a report shall be filed on the next January 10 for the preceding calendar year; and',
);

type Filer = {
  readonly suffix: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly filedWith: FiledWith;
  readonly agencyName: string;
};

const FILERS: readonly Filer[] = [
  {
    suffix: '',
    appliesTo: { levels: ['state'], officeTypeIds: null },
    filedWith: 'state_agency',
    agencyName: 'Kansas Secretary of State',
  },
  {
    suffix: '_county',
    appliesTo: { levels: ['county'], officeTypeIds: null },
    filedWith: 'local_filing_officer',
    agencyName: 'County election officer',
  },
];

function rulesFor(filer: Filer): FinanceReportRule[] {
  const common = {
    appliesTo: filer.appliesTo,
    weekend: 'none',
    filedWith: filer.filedWith,
    agencyName: filer.agencyName,
  } as const;
  return [
    {
      ...common,
      id: `ks_pre_primary${filer.suffix}`,
      name: 'Pre-primary report',
      anchor: 'election',
      electionKinds: ['primary'],
      dueOffsetDays: -8,
      periodEndOffsetDays: -12,
      calendar: null,
      citation: PRE_PRIMARY,
    },
    {
      ...common,
      id: `ks_pre_general${filer.suffix}`,
      name: 'Pre-general report',
      anchor: 'election',
      electionKinds: ['general'],
      dueOffsetDays: -8,
      periodEndOffsetDays: -12,
      calendar: null,
      citation: PRE_GENERAL,
    },
    {
      ...common,
      id: `ks_january${filer.suffix}`,
      name: 'January report',
      anchor: 'calendar',
      electionKinds: [],
      dueOffsetDays: null,
      // Through December 31 of the year before.
      periodEndOffsetDays: -10,
      calendar: { month: 1, day: 10, years: 'every' },
      citation: JANUARY,
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = FILERS.flatMap(rulesFor);
