import type { RulesFixture } from '../../../types.ts';
import { GUBERNATORIAL_YEAR, SOURCE_2026_LIST_BOOK, cases } from './offices.ts';

// The State Election Board's 2026 candidate list book: the filing period and the last day a party's
// candidate may withdraw from the Primary Election, the second business day after the close.
const QUOTE =
  'Filed in the office of the State Election Board April 1-3, 2026 This list is complied as of 5:00 p.m., April 3, 2026 Any candidate lawfully may withdraw until 5:00 p.m., April 7, 2026';

export const fixture: RulesFixture = {
  state: 'OK',
  source: SOURCE_2026_LIST_BOOK,
  contests: [],
  cases: cases(
    2026,
    { date: '2026-06-16', kind: 'primary', party: 'democratic' },
    GUBERNATORIAL_YEAR,
    'withdrawal',
    {
      track: 'party_primary',
      opensOn: '2026-04-01',
      closesOn: '2026-04-03',
      withdrawalDeadline: '2026-04-07',
    },
    QUOTE,
  ),
};
