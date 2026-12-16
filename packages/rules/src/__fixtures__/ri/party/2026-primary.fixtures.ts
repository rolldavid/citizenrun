// The ward and town committee primaries of Wednesday 9 September 2026, the day after the eighth
// Tuesday (the day after Labor Day), as the Department of State's 2026 election calendar guide
// states them (PIPE-rules-fixtures): every deadline counted from the Tuesday.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, DATES_2026, QUOTE_2026 } from './calendars.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from './offices.ts';

const PRIMARY = { date: '2026-09-09', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'ri-party-2026-committee-contests',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      year: 2026,
      expect: [PRIMARY],
      quote: DATES_2026,
    },
  ],
  cases: [
    {
      id: 'ri-party-2026-committee-primary',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-06-22',
          closesOn: '2026-06-24',
          closesTime: '16:00',
          petitionOpens: '2026-06-30',
          petitionDue: '2026-07-10',
          withdrawalDeadline: '2026-07-13',
        },
      ],
      quote: QUOTE_2026,
    },
  ],
};
