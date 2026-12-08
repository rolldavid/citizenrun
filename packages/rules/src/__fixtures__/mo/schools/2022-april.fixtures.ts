// The 2022 general municipal election and its candidate filing days, from the Secretary of
// State's 2022 Missouri Election Calendar (the row of the general municipal election day).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2022 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2022cal',
    retrievedOn: '2026-12-07',
    sha256: 'f418dd19ce279118ab47f825eba63ce62543d673a389aee3070d71e117a1bc9f',
  },
  contests: [
    {
      id: 'mo-2022-april-school-board',
      office: SCHOOL_BOARD,
      year: 2022,
      expect: [{ date: '2022-04-05', kind: 'general', party: null }],
      quote: 'April 5, 2022 General Municipal Election Day',
    },
  ],
  cases: [
    {
      id: 'mo-2022-april-school-board-filing',
      office: SCHOOL_BOARD,
      contest: { date: '2022-04-05', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2021-12-07', closesOn: '2021-12-28' }],
      quote:
        'April 5, 2022 General Municipal Election Day March 9, 2022 December 7, 2021 December 28, 2021 January 25, 2022',
    },
  ],
};
