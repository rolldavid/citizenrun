// South Dakota's campaign-finance reports (PIPE-finance-reports): SDCL 12-27-22 (who files which
// statement: statewide and legislative candidates file a pre-primary and a pre-general statement)
// and SDCL 12-27-21.1 (when), filed with the Secretary of State. Quotes are copied from
// sdlegislature.gov. The page states no effective date, so `validFrom` is the opening of the
// earliest filing period the Secretary of State's report deadlines page publishes (the 2025
// year-end statement, January 1, 2025). The year-end statement is due on the last Friday in
// January, a weekday rule the finance rules do not express, and a county candidate files only in
// a county of more than 10,000 people; neither is modeled here.
import type { Citation } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const S_21_1 = 'https://sdlegislature.gov/api/Statutes/12-27-21.1.html';

function cite(clause: string, quote: string): Citation {
  return {
    citation: `SDCL 12-27-21.1${clause}`,
    sourceUrl: S_21_1,
    quote,
    validFrom: '2025-01-01',
    validTo: null,
  };
}

const common = {
  appliesTo: { levels: ['state'], officeTypeIds: null },
  filedWith: 'state_agency',
  agencyName: 'South Dakota Secretary of State',
  anchor: 'election',
  dueOffsetDays: -15,
  periodEndOffsetDays: -20,
  calendar: null,
  weekend: 'none',
} as const;

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...common,
    id: 'sd_pre_primary',
    name: 'Pre-Primary',
    electionKinds: ['primary'],
    citation: cite(
      '(1)',
      '(1) Pre-primary report: fifteen days prior to the primary election, for the reporting period commencing with the last report submitted up through and including twenty days prior to the election date;',
    ),
  },
  {
    ...common,
    id: 'sd_pre_general',
    name: 'Pre-General',
    electionKinds: ['general'],
    citation: cite(
      '(2)',
      '(2) Pre-general report: fifteen days prior to the general election, for the reporting period commencing with the last report submitted up through and including twenty days prior to the election date;',
    ),
  },
];
