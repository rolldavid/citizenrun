// The 2027 general municipal election and its candidate filing days, from the Secretary of
// State's 2027 Missouri Election Calendar (the row of the general municipal election day).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2027 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2027cal',
    retrievedOn: '2026-12-07',
    sha256: 'bae668d250eb32083245d050625dd7ef4fa0c915a1b86c830f74a245a0b56688',
  },
  contests: [
    {
      id: 'mo-2027-april-school-board',
      office: SCHOOL_BOARD,
      year: 2027,
      expect: [{ date: '2027-04-06', kind: 'general', party: null }],
      quote: 'April 6, 2027 General Municipal Election Day',
    },
  ],
  cases: [
    {
      id: 'mo-2027-april-school-board-filing',
      office: SCHOOL_BOARD,
      contest: { date: '2027-04-06', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2026-12-15', closesOn: '2027-01-05' }],
      quote:
        'April 6, 2027 General Municipal Election Day March 10, 2027 December 15, 2026 January 5, 2027 January 26, 2027',
    },
  ],
};
