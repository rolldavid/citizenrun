// The county offices' no-party primary of 2022-06-14, as the Secretary of State's 2022 calendar
// publishes the county candidates' petition window and withdrawal deadline (PIPE-rules-fixtures).
// January 1 fell on a Saturday, so filing opened on Monday, January 3 (1-03-05).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { AUDITOR, COMMISSION } from './offices.ts';

const TRACK_QUOTE =
  "Earliest day to begin circulating petitions .............................. Saturday, January 1, 2022 … Earliest day to file petitions .................................................... Monday, January 3, 2022* … Last day to file petitions .............................................. 4:00 p.m., Monday, April 11, 2022 … *The first day to file petitions falls on a Saturday making the next business day the first permissible filing day. … Last day a candidate may withdraw ........................4:00 p.m., Wednesday, April 13, 2022";

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2022,
  contests: [],
  cases: [
    {
      id: 'nd-2022-primary-county-auditor',
      office: AUDITOR,
      contest: { date: '2022-06-14', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-01-03',
          closesOn: '2022-04-11',
          closesTime: '16:00',
          petitionOpens: '2022-01-01',
          petitionDue: '2022-04-11',
          withdrawalDeadline: '2022-04-13',
        },
      ],
      quote: TRACK_QUOTE,
    },
    {
      id: 'nd-2022-primary-county-commission',
      office: COMMISSION,
      contest: { date: '2022-06-14', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-01-03',
          closesOn: '2022-04-11',
          closesTime: '16:00',
          petitionOpens: '2022-01-01',
          petitionDue: '2022-04-11',
          withdrawalDeadline: '2022-04-13',
        },
      ],
      quote: TRACK_QUOTE,
    },
  ],
};
