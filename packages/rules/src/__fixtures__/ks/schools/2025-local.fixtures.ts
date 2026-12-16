// The 2025 city and school elections in Sedgwick County, from the Sedgwick County Election Office's
// calendar of important dates (a Wayback Machine copy of its own page, capture 20250404035510,
// D-955: the page now carries the current year's dates). June 1, 2025 was a Sunday, so the filing
// deadline moved to Monday, June 2 (K.S.A. 25-21a03(b)).
import type { RulesFixture } from '../../../types.ts';
import { BOARD_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title:
      'Sedgwick County Election Office: Calendar of Important Dates, 2025 (web.archive.org capture 20250404035510)',
    url: 'https://www.sedgwickcounty.org/elections/election-office-calendar-of-important-dates/',
    retrievedOn: '2026-12-14',
    sha256: '2b6e2c270c8fa4320c95d665943a2310ea829fd151a57c8ef3754a9dcd4eee3b',
  },
  contests: [
    {
      id: 'ks-2025-board-contests',
      office: BOARD_MEMBER,
      year: 2025,
      expect: [
        { date: '2025-08-05', kind: 'primary', party: null },
        { date: '2025-11-04', kind: 'general', party: null },
      ],
      quote:
        'Tuesday, Aug. 5 | 2025 Primary Election! Polls are open from 7:00am - 7:00pm … Tuesday, Nov. 4 | 2025 General Election! Polls are open from 7:00am - 7:00pm',
    },
  ],
  cases: [
    {
      id: 'ks-2025-board',
      office: BOARD_MEMBER,
      contest: { date: '2025-08-05', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2025-06-02', closesTime: '12:00' }],
      quote: 'Monday, June 2 | 2025 Candidate Filing Deadline at 12pm (noon)',
    },
  ],
};
