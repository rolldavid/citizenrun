// The November 5, 2024 general election from the Secretary of State's County, City, and District
// Candidate Manual (Rev. 01/2024), a Wayback Machine copy of the Division's own file (D-955): city
// candidates file from the 15th day after the primary to 5 p.m. on the 70th day before the general
// (ORS 221.180(2), 246.021(1)) and withdraw by the 67th day before it (ORS 249.830(2)(b)).
// Published dates, never computed (D-380).
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_URL, councilCase, generalContest } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State, County, City, and District Candidate Manual (Rev. 01/2024; web.archive.org capture 20240212190218)',
    url: MANUAL_URL,
    retrievedOn: '2026-12-09',
    sha256: '77a03b582c7d41ba65b08aaa15374ae748726659cb4448066c694808d75dd57a',
  },
  contests: [
    generalContest('or-2024-muni-general-city-council', GENERAL.date, 'General Election November 5'),
  ],
  cases: [
    councilCase(
      'or-2024-muni-declaration-city-council',
      GENERAL,
      [
        {
          track: 'nonpartisan',
          opensOn: '2024-06-05',
          closesOn: '2024-08-27',
          closesTime: '17:00',
          withdrawalDeadline: '2024-08-30',
        },
      ],
      'All filings and an accompanying payment of fees required to be filed, must be delivered to and actually received at the office of the designated officer not later than 5:00:00 pm of the day the document or fee is due. Primary Election General Election First Day to File September 14, 2023 June 5, 2024 Last Day to File March 12, 2024 August 27, 2024 Last Day to Withdraw March 15, 2024 August 30, 2024',
    ),
  ],
};
