// Nebraska's campaign-finance reports, Neb. Rev. Stat. § 49-1459 (PIPE-finance-reports). Quotes are
// copied from the section on the Legislature's site. Statements are filed with the Nebraska
// Accountability and Disclosure Commission, whose site the fetcher may not read, so its calendar is
// not compared. The section names days and no weekend rule, so no rule rolls.
//
// The rules cover state offices. Which county and local candidates file their statements with the
// Commission is set by sections not read here, so those offices are left out.
import type { Citation } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const NEB_49_1459 = 'https://nebraskalegislature.gov/laws/statutes.php?statute=49-1459';
// The section as read for the 2026 cycle.
const VALID_FROM = '2026-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: NEB_49_1459, quote, validFrom: VALID_FROM, validTo: null };
}

const POST_ELECTION = cite(
  'Neb. Rev. Stat. § 49-1459(1)(c)',
  '(c) A postelection campaign statement shall be filed not later than the fortieth day following the primary election and the seventieth day following the general election. The closing date for a postelection campaign statement to be filed under this subdivision after the primary election shall be the thirty-fifth day following the election. The closing date for a postelection campaign statement to be filed under this subdivision after the general election shall be December 31 of the year in which the election is held.',
);

const common = {
  appliesTo: { levels: ['state'], officeTypeIds: null },
  weekend: 'none',
  filedWith: 'state_agency',
  agencyName: 'Nebraska Accountability and Disclosure Commission',
  anchor: 'election',
  calendar: null,
} as const;

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...common,
    id: 'ne_first_preelection',
    name: 'First preelection campaign statement',
    electionKinds: ['primary', 'general', 'special'],
    dueOffsetDays: -30,
    periodEndOffsetDays: -35,
    citation: cite(
      'Neb. Rev. Stat. § 49-1459(1)(a)',
      '(a) A first preelection campaign statement shall be filed not later than the thirtieth day before the election. The closing date for a campaign statement filed under this subdivision shall be the thirty-fifth day before the election;',
    ),
  },
  {
    ...common,
    id: 'ne_second_preelection',
    name: 'Second preelection campaign statement',
    electionKinds: ['primary', 'general', 'special'],
    dueOffsetDays: -10,
    periodEndOffsetDays: -15,
    citation: cite(
      'Neb. Rev. Stat. § 49-1459(1)(b)',
      '(b) A second preelection campaign statement shall be filed not later than the tenth day before the election. The closing date for a campaign statement filed under this subdivision shall be the fifteenth day before the election; and',
    ),
  },
  {
    ...common,
    id: 'ne_postelection_primary',
    name: 'Postelection campaign statement',
    electionKinds: ['primary'],
    dueOffsetDays: 40,
    periodEndOffsetDays: 35,
    citation: POST_ELECTION,
  },
  {
    ...common,
    id: 'ne_postelection_general',
    name: 'Postelection campaign statement',
    electionKinds: ['general'],
    dueOffsetDays: 70,
    // Closing December 31 of the election year, not a fixed number of days after the election.
    periodEndOffsetDays: null,
    citation: POST_ELECTION,
  },
];
