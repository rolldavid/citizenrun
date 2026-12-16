// The 2024 party primaries' declaration of candidacy and nomination papers of Tiverton's judge of
// probate, with the local candidates' withdrawal day, as the Department of State's 2024 election
// calendar guide states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, DATES_2024, LOCAL_DATES_2024, QUOTE_2024 } from './calendars.ts';
import { TIVERTON_PROBATE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'ri-courts-2024-tiverton-probate-judge-contests',
      office: TIVERTON_PROBATE,
      year: 2024,
      expect: [
        { date: '2024-09-10', kind: 'primary', party: 'democratic' },
        { date: '2024-09-10', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: DATES_2024,
    },
  ],
  cases: [
    {
      id: 'ri-courts-2024-primary-tiverton-probate-judge',
      office: TIVERTON_PROBATE,
      contest: { date: '2024-09-10', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', ...LOCAL_DATES_2024 }],
      quote: QUOTE_2024,
    },
  ],
};
