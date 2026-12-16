// The November 8, 2022 general election from the Secretary of State's County, City, and District
// Candidate Manual (Rev. 01/2022), a Wayback Machine copy of the Division's own file (D-955): city
// candidates file from the 15th day after the primary to the 70th day before the general
// (ORS 221.180(2)) and withdraw by the 67th day before it (ORS 249.830(2)(b)). Published dates,
// never computed (D-380).
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_URL, councilCase, generalContest } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State, County, City, and District Candidate Manual (Rev. 01/2022; web.archive.org capture 20220123194051)',
    url: MANUAL_URL,
    retrievedOn: '2026-12-09',
    sha256: '6c204bf418dc0405012aa920a23b5d3891673d558a8f80a75fdf51450b4c038b',
  },
  contests: [
    generalContest('or-2022-muni-general-city-council', GENERAL.date, 'General Election November 8'),
  ],
  cases: [
    councilCase(
      'or-2022-muni-declaration-city-council',
      GENERAL,
      [
        {
          track: 'nonpartisan',
          opensOn: '2022-06-01',
          closesOn: '2022-08-30',
          withdrawalDeadline: '2022-09-02',
        },
      ],
      'Primary Election General Election First Day to File September 9, 2021 June 1, 2022 Last Day to File March 8, 2022 August 30, 2022 Last Day to Withdraw March 11, 2022 September 2, 2022',
    ),
  ],
};
