// The city election of 2022-06-14, as the Secretary of State's 2022 calendar publishes its date and
// the city candidates' petition window (PIPE-rules-fixtures). January 1 fell on a Saturday, so
// filing opened on Monday, January 3 (1-03-05).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { GOVERNING_BODY, MAYOR } from './offices.ts';

const DATE_QUOTE =
  'City Elections .......................................................................................... Tuesday, June 14, 2022';
const TRACK_QUOTE =
  'Earliest day to begin circulating petitions .............................. Saturday, January 1, 2022 … Earliest day to file petitions .................................................... Monday, January 3, 2022* … Last day to file petitions .............................................. 4:00 p.m., Monday, April 11, 2022 … *The first day to file petitions falls on a Saturday making the next business day the first permissible filing day.';

const CONTEST = { date: '2022-06-14', kind: 'general', party: null } as const;
const TRACK = {
  track: 'nonpartisan',
  opensOn: '2022-01-03',
  closesOn: '2022-04-11',
  closesTime: '16:00',
  petitionOpens: '2022-01-01',
  petitionDue: '2022-04-11',
} as const;

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2022,
  contests: [
    { id: 'nd-2022-city-mayor', office: MAYOR, year: 2022, expect: [CONTEST], quote: DATE_QUOTE },
  ],
  cases: [
    {
      id: 'nd-2022-city-mayor',
      office: MAYOR,
      contest: CONTEST,
      expect: [TRACK],
      quote: TRACK_QUOTE,
    },
    {
      id: 'nd-2022-city-governing-body',
      office: GOVERNING_BODY,
      contest: CONTEST,
      expect: [TRACK],
      quote: TRACK_QUOTE,
    },
  ],
};
