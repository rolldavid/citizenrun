// The school district election window of 2022, as the Secretary of State's 2022 calendar publishes
// it: each board sets its day, so no contest is computed (D-330).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'nd-2022-school-board-date-set-by-board',
      office: SCHOOL_BOARD,
      year: 2022,
      expect: [],
      quote: "School District Elections......................................................... Between April 1 and June 30, 2022 … Set at the discretion of the school board",
    },
  ],
  cases: [
  ],
};
