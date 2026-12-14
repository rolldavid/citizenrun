// New Hampshire's campaign-finance reports, RSA 664:6, I, which RSA 664:7 applies to candidates for
// governor, councilor, state senator, state representative and county officer (PIPE-finance-reports).
// Quotes are copied from the sections on the General Court's site. Statements are filed with the
// Secretary of State, whose calendar could not be read. Each date is a Wednesday counted from a
// Tuesday election, so no rule rolls. A statement covers through the Sunday before it is due.
//
// Left out: (a) and (b), the first Wednesday in June after the state general election and the first
// Wednesday in December a year after it, which a fixed day cannot state; (c), (d) and (g), "Wednesday
// 12 weeks before" and "Wednesday 3 weeks before" an election, which read as either of two
// Wednesdays and need the Secretary of State's calendar to settle.
import type { Citation } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const RSA_664_6 = 'https://gc.nh.gov/rsa/html/LXIII/664/664-6.htm';
// RSA 664:6 as amended by 2026, 184:1, 2, eff. Aug. 18, 2026.
const VALID_FROM = '2026-08-18';

const SCHEDULE =
  '(a) First Wednesday in June after the state general election; (b) First Wednesday in December one year after the state general election; (c) Wednesday 12 weeks before primary election; (d) Wednesday 3 weeks before primary election; (e) Wednesday before primary election; (f) Second Wednesday after the primary election; (g) Wednesday 3 weeks before general election; (h) Wednesday before general election; (i) Fourth Wednesday after the general election.';

function cite(paragraph: string): Citation {
  return {
    citation: `RSA 664:6, I(${paragraph})`,
    sourceUrl: RSA_664_6,
    quote: SCHEDULE,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

const common = {
  appliesTo: {
    levels: ['state', 'county'],
    officeTypeIds: [
      'governor',
      'statewide-executive-other',
      'state-senate',
      'state-house',
      'county-commission',
      'sheriff',
      'district-attorney',
      'county-treasurer',
      'county-row-other',
    ],
  },
  weekend: 'none',
  filedWith: 'state_agency',
  agencyName: 'New Hampshire Secretary of State',
  anchor: 'election',
  calendar: null,
} as const;

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...common,
    id: 'nh_wednesday_before_primary',
    name: 'Statement due the Wednesday before the primary',
    electionKinds: ['primary'],
    dueOffsetDays: -6,
    periodEndOffsetDays: -9,
    citation: cite('e'),
  },
  {
    ...common,
    id: 'nh_second_wednesday_after_primary',
    name: 'Statement due the second Wednesday after the primary',
    electionKinds: ['primary'],
    dueOffsetDays: 8,
    periodEndOffsetDays: 5,
    citation: cite('f'),
  },
  {
    ...common,
    id: 'nh_wednesday_before_general',
    name: 'Statement due the Wednesday before the general election',
    electionKinds: ['general'],
    dueOffsetDays: -6,
    periodEndOffsetDays: -9,
    citation: cite('h'),
  },
  {
    ...common,
    id: 'nh_fourth_wednesday_after_general',
    name: 'Statement due the fourth Wednesday after the general election',
    electionKinds: ['general'],
    dueOffsetDays: 22,
    // Through "the Tuesday before the statement is due", which the section does not count.
    periodEndOffsetDays: null,
    citation: cite('i'),
  },
];
