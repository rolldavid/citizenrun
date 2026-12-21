// The 2024 November election's declaration of candidacy and nomination papers of an independent
// candidate for Tiverton's judge of probate, with the local candidates' withdrawal day, as the
// Department of State's 2024 election calendar guide states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, LOCAL_DATES_2024, QUOTE_2024 } from './calendars.ts';
import { TIVERTON_PROBATE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2024,
  contests: [],
  cases: [
    {
      id: 'ri-courts-2024-independent-tiverton-probate-judge',
      office: TIVERTON_PROBATE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'independent', ...LOCAL_DATES_2024 }],
      quote: QUOTE_2024,
    },
  ],
};
