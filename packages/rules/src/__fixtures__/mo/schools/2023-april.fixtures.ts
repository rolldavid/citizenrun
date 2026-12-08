// The 2023 general municipal election and its candidate filing days, from the Secretary of
// State's 2023 Missouri Election Calendar (the row of the general municipal election day).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2023 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2023cal',
    retrievedOn: '2026-12-07',
    sha256: '57e77c026aca1e23304f2b9401d1a8e8138ffbd3fc287cb44a908a9f643e27da',
  },
  contests: [
    {
      id: 'mo-2023-april-school-board',
      office: SCHOOL_BOARD,
      year: 2023,
      expect: [{ date: '2023-04-04', kind: 'general', party: null }],
      quote: 'April 4, 2023 General Municipal Election Day',
    },
  ],
  cases: [
    {
      id: 'mo-2023-april-school-board-filing',
      office: SCHOOL_BOARD,
      contest: { date: '2023-04-04', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2022-12-06', closesOn: '2022-12-27' }],
      quote:
        'April 4, 2023 General Municipal Election Day March 8, 2023 December 6, 2022 December 27, 2022 January 24, 2023',
    },
  ],
};
