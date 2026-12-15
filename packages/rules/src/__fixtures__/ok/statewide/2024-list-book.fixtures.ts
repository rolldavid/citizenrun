import type { RulesFixture } from '../../../types.ts';
import { PRESIDENTIAL_YEAR, SOURCE_2024_LIST_BOOK, cases } from './offices.ts';

// The State Election Board's 2024 candidate list book: the filing period and the last day a party's
// candidate may withdraw from the Primary Election, the second business day after the close.
const QUOTE =
  'Filed in the office of the State Election Board April 3 – 5, 2024 This list is compiled as of 5:00 P.M., April 5, 2024 Any candidate lawfully may withdraw until 5:00 P.M., April 9, 2024';

export const fixture: RulesFixture = {
  state: 'OK',
  source: SOURCE_2024_LIST_BOOK,
  contests: [],
  cases: cases(
    2024,
    { date: '2024-06-18', kind: 'primary', party: 'republican' },
    PRESIDENTIAL_YEAR,
    'withdrawal',
    {
      track: 'party_primary',
      opensOn: '2024-04-03',
      closesOn: '2024-04-05',
      withdrawalDeadline: '2024-04-09',
    },
    QUOTE,
  ),
};
