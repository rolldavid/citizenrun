// The ward and town committee primaries of 10 September 2024, as the Department of State's 2024
// election calendar guide states them (PIPE-rules-fixtures): local committee candidates declare and
// file their nomination papers with the local boards, and withdraw on the local offices' day.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, DATES_2024, QUOTE_2024 } from './calendars.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from './offices.ts';

const PRIMARY = { date: '2024-09-10', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'ri-party-2024-committee-contests',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      year: 2024,
      expect: [PRIMARY],
      quote: DATES_2024,
    },
  ],
  cases: [
    {
      id: 'ri-party-2024-committee-primary',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-06-24',
          closesOn: '2024-06-26',
          closesTime: '16:00',
          petitionDue: '2024-07-12',
          withdrawalDeadline: '2024-07-15',
        },
      ],
      quote: QUOTE_2024,
    },
  ],
};
