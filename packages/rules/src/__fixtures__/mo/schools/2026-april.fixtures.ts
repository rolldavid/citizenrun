// The 2026 general municipal election and its candidate filing days, from the Secretary of
// State's 2026 Missouri Election Calendar (the row of the general municipal election day).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2026 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/',
    retrievedOn: '2026-12-07',
    sha256: 'f6567657bc9bf58d80eca727d9c2eefce6d095599a34a2b1d2b112f8eb8fbf4b',
  },
  contests: [
    {
      id: 'mo-2026-april-school-board',
      office: SCHOOL_BOARD,
      year: 2026,
      expect: [{ date: '2026-04-07', kind: 'general', party: null }],
      quote: 'April 7, 2026 General Municipal Election Day',
    },
  ],
  cases: [
    {
      id: 'mo-2026-april-school-board-filing',
      office: SCHOOL_BOARD,
      contest: { date: '2026-04-07', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2025-12-09', closesOn: '2025-12-30' }],
      quote:
        'April 7, 2026 General Municipal Election Day March 11, 2026 December 9, 2025 December 30, 2025 January 27, 2026',
    },
  ],
};
