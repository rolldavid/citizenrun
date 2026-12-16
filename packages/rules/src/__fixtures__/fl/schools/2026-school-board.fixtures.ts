// The Miami-Dade Office of the Supervisor of Elections' 2026 school board member information: the
// even residence areas up, the August 18 primary and November 3 general election, qualifying from
// noon June 8 to noon June 12, 2026, and the petition deadline of May 11.
import type { RulesFixture } from '../../../types.ts';
import { MIAMI_DADE_BOARD_2026, boardCases, boardYear } from './calendars.ts';
import { MIAMI_DADE_DISTRICT_1, MIAMI_DADE_DISTRICT_2 } from './offices.ts';

const DATES =
  'ELECTION DATES: August 18, 2026 – Primary [F.S. 100.061, F.S. 105.051(1)(b) and Constitution of the State of Florida, Article VI, Section 5] November 3, 2026 – General (should a run-off election be required)';
const QUALIFYING =
  'QUALIFYING DATES: Noon, Monday, June 8, 2026, through Noon, Friday, June 12, 2026 [F.S.105.031(1)] … Candidates must submit petitions for verification to the Miami-Dade Office of the Supervisor of Elections no later than noon of the 28th day preceding the first day of the qualifying period (Monday, May 11, 2026).';
const WRITE_IN =
  '9. No qualifying fee required; a blank space will be provided on the general election ballot for names of write-in candidates.';

export const fixture: RulesFixture = {
  state: 'FL',
  source: MIAMI_DADE_BOARD_2026,
  contests: [
    {
      id: 'fl-2026-miami-dade-school-board-district-2-contests',
      office: MIAMI_DADE_DISTRICT_2,
      year: 2026,
      expect: boardYear('2026-08-18', '2026-11-03'),
      quote: DATES,
    },
    {
      // The odd areas are not up in 2026: the document lists the even ones.
      id: 'fl-2026-miami-dade-school-board-district-1-contests',
      office: MIAMI_DADE_DISTRICT_1,
      year: 2026,
      expect: [],
      quote:
        '2026 Petition Signature Requirements by District For Miami-Dade County School Board Members … 2 … 4 … 6 … 8',
    },
  ],
  cases: boardCases(
    'fl-2026-miami-dade-school-board-district-2',
    MIAMI_DADE_DISTRICT_2,
    {
      primary: '2026-08-18',
      general: '2026-11-03',
      opensOn: '2026-06-08',
      closesOn: '2026-06-12',
      petitionDue: '2026-05-11',
    },
    QUALIFYING,
    WRITE_IN,
  ),
};
