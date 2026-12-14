// The November 3, 2020 general election from the Secretary of State's County, City, and District
// Candidate Manual (Rev. 02/2020), a Wayback Machine copy of the Division's own file (D-955): city
// candidates file from the 15th day after the primary to the 70th day before the general
// (ORS 221.180(2)) and withdraw by the 67th day before it (ORS 249.830(2)(b)). Published dates,
// never computed (D-380).
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_URL, councilCase, generalContest } from './offices.ts';

const GENERAL = { date: '2020-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State, County, City, and District Candidate Manual (Rev. 02/2020; web.archive.org capture 20200604000613)',
    url: MANUAL_URL,
    retrievedOn: '2026-12-09',
    sha256: '2d2468e944ffdf4203d4ff78b58d8e5e9b267e325eb4de8d49b6a94924dc404f',
  },
  contests: [
    generalContest('or-2020-muni-general-city-council', GENERAL.date, 'General Election November 3'),
  ],
  cases: [
    councilCase(
      'or-2020-muni-declaration-city-council',
      GENERAL,
      [
        {
          track: 'nonpartisan',
          opensOn: '2020-06-03',
          closesOn: '2020-08-25',
          withdrawalDeadline: '2020-08-28',
        },
      ],
      'Primary Election General Election First Day to File September 12, 2019 June 3, 2020 Last Day to File March 10, 2020 August 25, 2020 Last Day to Withdraw March 13, 2020 August 28, 2020',
    ),
  ],
};
