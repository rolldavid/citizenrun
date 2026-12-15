import type { RulesFixture } from '../../../types.ts';
import { GUBERNATORIAL_YEAR, SOURCE_2026, cases, contestsOf, cycle } from './offices.ts';

// The State Election Board's 2026 Candidate Filing Archives page: the filing period of 1 to 3 April
// (the first Wednesday of April and the Friday after it) and the year's three elections. The page
// states no hour, so the case gives none.
const QUOTE_DATES =
  'Primary Election: Tuesday, June 16, 2026 - Runoff Primary Election: Tuesday, August 25, 2026 - General Election: Tuesday, November 3, 2026 -';
const QUOTE_FILING =
  '2026 Federal, State, County, and Judicial Candidate Filing Candidate filing was held April 1 - 3, 2026.';

export const fixture: RulesFixture = {
  state: 'OK',
  source: SOURCE_2026,
  contests: contestsOf(
    2026,
    GUBERNATORIAL_YEAR,
    cycle('2026-06-16', '2026-08-25', '2026-11-03'),
    QUOTE_DATES,
  ),
  cases: cases(
    2026,
    { date: '2026-06-16', kind: 'primary', party: 'libertarian' },
    GUBERNATORIAL_YEAR,
    'declaration',
    { track: 'party_primary', opensOn: '2026-04-01', closesOn: '2026-04-03' },
    QUOTE_FILING,
  ),
};
