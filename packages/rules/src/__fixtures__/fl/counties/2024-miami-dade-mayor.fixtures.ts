// The Miami-Dade Elections Department's 2024 mayor qualifying information: the August 20 primary,
// the November 5 general election that holds a runoff, and qualifying from 8:00 a.m. May 28 to noon
// June 11, 2024, with petitions due April 30 (Home Rule Charter s. 3.04).
import type { RulesFixture } from '../../../types.ts';
import { MIAMI_DADE_MAYOR_2024, nonpartisanCase, nonpartisanYear } from './calendars.ts';
import { MIAMI_DADE_MAYOR } from './offices.ts';

const DATES =
  'ELECTION DATES: August 20, 2024 – Primary [F.S. 105.051(b) and F.S. 100.061 ] November 5, 2024 – General [F.S. 105.051(b) and F.S. 100.031 ] (Should a run-off election be required, the race will be included in the General Election)';
const QUALIFYING =
  'QUALIFYING DATES: 8:00 a.m., Tuesday, May 28, 2024, through Noon, Tuesday, June 11, 2024 [Miami-Dade County Charter, Article 3, Section 3.04(A)] Candidates must submit petitions for verification to the Miami- Dade Elections Department no later than noon of the 28th day preceding the first day of the qualifying period (Tuesday, April 30, 2024).';

export const fixture: RulesFixture = {
  state: 'FL',
  source: MIAMI_DADE_MAYOR_2024,
  contests: [
    {
      id: 'fl-2024-miami-dade-mayor-contests',
      office: MIAMI_DADE_MAYOR,
      year: 2024,
      expect: nonpartisanYear('2024-08-20', '2024-11-05'),
      quote: DATES,
    },
  ],
  cases: [
    nonpartisanCase(
      'fl-2024-miami-dade-mayor-primary',
      MIAMI_DADE_MAYOR,
      {
        primary: '2024-08-20',
        opensOn: '2024-05-28',
        closesOn: '2024-06-11',
        petitionDue: '2024-04-30',
      },
      QUALIFYING,
    ),
  ],
};
