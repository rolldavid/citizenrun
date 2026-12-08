// The June 23, 2026 primary, from the State Board of Elections' 2026 Political Calendar: the
// designating-petition dates of the 2026 period (Election Law §§ 6-158(1-a), 6-134(4-a)) and the
// opportunity-to-ballot dates.
// The year's contests are in the Erie County board's fixture of the same year.
import type { RulesFixture } from '../../../types.ts';
import { SB_2026, STATE_BOARD_2026 } from '../state-board-calendars.ts';
import { ERIE_COUNTY_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: STATE_BOARD_2026,
  contests: [],
  cases: [
    {
      id: 'ny-2026-state-board-county-committee-petitions',
      office: ERIE_COUNTY_COMMITTEE,
      contest: { date: '2026-06-23', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2026-02-24',
          opensOn: '2026-03-30',
          closesOn: '2026-04-06',
          petitionDue: '2026-04-06',
          withdrawalDeadline: '2026-04-10',
        },
        {
          track: 'write_in',
          petitionOpens: '2026-03-21',
          closesOn: '2026-04-09',
          petitionDue: '2026-04-09',
        },
      ],
      quote: `${SB_2026.designating} … ${SB_2026.declined} … ${SB_2026.otb}`,
    },
  ],
};
