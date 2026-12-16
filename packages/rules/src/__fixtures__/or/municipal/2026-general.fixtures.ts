// The November 3, 2026 general election from the Secretary of State's County, City, and District
// Candidate Manual (Rev. 11/2025), on the Division's own host: city candidates file from the 15th
// day after the primary to 5 p.m. on the 70th day before the general (ORS 221.180(2), 246.021(1)),
// an elected incumbent seven days before that (2024 Oregon Laws, HB 4024 section 17b, operative
// 1 January 2026), and every candidate withdraws by the 67th day before it (ORS 249.830(2)(b)).
// Published dates, never computed (D-380).
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_URL, councilCase, generalContest } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

const FILING =
  'All filings and an accompanying payment of fees or verified signatures required to be filed, must be delivered to and actually received at the office of the designated officer not later than 5:00:00 pm on the applicable filing deadline. Primary Election General Election First Day to File September 11, 2025 June 3, 2026 Last Day for Candidates to File (other than Elected Incumbents) March 10, 2026 August 25, 2026 Last Day for Elected Incumbent Candidates to File March 3, 2026 August 18, 2026 Last Day to Withdraw March 13, 2026 August 28, 2026';

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title: 'Oregon Secretary of State, County, City, and District Candidate Manual (Rev. 11/2025)',
    url: MANUAL_URL,
    retrievedOn: '2026-12-09',
    sha256: '657d55c7e3e33f12ab0683eab4f9cd08ef3632040bc8cfa21ffbccbb6b8b458a',
  },
  contests: [
    generalContest('or-2026-muni-general-city-council', GENERAL.date, 'General Election November 3'),
  ],
  cases: [
    councilCase(
      'or-2026-muni-declaration-city-council',
      GENERAL,
      [
        {
          track: 'nonpartisan',
          opensOn: '2026-06-03',
          closesOn: '2026-08-25',
          closesTime: '17:00',
          withdrawalDeadline: '2026-08-28',
        },
      ],
      FILING,
    ),
    councilCase(
      'or-2026-muni-incumbent-city-council',
      GENERAL,
      [
        {
          track: 'incumbent',
          opensOn: '2026-06-03',
          closesOn: '2026-08-18',
          closesTime: '17:00',
          withdrawalDeadline: '2026-08-28',
        },
      ],
      FILING,
    ),
  ],
};
