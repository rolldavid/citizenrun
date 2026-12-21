// The 2026 November election's declaration of candidacy and nomination papers of an independent
// candidate for Tiverton's judge of probate, with the local candidates' withdrawal day, as the
// Department of State's 2026 election calendar guide states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, LOCAL_DATES_2026, QUOTE_2026 } from './calendars.ts';
import { TIVERTON_PROBATE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2026,
  contests: [],
  cases: [
    {
      id: 'ri-courts-2026-independent-tiverton-probate-judge',
      office: TIVERTON_PROBATE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'independent', ...LOCAL_DATES_2026 }],
      quote: QUOTE_2026,
    },
  ],
};
