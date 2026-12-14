// Washington's campaign-finance reports (PIPE-finance-reports), RCW 29B.25.090 (recodified from RCW
// 42.17A.235 effective January 1, 2026). Every candidate files with the Public Disclosure
// Commission, a county or local candidate included (RCW 29B.25.010 leaves out precinct committee
// officers, federal offices and political subdivisions that do not encompass a whole county and
// have fewer than 5,000 registered voters, which an office type does not tell apart). The 21-day
// and 7-day reports count from a Tuesday election and so fall on a Tuesday: no rule moves.
//
// Not computed, recorded in the fixture: the report "on the 10th day of the first full month after
// the election" (RCW 29B.25.090(2)(b)), a day of a month the rule shape has no offset for, and the
// monthly reports of RCW 29B.25.090(3)(a), due only after activity over $200.
import type { Citation } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const RCW_29B_25_090 = 'https://app.leg.wa.gov/RCW/default.aspx?cite=29B.25.090';

// 2024 c 164 § 304: recodified as RCW 29B.25.090 "effective January 1, 2026".
const RECODIFIED = '2026-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: RCW_29B_25_090, quote, validFrom: RECODIFIED, validTo: null };
}

const PRE_ELECTION = cite(
  'RCW 29B.25.090(2)(a), (4)',
  '(a) On the 21st day and the seventh day immediately preceding the date on which the election is held; and\n(4) The report filed 21 days before the election shall report all contributions received and expenditures made as of the end of one business day before the date of the report. The report filed seven days before the election shall report all contributions received and expenditures made as of the end of one business day before the date of the report.',
);

const common = {
  appliesTo: { levels: ['state', 'county', 'local'], officeTypeIds: null },
  weekend: 'none',
  filedWith: 'state_agency',
  agencyName: 'Washington Public Disclosure Commission',
  anchor: 'election',
  electionKinds: ['primary', 'general', 'special'],
  calendar: null,
  citation: PRE_ELECTION,
} as const;

// Each period ends one business day before the report: the Monday before a Tuesday report.
export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...common,
    id: 'wa_21_day_pre_election',
    name: '21-day pre-election C-4',
    dueOffsetDays: -21,
    periodEndOffsetDays: -22,
  },
  {
    ...common,
    id: 'wa_7_day_pre_election',
    name: '7-day pre-election C-4',
    dueOffsetDays: -7,
    periodEndOffsetDays: -8,
  },
];
