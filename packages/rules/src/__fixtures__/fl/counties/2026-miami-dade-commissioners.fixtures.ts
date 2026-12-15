// The Miami-Dade Elections Department's 2026 county commissioner qualifying information: the even
// districts on the August 18 primary, the November 3 general election that holds a runoff, and
// qualifying from 8:00 a.m. May 26 to noon June 9, 2026, with petitions due April 28 (Home Rule
// Charter ss. 3.01 and 3.04).
import type { RulesFixture } from '../../../types.ts';
import { MIAMI_DADE_COMMISSIONERS_2026, nonpartisanCase, nonpartisanYear } from './calendars.ts';
import {
  MIAMI_DADE_COMMISSIONER_DISTRICT_1,
  MIAMI_DADE_COMMISSIONER_DISTRICT_2,
} from './offices.ts';

const DATES =
  'ELECTION DATES: August 18, 2026 – Primary [Miami-Dade County Charter, Article 3, Section 3.01(A) and F.S. 100.061] November 3, 2026 – General (should a run-off election be required) [Miami-Dade County Charter, Article 3, Section 3.01(B) and F.S. 100.031]';
const DISTRICTS =
  'DISTRICTS UP FOR [Miami-Dade County Charter, Article 3, Section 3.01(A)] ELECTION:';
const QUALIFYING =
  'QUALIFYING DATES: 8:00 a.m., Tuesday, May 26, 2026, through Noon, Tuesday, June 9, 2026 [Miami-Dade County Charter, Article 3, Section 3.04(A)] no later than noon of the 28th day preceding the first day of the qualifying period (Tuesday, April 28, 2026).';

export const fixture: RulesFixture = {
  state: 'FL',
  source: MIAMI_DADE_COMMISSIONERS_2026,
  contests: [
    {
      id: 'fl-2026-miami-dade-commissioner-district-2-contests',
      office: MIAMI_DADE_COMMISSIONER_DISTRICT_2,
      year: 2026,
      expect: nonpartisanYear('2026-08-18', '2026-11-03'),
      quote: DATES,
    },
    {
      // District 1, an odd-numbered district, is not among the districts up for election in 2026.
      id: 'fl-2026-miami-dade-commissioner-district-1-contests',
      office: MIAMI_DADE_COMMISSIONER_DISTRICT_1,
      year: 2026,
      expect: [],
      quote: DISTRICTS,
    },
  ],
  cases: [
    nonpartisanCase(
      'fl-2026-miami-dade-commissioner-district-2-primary',
      MIAMI_DADE_COMMISSIONER_DISTRICT_2,
      {
        primary: '2026-08-18',
        opensOn: '2026-05-26',
        closesOn: '2026-06-09',
        petitionDue: '2026-04-28',
      },
      QUALIFYING,
    ),
  ],
};
