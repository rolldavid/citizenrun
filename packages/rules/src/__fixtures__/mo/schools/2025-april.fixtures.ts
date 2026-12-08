// The 2025 general municipal election and its candidate filing days, from the Secretary of
// State's 2025 Missouri Election Calendar (the row of the general municipal election day).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2025 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2025cal',
    retrievedOn: '2026-12-07',
    sha256: '5e155c71cf23432a72273fa8c1549da208c780a2b1c4ecacee58ee2959ab6c0e',
  },
  contests: [
    {
      id: 'mo-2025-april-school-board',
      office: SCHOOL_BOARD,
      year: 2025,
      expect: [{ date: '2025-04-08', kind: 'general', party: null }],
      quote: 'April 8, 2025 General Municipal Election Day',
    },
  ],
  cases: [
    {
      id: 'mo-2025-april-school-board-filing',
      office: SCHOOL_BOARD,
      contest: { date: '2025-04-08', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2024-12-10', closesOn: '2024-12-31' }],
      quote:
        'April 8, 2025 General Municipal Election Day March 12, 2025 December 10, 2024 December 31, 2024 January 28, 2025',
    },
  ],
};
