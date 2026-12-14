// Rhode Island's campaign-finance reports (PIPE-finance-reports): R.I. Gen. Laws § 17-25-11,
// filed with the Board of Elections. Quotes are copied from webserver.rilegislature.gov; the text
// is in force from January 1, 2024 (P.L. 2023, ch. 357 and ch. 377). The Board's own site refused
// the fetcher, so its calendar was not read and the agency's names for the reports are not known;
// the names here are the statute's. The ninety-day reports run from the day each candidate became
// one (§ 17-25-11(a)(1)), a date no rule can know, and are not modeled; a special election's own
// primary schedule (the proviso of (a)(2)) is not modeled either. The pre-election reports are
// owed in a contested election.
import type { Citation } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const S_17_25_11 = 'https://webserver.rilegislature.gov/Statutes/TITLE17/17-25/17-25-11.htm';

function cite(clause: string, quote: string): Citation {
  return {
    citation: `R.I. Gen. Laws § 17-25-11(a)${clause}`,
    sourceUrl: S_17_25_11,
    quote,
    validFrom: '2024-01-01',
    validTo: null,
  };
}

const PRE_ELECTION = cite(
  '(2)',
  '(2) In a contested election, on the twenty-eighth (28th) and seventh (7th) days next preceding the day of the primary, general, or special election; provided, that in the case of a primary election for a special election where the twenty-eighth (28th) day next preceding the day of the primary election occurs prior to the first day for filing declarations of candidacy pursuant to § 17-14-1, the reports shall be due on the fourteenth (14th) and seventh (7th) days next preceding the day of the primary election for the special election; and',
);
const FINAL = cite(
  '(3)',
  '(3) A final report on the twenty-eighth (28th) day following the election.',
);

const common = {
  appliesTo: { levels: ['state', 'local'], officeTypeIds: null },
  filedWith: 'state_agency',
  agencyName: 'Rhode Island Board of Elections',
  anchor: 'election',
  electionKinds: ['primary', 'general'],
  periodEndOffsetDays: null,
  calendar: null,
  weekend: 'none',
} as const;

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...common,
    id: 'ri_pre_election_28_day',
    name: 'Report on the 28th day before the election',
    dueOffsetDays: -28,
    citation: PRE_ELECTION,
  },
  {
    ...common,
    id: 'ri_pre_election_7_day',
    name: 'Report on the 7th day before the election',
    dueOffsetDays: -7,
    citation: PRE_ELECTION,
  },
  {
    ...common,
    id: 'ri_final_report',
    name: 'Final report on the 28th day after the election',
    dueOffsetDays: 28,
    citation: FINAL,
  },
];
