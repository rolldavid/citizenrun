// The county offices' no-party primary of 2024-06-11, as the Secretary of State's 2024 calendar
// publishes the county candidates' petition window and withdrawal deadline (PIPE-rules-fixtures).
// January 1 was New Year's Day, so filing opened on Tuesday, January 2 (1-03-05).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { COMMISSION } from './offices.ts';

const TRACK_QUOTE =
  "Earliest day to begin circulating petitions ................................ Monday, January 1, 2024 … Earliest day to file petitions ................................................... Tuesday, January 2, 2024* … Last day to file petitions ................................................ 4:00 p.m., Monday, April 8, 2024 … *The first day to file petitions falls on a state holiday making the next business day the first permissible filing day. … Last day a candidate may withdraw ........................4:00 p.m., Wednesday, April 10, 2024";

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2024,
  contests: [],
  cases: [
    {
      id: 'nd-2024-primary-county-commission',
      office: COMMISSION,
      contest: { date: '2024-06-11', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-01-02',
          closesOn: '2024-04-08',
          closesTime: '16:00',
          petitionOpens: '2024-01-01',
          petitionDue: '2024-04-08',
          withdrawalDeadline: '2024-04-10',
        },
      ],
      quote: TRACK_QUOTE,
    },
  ],
};
