// The Miami-Dade Elections Department's 2024 school board member qualifying information (an
// archived copy): the odd residence areas up, the August 20 primary and November 5 general election,
// qualifying from noon June 10 to noon June 14, 2024, and the petition deadline of May 13.
import type { RulesFixture } from '../../../types.ts';
import { MIAMI_DADE_BOARD_2024, boardCases, boardYear } from './calendars.ts';
import { MIAMI_DADE_DISTRICT_1, MIAMI_DADE_DISTRICT_2, ORANGE_BOARD } from './offices.ts';

const DATES =
  'ELECTION DATES: August 20, 2024 – Primary [F.S. 105.051(1)(b) and F.S. 100.061] November 5, 2024 – General (should a run-off election be required)';
const QUALIFYING =
  'QUALIFYING DATES: Noon, Monday, June 10, 2024, through Noon, Friday, June 14, 2024 [F.S.105.031(1)] … Candidates must submit petitions for verification to the Miami-Dade Elections Department no later than noon of the 28th day preceding the first day of the qualifying period (Monday, May 13, 2024).';
const WRITE_IN =
  '9. No qualifying fee required; a blank space will be provided on the general election ballot for names of write-in candidates.';
const PUBLISHED = {
  primary: '2024-08-20',
  general: '2024-11-05',
  opensOn: '2024-06-10',
  closesOn: '2024-06-14',
  petitionDue: '2024-05-13',
} as const;

export const fixture: RulesFixture = {
  state: 'FL',
  source: MIAMI_DADE_BOARD_2024,
  contests: [
    {
      id: 'fl-2024-miami-dade-school-board-district-1-contests',
      office: MIAMI_DADE_DISTRICT_1,
      year: 2024,
      expect: boardYear('2024-08-20', '2024-11-05'),
      quote: DATES,
    },
    {
      // The even areas are not up in 2024: the document lists the odd ones.
      id: 'fl-2024-miami-dade-school-board-district-2-contests',
      office: MIAMI_DADE_DISTRICT_2,
      year: 2024,
      expect: [],
      quote:
        '2024 Petition Signature Requirements by District For Miami-Dade County School Board Members … 1 … 3 … 5 … 7 … 9',
    },
    {
      // A board elected in parts is up at every even year's primary and general election.
      id: 'fl-2024-orange-school-board-contests',
      office: ORANGE_BOARD,
      year: 2024,
      expect: boardYear('2024-08-20', '2024-11-05'),
      quote: DATES,
    },
  ],
  cases: boardCases(
    'fl-2024-miami-dade-school-board-district-1',
    MIAMI_DADE_DISTRICT_1,
    PUBLISHED,
    QUALIFYING,
    WRITE_IN,
  ),
};
