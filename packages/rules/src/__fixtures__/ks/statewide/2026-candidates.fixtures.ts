import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2026_CANDIDATES, YEAR_2026, cases } from './offices.ts';

// The Secretary of State's Candidate Information page: the 2026 deadlines, noon on Monday, 1 June
// for the primary and noon on Monday, 3 August for independents. The primary of 4 August and the
// general of 3 November are the dates of the release of 1 September 2026 (2026-canvass).
export const fixture: RulesFixture = {
  state: 'KS',
  source: SOURCE_2026_CANDIDATES,
  contests: [],
  cases: [
    ...cases(
      2026,
      { date: '2026-08-04', kind: 'primary', party: 'democratic' },
      YEAR_2026,
      'declaration',
      { track: 'party_primary', closesOn: '2026-06-01', closesTime: '12:00' },
      'Primary Election: 12:00 p.m. Monday, June 1, 2026',
    ),
    ...cases(
      2026,
      { date: '2026-11-03', kind: 'general', party: null },
      YEAR_2026,
      'independent',
      { track: 'independent', closesOn: '2026-08-03', closesTime: '12:00' },
      'Independent Nominations: 12:00 p.m. Monday, August 3, 2026',
    ),
  ],
};
