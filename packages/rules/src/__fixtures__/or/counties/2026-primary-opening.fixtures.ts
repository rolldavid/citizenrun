// The opening of the declaration period for the May 19, 2026 primary, as the Secretary of State's 2025
// calendar publishes it: the 250th day before the primary (ORS 249.037). No date moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2025 } from './calendars.ts';
import { ASSESSOR, COMMISSION } from './offices.ts';

const QUOTE =
  'September 11, 2025 First day for major party or nonpartisan candidate to file declaration of candidacy or nominating petition. Includes precinct committeeperson. 249.037 -250 Primary';

export const fixture: RulesFixture = {
  state: 'OR',
  source: CALENDAR_2025,
  contests: [],
  cases: [
    {
      id: 'or-2026-opening-board-of-commissioners',
      office: COMMISSION,
      contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: '2025-09-11' }],
      quote: QUOTE,
    },
    {
      id: 'or-2026-opening-county-assessor',
      office: ASSESSOR,
      contest: { date: '2026-05-19', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2025-09-11' }],
      quote: QUOTE,
    },
  ],
};
