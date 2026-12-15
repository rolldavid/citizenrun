// The Miami-Dade Elections Department's 2020 school board member qualifying information: the odd
// residence areas up, the August 18 primary and November 3 general election, qualifying from noon
// June 8 to noon June 12, 2020, and the petition deadline of May 11 (ss. 105.031 and 105.035).
import type { RulesFixture } from '../../../types.ts';
import { MIAMI_DADE_BOARD_2020, boardCases, boardYear } from './calendars.ts';
import { MIAMI_DADE_DISTRICT_1, MIAMI_DADE_DISTRICT_2 } from './offices.ts';

const DATES =
  'ELECTION DATES: August 18, 2020 – Primary [F.S. 105.051(1)(b) and F.S. 100.061] November 3, 2020 – General (should a run-off election be required)';
const QUALIFYING =
  'QUALIFYING DATES: Noon, Monday, June 8, 2020, through Noon, Friday, June 12, 2020 [F.S.105.031(1)] … Candidates must submit petitions for verification to the Miami-Dade Elections Department no later than noon of the 28th day preceding the first day of the qualifying period (May 11, 2020).';
const WRITE_IN =
  '9. No qualifying fee required; a blank space will be provided on the general election ballot for names of write-in candidates.';

export const fixture: RulesFixture = {
  state: 'FL',
  source: MIAMI_DADE_BOARD_2020,
  contests: [
    {
      id: 'fl-2020-miami-dade-school-board-district-1-contests',
      office: MIAMI_DADE_DISTRICT_1,
      year: 2020,
      expect: boardYear('2020-08-18', '2020-11-03'),
      quote: DATES,
    },
    {
      // The even areas are not up in 2020: the document lists the odd ones.
      id: 'fl-2020-miami-dade-school-board-district-2-contests',
      office: MIAMI_DADE_DISTRICT_2,
      year: 2020,
      expect: [],
      quote: '2020 Petition Signature Requirements by District For Miami-Dade County School Board Members … 1 … 3 … 5 … 7 … 9',
    },
  ],
  cases: boardCases(
    'fl-2020-miami-dade-school-board-district-1',
    MIAMI_DADE_DISTRICT_1,
    {
      primary: '2020-08-18',
      general: '2020-11-03',
      opensOn: '2020-06-08',
      closesOn: '2020-06-12',
      petitionDue: '2020-05-11',
    },
    QUALIFYING,
    WRITE_IN,
  ),
};
