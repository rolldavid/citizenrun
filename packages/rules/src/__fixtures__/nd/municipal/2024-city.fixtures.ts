// The city election of 2024-06-11, as the Secretary of State's 2024 calendar publishes its date and
// the city candidates' petition window (PIPE-rules-fixtures). January 1 was New Year's Day, so
// filing opened on Tuesday, January 2 (1-03-05).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { BISMARCK_COMMISSION, GOVERNING_BODY } from './offices.ts';

const DATE_QUOTE =
  'City Elections .......................................................................................... Tuesday, June 11, 2024';
const TRACK_QUOTE =
  'Earliest day to begin circulating petitions ................................ Monday, January 1, 2024 … Earliest day to file petitions ................................................... Tuesday, January 2, 2024* … Last day to file petitions ................................................ 4:00 p.m., Monday, April 8, 2024 … *The first day to file petitions falls on a state holiday making the next business day the first permissible filing day.';

const CONTEST = { date: '2024-06-11', kind: 'general', party: null } as const;
const TRACK = {
  track: 'nonpartisan',
  opensOn: '2024-01-02',
  closesOn: '2024-04-08',
  closesTime: '16:00',
  petitionOpens: '2024-01-01',
  petitionDue: '2024-04-08',
} as const;

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'nd-2024-city-governing-body',
      office: GOVERNING_BODY,
      year: 2024,
      expect: [CONTEST],
      quote: DATE_QUOTE,
    },
  ],
  cases: [
    {
      id: 'nd-2024-city-governing-body',
      office: GOVERNING_BODY,
      contest: CONTEST,
      expect: [TRACK],
      quote: TRACK_QUOTE,
    },
    {
      id: 'nd-2024-city-bismarck-commission',
      office: BISMARCK_COMMISSION,
      contest: CONTEST,
      expect: [TRACK],
      quote: TRACK_QUOTE,
    },
  ],
};
