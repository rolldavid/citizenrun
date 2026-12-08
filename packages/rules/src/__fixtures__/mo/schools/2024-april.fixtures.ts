// The 2024 general municipal election and its candidate filing days, from the Secretary of
// State's 2024 Missouri Election Calendar (the row of the general municipal election day).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2024 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2024cal',
    retrievedOn: '2026-12-07',
    sha256: 'bf88f889af75a8e062dd4510dd87fda079ce1a1cbff9369ef97bce4be3bf3fa1',
  },
  contests: [
    {
      id: 'mo-2024-april-school-board',
      office: SCHOOL_BOARD,
      year: 2024,
      expect: [{ date: '2024-04-02', kind: 'general', party: null }],
      quote: 'April 2, 2024 General Municipal Election Day',
    },
  ],
  cases: [
    {
      id: 'mo-2024-april-school-board-filing',
      office: SCHOOL_BOARD,
      contest: { date: '2024-04-02', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2023-12-05', closesOn: '2023-12-26' }],
      quote:
        'April 2, 2024 General Municipal Election Day March 6, 2024 December 5, 2023 December 26, 2023 January 23, 2024',
    },
  ],
};
