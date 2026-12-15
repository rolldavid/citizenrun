// The city election of 2026-06-09, as the Secretary of State's 2026 guide publishes its date and the
// city candidates' petition window (PIPE-rules-fixtures). January 1 was New Year's Day, so filing
// opened on Friday, January 2 (1-03-05).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { FARGO_MAYOR, GOVERNING_BODY, MAYOR } from './offices.ts';

const DATE_QUOTE = 'City Elections Tuesday, June 9, 2026';
const TRACK_QUOTE =
  'Earliest Day to Begin Circulating Petitions Thursday, January 1, 2026 … Earliest Day to File Petitions Friday, January 2, 2026 … Last Day to File Petitions 4 p.m., Monday, April 6, 2026';

const CONTEST = { date: '2026-06-09', kind: 'general', party: null } as const;
const TRACK = {
  track: 'nonpartisan',
  opensOn: '2026-01-02',
  closesOn: '2026-04-06',
  closesTime: '16:00',
  petitionOpens: '2026-01-01',
  petitionDue: '2026-04-06',
} as const;

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2026,
  contests: [
    { id: 'nd-2026-city-mayor', office: MAYOR, year: 2026, expect: [CONTEST], quote: DATE_QUOTE },
  ],
  cases: [
    {
      id: 'nd-2026-city-fargo-mayor',
      office: FARGO_MAYOR,
      contest: CONTEST,
      expect: [TRACK],
      quote: TRACK_QUOTE,
    },
    {
      id: 'nd-2026-city-governing-body',
      office: GOVERNING_BODY,
      contest: CONTEST,
      expect: [TRACK],
      quote: TRACK_QUOTE,
    },
  ],
};
