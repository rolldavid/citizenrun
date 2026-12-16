// The 2023 city and school elections in Sedgwick County, from the Sedgwick County Election Office's
// calendar of important dates (a Wayback Machine copy of its own page, capture 20230417104632,
// D-955: the page now carries the current year's dates).
import type { RulesFixture } from '../../../types.ts';
import { BOARD_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title:
      'Sedgwick County Election Office: Calendar of Important Dates, 2023 (web.archive.org capture 20230417104632)',
    url: 'https://www.sedgwickcounty.org/elections/election-office-calendar-of-important-dates/',
    retrievedOn: '2026-12-14',
    sha256: 'ab267326cab1638c350bd78631ef5f99a907648db3266b3de5ca841a54212235',
  },
  contests: [
    {
      id: 'ks-2023-board-contests',
      office: BOARD_MEMBER,
      year: 2023,
      expect: [
        { date: '2023-08-01', kind: 'primary', party: null },
        { date: '2023-11-07', kind: 'general', party: null },
      ],
      quote:
        '1-Aug | Primary Election Day - Polls open from 6:00 AM to 7:00 PM. … 7-Nov | General Election',
    },
  ],
  cases: [
    {
      id: 'ks-2023-board',
      office: BOARD_MEMBER,
      contest: { date: '2023-08-01', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2023-06-01',
          closesTime: '12:00',
          withdrawalDeadline: '2023-06-01',
        },
      ],
      quote:
        'Below is the 2023 Election Office calendar. … 1-Jun | Deadline to File for Candidates for the 2023 City/School Election and local question submitted elections - 12:00 PM | 1-Jun | Noon deadline for candidates to withdrawal for Primary and General Elections',
    },
  ],
};
