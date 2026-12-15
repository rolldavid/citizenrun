// The Miami-Dade County Elections Department's summary of 2022 qualifying information: the school
// board's even-numbered district seats, qualifying from noon Monday June 13 to noon Friday June 17,
// 2022 (s. 105.031(1)), and the write-in method with no qualifying fee. The summary gives no
// petition deadline, so the cases state none.
import type { RulesFixture } from '../../../types.ts';
import { MIAMI_DADE_SUMMARY_2022, boardCases } from './calendars.ts';
import { MIAMI_DADE_DISTRICT_2 } from './offices.ts';

const QUALIFYING =
  'SCHOOL BOARD (Nonpartisan, Even-Numbered District Seats) 4 years (11/22/22 - 11/17/26) Monday, 06/13/22 (noon) through Friday, 06/17/22 (noon)';
const WRITE_IN =
  'No qualifying fee. Must file all required forms and select the option “Write- In candidate” on the DS-DE 304SB.';

export const fixture: RulesFixture = {
  state: 'FL',
  source: MIAMI_DADE_SUMMARY_2022,
  contests: [],
  cases: boardCases(
    'fl-2022-miami-dade-school-board-district-2',
    MIAMI_DADE_DISTRICT_2,
    { primary: '2022-08-23', general: '2022-11-08', opensOn: '2022-06-13', closesOn: '2022-06-17' },
    QUALIFYING,
    WRITE_IN,
  ),
};
