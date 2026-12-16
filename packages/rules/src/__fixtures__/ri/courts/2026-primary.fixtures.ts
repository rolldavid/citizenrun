// The 2026 party primaries' declaration of candidacy and nomination papers of Tiverton's judge of
// probate, with the local candidates' withdrawal day, as the Department of State's 2026 election
// calendar guide states them (PIPE-rules-fixtures). The primary is Wednesday 9 September: the
// eighth Tuesday before the general election is the day after Labor Day (P.L. 2026, ch. 13).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, DATES_2026, LOCAL_DATES_2026, QUOTE_2026 } from './calendars.ts';
import { TIVERTON_PROBATE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'ri-courts-2026-tiverton-probate-judge-contests',
      office: TIVERTON_PROBATE,
      year: 2026,
      expect: [
        { date: '2026-09-09', kind: 'primary', party: 'democratic' },
        { date: '2026-09-09', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: DATES_2026,
    },
  ],
  cases: [
    {
      id: 'ri-courts-2026-primary-tiverton-probate-judge',
      office: TIVERTON_PROBATE,
      contest: { date: '2026-09-09', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', ...LOCAL_DATES_2026 }],
      quote: QUOTE_2026,
    },
  ],
};
