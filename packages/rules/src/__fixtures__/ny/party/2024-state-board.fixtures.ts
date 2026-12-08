// The June 25, 2024 primary, from the State Board of Elections' 2024 Political Calendar: the
// designating-petition and opportunity-to-ballot dates every party position files by. The
// calendar's February 29 for positions elected by congressional district (L. 2024, ch. 93) is not
// a county committee member's.
// The year's contests are in the Erie County board's fixture of the same year.
import type { RulesFixture } from '../../../types.ts';
import { SB_2024, STATE_BOARD_2024 } from '../state-board-calendars.ts';
import { ERIE_COUNTY_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: STATE_BOARD_2024,
  contests: [],
  cases: [
    {
      id: 'ny-2024-state-board-county-committee-petitions',
      office: ERIE_COUNTY_COMMITTEE,
      contest: { date: '2024-06-25', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2024-02-27',
          opensOn: '2024-04-01',
          closesOn: '2024-04-04',
          petitionDue: '2024-04-04',
          withdrawalDeadline: '2024-04-08',
        },
        {
          track: 'write_in',
          petitionOpens: '2024-03-19',
          closesOn: '2024-04-11',
          petitionDue: '2024-04-11',
        },
      ],
      quote: `${SB_2024.designating} … ${SB_2024.otb}`,
    },
  ],
};
