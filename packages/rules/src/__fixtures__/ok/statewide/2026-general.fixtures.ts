import type { RulesFixture } from '../../../types.ts';
import { GUBERNATORIAL_YEAR, SOURCE_2026, cases } from './offices.ts';

// The State Election Board's 2026 Candidate Filing Archives page: every candidate, an independent
// as well as a party's, files in the period of 1 to 3 April.
const QUOTE_FILING =
  '2026 Federal, State, County, and Judicial Candidate Filing Candidate filing was held April 1 - 3, 2026.';

export const fixture: RulesFixture = {
  state: 'OK',
  source: SOURCE_2026,
  contests: [],
  cases: cases(
    2026,
    { date: '2026-11-03', kind: 'general', party: null },
    GUBERNATORIAL_YEAR,
    'independent',
    { track: 'independent', opensOn: '2026-04-01', closesOn: '2026-04-03', petitionDue: null },
    QUOTE_FILING,
  ),
};
